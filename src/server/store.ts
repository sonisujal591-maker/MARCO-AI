import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  GenerationRecord,
  UserProfile,
  WorkspaceSettings,
} from '../shared/types';
import { isValidProviderId } from '../shared/providers';

interface StoredUser extends UserProfile {
  passwordHash: string;
  passwordSalt: string;
}

interface StoreData {
  history: GenerationRecord[];
  favoriteToolIds: string[];
  users: StoredUser[];
  settings: WorkspaceSettings;
}

const DATA_DIR = path.resolve(process.cwd(), '.data');
const STORE_PATH = path.join(DATA_DIR, 'cairn-ai-store.json');

const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const SESSION_TTL_MS = 1000 * 60 * 60 * 24;
const revokedTokens = new Set<string>();

function createDefaultSettings(): WorkspaceSettings {
  return {
    workspaceName: 'Cairn AI Workspace',
    theme: 'dark',
    defaultTone: 'Professional',
    defaultLanguage: 'English',
    defaultProvider: 'gemini',
    defaultModel: 'gemini-2.5-flash',
    perToolModels: {},
    requestTimeoutMs: 28000,
    persistHistoryOnServer: true,
    updatedAt: new Date().toISOString(),
  };
}

function normalizeSettings(raw?: Partial<WorkspaceSettings>): WorkspaceSettings {
  const defaults = createDefaultSettings();
  if (!raw) return defaults;
  const rawModel = typeof raw.defaultModel === 'string' && raw.defaultModel ? raw.defaultModel : defaults.defaultModel;
  const normalizedDefaultModel = rawModel === 'gemini-4-hydrogen' ? 'gemini-2.5-flash' : rawModel;
  return {
    workspaceName: typeof raw.workspaceName === 'string' && raw.workspaceName ? raw.workspaceName : defaults.workspaceName,
    theme: raw.theme === 'light' ? 'light' : 'dark',
    defaultTone: typeof raw.defaultTone === 'string' ? raw.defaultTone : defaults.defaultTone,
    defaultLanguage: typeof raw.defaultLanguage === 'string' ? raw.defaultLanguage : defaults.defaultLanguage,
    defaultProvider: isValidProviderId(raw.defaultProvider) ? raw.defaultProvider : defaults.defaultProvider,
    defaultModel: normalizedDefaultModel,
    perToolModels: raw.perToolModels && typeof raw.perToolModels === 'object' ? raw.perToolModels : {},
    requestTimeoutMs:
      typeof raw.requestTimeoutMs === 'number' && Number.isFinite(raw.requestTimeoutMs)
        ? Math.min(60000, Math.max(5000, raw.requestTimeoutMs))
        : defaults.requestTimeoutMs,
    persistHistoryOnServer:
      typeof raw.persistHistoryOnServer === 'boolean'
        ? raw.persistHistoryOnServer
        : defaults.persistHistoryOnServer,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : defaults.updatedAt,
  };
}

function createInitialStore(): StoreData {
  return {
    history: [],
    favoriteToolIds: ['ai-writer', 'ai-chat', 'ai-translator', 'ai-code'],
    users: [],
    settings: createDefaultSettings(),
  };
}

let storeCache: StoreData | null = null;

function loadStore(): StoreData {
  if (storeCache) return storeCache;

  try {
    if (fs.existsSync(STORE_PATH)) {
      const raw = fs.readFileSync(STORE_PATH, 'utf-8');
      const parsed = JSON.parse(raw) as StoreData;
      if (parsed && Array.isArray(parsed.history) && Array.isArray(parsed.favoriteToolIds)) {
        storeCache = {
          history: parsed.history,
          favoriteToolIds: parsed.favoriteToolIds,
          users: Array.isArray(parsed.users) ? parsed.users : [],
          settings: normalizeSettings(parsed.settings),
        };
        return storeCache;
      }
    }
  } catch (err) {
    console.warn('Could not read persisted store, initializing fresh data:', err);
  }

  storeCache = createInitialStore();
  persistStore(storeCache);
  return storeCache;
}

