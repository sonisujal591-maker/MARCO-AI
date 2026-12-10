import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { AI_PROVIDERS, getProviderMeta } from '../shared/providers';
import type {
  ConnectionState,
  KeyStorageMode,
  ModelMetadata,
  ProviderAccountState,
  ProviderConnectionStatus,
  ProviderId,
} from '../shared/types';

interface EncryptedPayload {
  iv: string;
  tag: string;
  ciphertext: string;
}

interface StoredVaultRecord {
  ownerId: string;
  providerId: ProviderId;
  selectedModelId: string;
  customBaseUrl?: string;
  providerLabel?: string;
  availableModels?: ModelMetadata[];
  encryptedKey: EncryptedPayload;
  updatedAt: string;
}

interface SessionCredentialRecord {
  providerId: ProviderId;
  selectedModelId: string;
  customBaseUrl?: string;
  providerLabel?: string;
  availableModels?: ModelMetadata[];
  apiKey: string;
  expiresAt: number;
}

interface ProviderRuntimeStatus {
  status: ProviderConnectionStatus;
  connectionState: ConnectionState;
  verified: boolean;
  lastVerifiedAt: string | null;
  selectedModelId?: string;
  customBaseUrl?: string;
  providerLabel?: string;
  availableModels?: ModelMetadata[];
  lastTestedAt: string | null;
  lastLatencyMs: number | null;
  lastError: string | null;
  lastHttpStatus: number | null;
  lastErrorCode: string | null;
  suggestedSolution: string | null;
  retryAfterSeconds: number | null;
  billingDetails: string | null;
  creditInfo: string | null;
  totalRequests: number;
}

const DATA_DIR = path.resolve(process.cwd(), '.data');
const VAULT_PATH = path.join(DATA_DIR, 'cairn-vault.enc.json');
const SESSION_KEY_TTL_MS = 1000 * 60 * 60 * 2; // 2 hours ephemeral TTL

// Read server-side encryption secret from process.env with a process-local randomBytes(32) fallback.
const RAW_SECRET =
  process.env.CREDENTIAL_ENCRYPTION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');
const ENCRYPTION_KEY = crypto.createHash('sha256').update(RAW_SECRET).digest();

// Memory-only storage for session-only credentials keyed by scopeId (`user:<id>` or `session:<ephemeral>`)
const sessionVault = new Map<string, Map<ProviderId, SessionCredentialRecord>>();

// Non-secret runtime connection probe state keyed by `${scopeId}:${providerId}`
const runtimeStatusMap = new Map<string, ProviderRuntimeStatus>();

// Track env-backed providers that a user explicitly disconnected in this scope
const dismissedEnvProviders = new Set<string>();

function encryptSecret(plaintext: string): EncryptedPayload {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', ENCRYPTION_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
  };
}

function decryptSecret(payload: EncryptedPayload): string | null {
  try {
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      ENCRYPTION_KEY,
      Buffer.from(payload.iv, 'base64')
    );
    decipher.setAuthTag(Buffer.from(payload.tag, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(payload.ciphertext, 'base64')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

let vaultCache: StoredVaultRecord[] | null = null;

function loadVaultRecords(): StoredVaultRecord[] {
  if (vaultCache) return vaultCache;
  try {
    if (fs.existsSync(VAULT_PATH)) {
      const raw = fs.readFileSync(VAULT_PATH, 'utf-8');
      const parsed = JSON.parse(raw) as StoredVaultRecord[];
      if (Array.isArray(parsed)) {
        vaultCache = parsed;
        return vaultCache;
      }
    }
  } catch {
    // Initialize clean if unreadable
  }
  vaultCache = [];
  return vaultCache;
}

function persistVaultRecords(records: StoredVaultRecord[]): void {
  vaultCache = records;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmpPath = `${VAULT_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(records, null, 2), 'utf-8');
    fs.renameSync(tmpPath, VAULT_PATH);
  } catch {
    // Fallback to memory cache if disk is read-only
  }
}

function getPlatformEnvKey(providerId: ProviderId): string | null {
  const envMap: Record<ProviderId, string | undefined> = {
    gemini: process.env.GEMINI_API_KEY,
    anthropic: process.env.ANTHROPIC_API_KEY,
    openai: process.env.OPENAI_API_KEY,
    deepseek: process.env.DEEPSEEK_API_KEY,
    groq: process.env.GROQ_API_KEY,
    openrouter: process.env.OPENROUTER_API_KEY,
    nvidia: process.env.NVIDIA_API_KEY,
    cerebras: process.env.CEREBRAS_API_KEY,
    mistral: process.env.MISTRAL_API_KEY,
    xai: process.env.XAI_API_KEY,
    custom: undefined,
  };
  const val = envMap[providerId]?.trim();
  if (!val || val === 'MY_GEMINI_API_KEY') return null;
  return val;
}

function pruneExpiredSessionKeys(scopeId: string): void {
  const map = sessionVault.get(scopeId);
  if (!map) return;
  const now = Date.now();
  for (const [providerId, entry] of map.entries()) {
    if (entry.expiresAt <= now) {
      map.delete(providerId);
    }
  }
  if (map.size === 0) sessionVault.delete(scopeId);
}

function getStatusRecord(scopeId: string, providerId: ProviderId): ProviderRuntimeStatus {
  const key = `${scopeId}:${providerId}`;
  const existing = runtimeStatusMap.get(key);
  if (existing) return existing;
  const meta = getProviderMeta(providerId);
  const fresh: ProviderRuntimeStatus = {
    status: 'not_connected',
    connectionState: 'DISCONNECTED',
    verified: false,
    lastVerifiedAt: null,
    selectedModelId: meta?.defaultModelId,
    availableModels: meta?.models ?? [],
    lastTestedAt: null,
    lastLatencyMs: null,
    lastError: null,
    lastHttpStatus: null,
    lastErrorCode: null,
    suggestedSolution: null,
    retryAfterSeconds: null,
    billingDetails: null,
    creditInfo: null,
    totalRequests: 0,
  };
  runtimeStatusMap.set(key, fresh);
  return fresh;
}

export function resolveProviderCredential(params: {
  scopeId: string;
  userId: string | null;
  providerId: ProviderId;
}): {
  apiKey: string | null;
  source: KeyStorageMode | 'server_env' | 'none';
  selectedModelId: string;
  customBaseUrl?: string;
  providerLabel?: string;
  availableModels: ModelMetadata[];
} {
  const meta = getProviderMeta(params.providerId)!;
  const statusRec = getStatusRecord(params.scopeId, params.providerId);

  // 1. Check ephemeral session-only memory vault first
  pruneExpiredSessionKeys(params.scopeId);
  const sessionEntry = sessionVault.get(params.scopeId)?.get(params.providerId);
  if (sessionEntry) {
    const models =
      statusRec.availableModels && statusRec.availableModels.length > 0
        ? statusRec.availableModels
        : sessionEntry.availableModels && sessionEntry.availableModels.length > 0
          ? sessionEntry.availableModels
          : meta.models;
    return {
      apiKey: sessionEntry.apiKey,
      source: 'session_only',
      selectedModelId: statusRec.selectedModelId || sessionEntry.selectedModelId || meta.defaultModelId,
      customBaseUrl: statusRec.customBaseUrl || sessionEntry.customBaseUrl,
      providerLabel: statusRec.providerLabel || sessionEntry.providerLabel,
      availableModels: models,
    };
  }

  // 2. Check authenticated encrypted server vault (strict ownership check by userId)
  if (params.userId) {
    const records = loadVaultRecords();
    const match = records.find(
      (r) => r.ownerId === params.userId && r.providerId === params.providerId
    );
    if (match) {
      const decrypted = decryptSecret(match.encryptedKey);
      if (decrypted) {
        const models =
          statusRec.availableModels && statusRec.availableModels.length > 0
            ? statusRec.availableModels
            : match.availableModels && match.availableModels.length > 0
              ? match.availableModels
              : meta.models;
        return {
          apiKey: decrypted,
          source: 'encrypted_vault',
          selectedModelId: statusRec.selectedModelId || match.selectedModelId || meta.defaultModelId,
          customBaseUrl: statusRec.customBaseUrl || match.customBaseUrl,
          providerLabel: statusRec.providerLabel || match.providerLabel,
          availableModels: models,
        };
      }
    }
  }

  // 3. Fallback to server-side platform environment secret unless disconnected in this scope
  const dismissKey = `${params.scopeId}:${params.providerId}`;
  if (!dismissedEnvProviders.has(dismissKey)) {
    const envKey = getPlatformEnvKey(params.providerId);
    if (envKey) {
      return {
        apiKey: envKey,
        source: 'server_env',
        selectedModelId: statusRec.selectedModelId || meta.defaultModelId,
        availableModels:
          statusRec.availableModels && statusRec.availableModels.length > 0
            ? statusRec.availableModels
            : meta.models,
      };
    }
  }

  return {
    apiKey: null,
    source: 'none',
    selectedModelId: statusRec.selectedModelId || meta.defaultModelId,
    customBaseUrl: statusRec.customBaseUrl,
    providerLabel: statusRec.providerLabel,
    availableModels:
      statusRec.availableModels && statusRec.availableModels.length > 0
        ? statusRec.availableModels
        : meta.models,
  };
}

export function saveProviderConfiguration(params: {
  scopeId: string;
  userId: string | null;
  providerId: ProviderId;
  selectedModelId: string;
  storageMode: KeyStorageMode;
  apiKey?: string;
  customBaseUrl?: string;
  providerLabel?: string;
  availableModels?: ModelMetadata[];
}): { ok: boolean; error?: string; state?: ProviderAccountState } {
  if (params.storageMode === 'encrypted_vault' && !params.userId) {
    return {
      ok: false,
      error: 'Sign in to store encrypted keys in your account vault, or choose Session-Only (Memory).',
    };
  }

  const existing = resolveProviderCredential({
    scopeId: params.scopeId,
    userId: params.userId,
    providerId: params.providerId,
  });

  const keyToStore = params.apiKey || existing.apiKey;
  const statusRec = getStatusRecord(params.scopeId, params.providerId);
  statusRec.selectedModelId = params.selectedModelId;
  if (params.customBaseUrl !== undefined) statusRec.customBaseUrl = params.customBaseUrl;
  if (params.providerLabel !== undefined) statusRec.providerLabel = params.providerLabel;
  if (params.availableModels && params.availableModels.length > 0) {
    statusRec.availableModels = params.availableModels;
  }

  if (params.apiKey) {
    dismissedEnvProviders.delete(`${params.scopeId}:${params.providerId}`);
    if (params.storageMode === 'session_only') {
      let map = sessionVault.get(params.scopeId);
      if (!map) {
        map = new Map();
        sessionVault.set(params.scopeId, map);
      }
      map.set(params.providerId, {
        providerId: params.providerId,
        selectedModelId: params.selectedModelId,
        customBaseUrl: params.customBaseUrl ?? existing.customBaseUrl,
        providerLabel: params.providerLabel ?? existing.providerLabel,
        availableModels: params.availableModels ?? existing.availableModels,
        apiKey: params.apiKey,
        expiresAt: Date.now() + SESSION_KEY_TTL_MS,
      });
    } else if (params.userId) {
      sessionVault.get(params.scopeId)?.delete(params.providerId);
      const records = loadVaultRecords().filter(
        (r) => !(r.ownerId === params.userId && r.providerId === params.providerId)
      );
      records.push({
        ownerId: params.userId,
        providerId: params.providerId,
        selectedModelId: params.selectedModelId,
        customBaseUrl: params.customBaseUrl ?? existing.customBaseUrl,
        providerLabel: params.providerLabel ?? existing.providerLabel,
        availableModels: params.availableModels ?? existing.availableModels,
        encryptedKey: encryptSecret(params.apiKey),
        updatedAt: new Date().toISOString(),
      });
      persistVaultRecords(records);
    }
    // Saving a new key NEVER implies verified=true until probe confirms CONNECTED
    statusRec.status = 'not_connected';
    statusRec.connectionState = 'VERIFYING';
    statusRec.verified = false;
    statusRec.lastVerifiedAt = null;
    statusRec.lastError = null;
    statusRec.lastErrorCode = null;
    statusRec.lastHttpStatus = null;
    statusRec.suggestedSolution = null;
    statusRec.billingDetails = null;
    statusRec.retryAfterSeconds = null;
  } else if (params.userId && existing.source === 'encrypted_vault') {
    const records = loadVaultRecords();
    const idx = records.findIndex(
      (r) => r.ownerId === params.userId && r.providerId === params.providerId
    );
    if (idx !== -1) {
      records[idx] = {
        ...records[idx],
        selectedModelId: params.selectedModelId,
        customBaseUrl: params.customBaseUrl ?? records[idx].customBaseUrl,
        providerLabel: params.providerLabel ?? records[idx].providerLabel,
        availableModels: params.availableModels ?? records[idx].availableModels,
        updatedAt: new Date().toISOString(),
      };
      persistVaultRecords(records);
    }
  } else if (existing.source === 'session_only') {
    const entry = sessionVault.get(params.scopeId)?.get(params.providerId);
    if (entry) {
      entry.selectedModelId = params.selectedModelId;
      if (params.customBaseUrl !== undefined) entry.customBaseUrl = params.customBaseUrl;
      if (params.providerLabel !== undefined) entry.providerLabel = params.providerLabel;
      if (params.availableModels && params.availableModels.length > 0) {
        entry.availableModels = params.availableModels;
      }
      entry.expiresAt = Date.now() + SESSION_KEY_TTL_MS;
    }
  }

  if (!keyToStore) {
    statusRec.status = 'not_connected';
    statusRec.connectionState = 'DISCONNECTED';
    statusRec.verified = false;
    statusRec.lastVerifiedAt = null;
  }

  return {
    ok: true,
    state: getProviderAccountState({
      scopeId: params.scopeId,
      userId: params.userId,
      providerId: params.providerId,
    }),
  };
}

export function disconnectProviderCredential(params: {
  scopeId: string;
  userId: string | null;
  providerId: ProviderId;
}): ProviderAccountState {
  sessionVault.get(params.scopeId)?.delete(params.providerId);
  dismissedEnvProviders.add(`${params.scopeId}:${params.providerId}`);

  if (params.userId) {
    const records = loadVaultRecords();
    const filtered = records.filter(
      (r) => !(r.ownerId === params.userId && r.providerId === params.providerId)
    );
    if (filtered.length !== records.length) {
      persistVaultRecords(filtered);
    }
  }

  const meta = getProviderMeta(params.providerId);
  const statusRec = getStatusRecord(params.scopeId, params.providerId);
  statusRec.status = 'not_connected';
  statusRec.connectionState = 'DISCONNECTED';
  statusRec.verified = false;
  statusRec.lastVerifiedAt = null;
  statusRec.lastTestedAt = null;
  statusRec.lastLatencyMs = null;
  statusRec.lastError = null;
  statusRec.lastHttpStatus = null;
  statusRec.lastErrorCode = null;
  statusRec.suggestedSolution = null;
  statusRec.retryAfterSeconds = null;
  statusRec.billingDetails = null;
  statusRec.creditInfo = null;
  statusRec.customBaseUrl = undefined;
  statusRec.providerLabel = undefined;
  statusRec.availableModels = meta?.models ?? [];

  return getProviderAccountState(params);
}

export function recordProviderProbeResult(params: {
  scopeId: string;
  providerId: ProviderId;
  status: ProviderConnectionStatus;
  connectionState?: ConnectionState;
  verified?: boolean;
  latencyMs: number | null;
  error: string | null;
  selectedModelId?: string;
  availableModels?: ModelMetadata[];
  httpStatus?: number | null;
  errorCode?: string | null;
  suggestedSolution?: string | null;
  retryAfterSeconds?: number | null;
  billingDetails?: string | null;
  creditInfo?: string | null;
  providerLabel?: string;
  customBaseUrl?: string;
  incrementRequest?: boolean;
}): void {
  const statusRec = getStatusRecord(params.scopeId, params.providerId);
  const now = new Date().toISOString();
  const isVerified = params.verified ?? params.status === 'connected';
  statusRec.status = params.status;
  statusRec.verified = isVerified;
  statusRec.connectionState =
    params.connectionState ??
    (params.status === 'connected'
      ? 'CONNECTED'
      : params.status === 'not_connected'
        ? 'DISCONNECTED'
        : 'PROVIDER_UNAVAILABLE');
  statusRec.lastTestedAt = now;
  if (isVerified) {
    statusRec.lastVerifiedAt = now;
  }
  statusRec.lastLatencyMs = params.latencyMs;
  statusRec.lastError = params.error;
  statusRec.lastHttpStatus = params.httpStatus ?? null;
  statusRec.lastErrorCode = params.errorCode ?? null;
  statusRec.suggestedSolution = params.suggestedSolution ?? null;
  statusRec.retryAfterSeconds = params.retryAfterSeconds ?? null;
  statusRec.billingDetails = params.billingDetails ?? null;
  if (params.creditInfo !== undefined) statusRec.creditInfo = params.creditInfo;
  if (params.providerLabel) statusRec.providerLabel = params.providerLabel;
  if (params.customBaseUrl) statusRec.customBaseUrl = params.customBaseUrl;
  if (params.selectedModelId) {
    statusRec.selectedModelId = params.selectedModelId;
  }
  if (params.availableModels && params.availableModels.length > 0) {
    statusRec.availableModels = params.availableModels;
  }
  if (params.incrementRequest) {
    statusRec.totalRequests += 1;
  }
}

export function incrementProviderRequests(scopeId: string, providerId: ProviderId): void {
  const statusRec = getStatusRecord(scopeId, providerId);
  statusRec.totalRequests += 1;
}

export function getProviderAccountState(params: {
  scopeId: string;
  userId: string | null;
  providerId: ProviderId;
}): ProviderAccountState {
  const meta = getProviderMeta(params.providerId);
  const resolved = resolveProviderCredential(params);
  const statusRec = getStatusRecord(params.scopeId, params.providerId);

  const verified = Boolean(
    resolved.apiKey &&
      statusRec.verified &&
      statusRec.connectionState === 'CONNECTED' &&
      statusRec.status === 'connected'
  );

  let status: ProviderConnectionStatus = 'not_connected';
  let connectionState: ConnectionState = 'DISCONNECTED';

  if (verified) {
    status = 'connected';
    connectionState = 'CONNECTED';
  } else if (statusRec.lastTestedAt && statusRec.status === 'connection_error') {
    status = 'connection_error';
    connectionState =
      statusRec.connectionState !== 'CONNECTED'
        ? statusRec.connectionState
        : 'PROVIDER_UNAVAILABLE';
  } else if (resolved.apiKey && statusRec.connectionState === 'VERIFYING') {
    connectionState = 'VERIFYING';
  }

  return {
    providerId: params.providerId,
    providerLabel: resolved.providerLabel || meta?.name,
    customBaseUrl: resolved.customBaseUrl,
    status,
    connectionState,
    verified,
    selectedModelId: resolved.selectedModelId,
    availableModels: resolved.availableModels,
    configured: Boolean(resolved.apiKey),
    storageMode: resolved.source,
    // Never return raw or partial key strings to the client
    maskedHint: resolved.apiKey ? '••••••••••••' : '',
    lastTestedAt: statusRec.lastTestedAt,
    lastVerifiedAt: statusRec.lastVerifiedAt,
    lastLatencyMs: statusRec.lastLatencyMs,
    lastError: !resolved.apiKey
      ? statusRec.lastError
      : statusRec.lastTestedAt
        ? statusRec.lastError
        : null,
    lastHttpStatus: statusRec.lastHttpStatus,
    lastErrorCode: statusRec.lastErrorCode,
    suggestedSolution: statusRec.suggestedSolution,
    retryAfterSeconds: statusRec.retryAfterSeconds,
    billingDetails: statusRec.billingDetails,
    creditInfo: statusRec.creditInfo,
    totalRequests: statusRec.totalRequests,
  };
}

export function listAllProviderStates(params: {
  scopeId: string;
  userId: string | null;
}): ProviderAccountState[] {
  const states = AI_PROVIDERS.map((p) =>
    getProviderAccountState({
      scopeId: params.scopeId,
      userId: params.userId,
      providerId: p.id,
    })
  );
  const customState = getProviderAccountState({
    scopeId: params.scopeId,
    userId: params.userId,
    providerId: 'custom',
  });
  if (customState.verified || customState.configured || customState.status === 'connection_error') {
    states.push(customState);
  }
  return states;
}

export function getConnectedProviders(params: {
  scopeId: string;
  userId: string | null;
}): ProviderAccountState[] {
  return listAllProviderStates(params).filter(
    (state) =>
      state.verified &&
      state.connectionState === 'CONNECTED' &&
      state.status === 'connected' &&
      state.configured
  );
}