function persistStore(data: StoreData): void {
  storeCache = data;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmpPath = `${STORE_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tmpPath, STORE_PATH);
  } catch (err) {
    console.warn('Store persistence fallback to memory-only:', err);
  }
}

export function listHistory(): GenerationRecord[] {
  return [...loadStore().history];
}

export function addHistoryRecord(
  record: Omit<GenerationRecord, 'id' | 'createdAt'>
): GenerationRecord {
  const store = loadStore();
  const entry: GenerationRecord = {
    ...record,
    id: `gen-${crypto.randomUUID().slice(0, 8)}`,
    createdAt: new Date().toISOString(),
  };
  store.history.unshift(entry);
  if (store.history.length > 100) {
    store.history = store.history.slice(0, 100);
  }
  persistStore(store);
  return entry;
}

export function updateHistoryRecord(
  id: string,
  updates: { isFavorite?: boolean; savedTitle?: string }
): GenerationRecord | null {
  const store = loadStore();
  const idx = store.history.findIndex((item) => item.id === id);
  if (idx === -1) return null;
  store.history[idx] = {
    ...store.history[idx],
    ...updates,
  };
  persistStore(store);
  return store.history[idx];
}

export function deleteHistoryRecord(id: string): boolean {
  const store = loadStore();
  const before = store.history.length;
  store.history = store.history.filter((item) => item.id !== id);
  if (store.history.length === before) return false;
  persistStore(store);
  return true;
}

export function clearAllHistory(): void {
  const store = loadStore();
  store.history = [];
  persistStore(store);
}

export function listFavoriteToolIds(): string[] {
  return [...loadStore().favoriteToolIds];
}

export function toggleFavoriteToolId(toolId: string): string[] {
  const store = loadStore();
  if (store.favoriteToolIds.includes(toolId)) {
    store.favoriteToolIds = store.favoriteToolIds.filter((id) => id !== toolId);
  } else {
    store.favoriteToolIds = [toolId, ...store.favoriteToolIds];
  }
  persistStore(store);
  return [...store.favoriteToolIds];
}

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function signToken(userId: string): string {
  const payload = Buffer.from(
    JSON.stringify({
      sub: userId,
      jti: crypto.randomUUID(),
      exp: Date.now() + SESSION_TTL_MS,
    })
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyToken(token: string): { userId: string } | null {
  if (!token || revokedTokens.has(token)) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as {
      sub?: string;
      exp?: number;
    };
    if (!parsed.sub || !parsed.exp || Date.now() > parsed.exp) return null;
    return { userId: parsed.sub };
  } catch {
    return null;
  }
}

export function revokeToken(token: string): void {
  if (token) revokedTokens.add(token);
}

function toPublicUser(user: StoredUser): UserProfile {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt,
  };
}

export function registerUser(input: {
  name: string;
  email: string;
  password: string;
  role: string;
}): { user?: UserProfile; token?: string; error?: string } {
  const store = loadStore();
  const normalizedEmail = input.email.toLowerCase();
  if (store.users.some((u) => u.email === normalizedEmail)) {
    return { error: 'An account with this email already exists.' };
  }

  const salt = crypto.randomBytes(16).toString('hex');
  const user: StoredUser = {
    id: `usr-${crypto.randomUUID().slice(0, 8)}`,
    name: input.name,
    email: normalizedEmail,
    role: input.role,
    passwordSalt: salt,
    passwordHash: hashPassword(input.password, salt),
    createdAt: new Date().toISOString(),
  };

  store.users.push(user);
  persistStore(store);

  return {
    user: toPublicUser(user),
    token: signToken(user.id),
  };
}

export function loginUser(input: {
  email: string;
  password: string;
}): { user?: UserProfile; token?: string; error?: string } {
  const store = loadStore();
  const normalizedEmail = input.email.toLowerCase();
  const user = store.users.find((u) => u.email === normalizedEmail);
  if (!user) return { error: 'Invalid email or password.' };

  const candidateHash = hashPassword(input.password, user.passwordSalt);
  const a = Buffer.from(candidateHash, 'hex');
  const b = Buffer.from(user.passwordHash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { error: 'Invalid email or password.' };
  }

  return {
    user: toPublicUser(user),
    token: signToken(user.id),
  };
}

export function getUserById(userId: string): UserProfile | null {
  const user = loadStore().users.find((u) => u.id === userId);
  return user ? toPublicUser(user) : null;
}

export function getWorkspaceSettings(): WorkspaceSettings {
  return normalizeSettings(loadStore().settings);
}

export function updateWorkspaceSettings(
  updates: Omit<WorkspaceSettings, 'updatedAt'>
): WorkspaceSettings {
  const store = loadStore();
  store.settings = {
    ...updates,
    updatedAt: new Date().toISOString(),
  };
  persistStore(store);
  return { ...store.settings };
}
