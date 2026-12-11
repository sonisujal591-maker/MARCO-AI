import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { BillingCycle, PlanId, SubscriptionStatus } from '../../shared/plans';
import { PLANS } from '../../shared/plans';
import type {
  BillingStatusResponse,
  Conversation,
  IntegrationKeyId,
  LlmProviderId,
  MarcoSettings,
  PaymentTransactionRecord,
  Project,
  PromptTemplate,
  ProviderSummary,
  UserPublic,
  UserRole,
} from '../../shared/types';
import {
  clearMasterCryptoKey,
  decryptSecret,
  encryptSecret,
  hashPasswordSha256,
} from './cryptoStorage';

const DB_NAME = 'marco-ai-local-v1';
const DB_VERSION = 1;

export interface StoredEncryptedKeyRecord {
  compositeKey: string; // `${userId}:${integrationId}`
  userId: string;
  integrationId: IntegrationKeyId;
  iv: string;
  ciphertext: string;
  last4: string;
  providerSummary?: ProviderSummary;
  updatedAt: string;
}

export interface LocalAccountRecord {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  salt: string;
  passwordHash: string;
  plan: PlanId;
  billingCycle: BillingCycle;
  status: SubscriptionStatus;
  currentPeriodEnd: string | null;
  usageDayKey: string;
  usageToday: number;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface GameSaveRecord {
  compositeKey: string; // `${gameName}::${slotName}`
  gameName: string;
  slotName: string;
  data: unknown;
  updatedAt: string;
}

export interface RecentGameRecord {
  id: string;
  name: string;
  sourceType: 'device' | 'url';
  url?: string;
  allowSameOrigin?: boolean;
  lastPlayedAt: string;
}

interface MarcoLocalSchema extends DBSchema {
  conversations: {
    key: string;
    value: Conversation & { userId: string };
    indexes: { byUser: string };
  };
  projects: {
    key: string;
    value: Project & { userId: string };
    indexes: { byUser: string };
  };
  prompts: {
    key: string;
    value: PromptTemplate & { userId: string };
    indexes: { byUser: string };
  };
  settings: {
    key: string; // userId
    value: { userId: string; settings: MarcoSettings; updatedAt: string };
  };
  encryptedKeys: {
    key: string; // `${userId}:${integrationId}`
    value: StoredEncryptedKeyRecord;
    indexes: { byUser: string };
  };
  accounts: {
    key: string; // id
    value: LocalAccountRecord;
    indexes: { byEmail: string };
  };
  transactions: {
    key: string;
    value: PaymentTransactionRecord & { userId: string };
    indexes: { byUser: string };
  };
  meta: {
    key: string;
    value: { key: string; value: string };
  };
  gameSaves: {
    key: string;
    value: GameSaveRecord;
    indexes: { byGame: string };
  };
  recentGames: {
    key: string;
    value: RecentGameRecord;
  };
}

let dbPromise: Promise<IDBPDatabase<MarcoLocalSchema>> | null = null;

async function getDb(): Promise<IDBPDatabase<MarcoLocalSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<MarcoLocalSchema>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('conversations')) {
          const store = db.createObjectStore('conversations', { keyPath: 'id' });
          store.createIndex('byUser', 'userId');
        }
        if (!db.objectStoreNames.contains('projects')) {
          const store = db.createObjectStore('projects', { keyPath: 'id' });
          store.createIndex('byUser', 'userId');
        }
        if (!db.objectStoreNames.contains('prompts')) {
          const store = db.createObjectStore('prompts', { keyPath: 'id' });
          store.createIndex('byUser', 'userId');
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'userId' });
        }
        if (!db.objectStoreNames.contains('encryptedKeys')) {
          const store = db.createObjectStore('encryptedKeys', { keyPath: 'compositeKey' });
          store.createIndex('byUser', 'userId');
        }
        if (!db.objectStoreNames.contains('accounts')) {
          const store = db.createObjectStore('accounts', { keyPath: 'id' });
          store.createIndex('byEmail', 'email', { unique: true });
        }
        if (!db.objectStoreNames.contains('transactions')) {
          const store = db.createObjectStore('transactions', { keyPath: 'id' });
          store.createIndex('byUser', 'userId');
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains('gameSaves')) {
          const store = db.createObjectStore('gameSaves', { keyPath: 'compositeKey' });
          store.createIndex('byGame', 'gameName');
        }
        if (!db.objectStoreNames.contains('recentGames')) {
          db.createObjectStore('recentGames', { keyPath: 'id' });
        }
      },
    });
  }
  return dbPromise;
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (navigator.storage?.persist) {
      return await navigator.storage.persist();
    }
  } catch {
    // Ignore unsupported browser environments
  }
  return false;
}

export async function getStorageUsageEstimate(): Promise<{
  usageBytes: number;
  quotaBytes: number;
  persisted: boolean;
}> {
  let usageBytes = 0;
  let quotaBytes = 0;
  let persisted = false;
  try {
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      usageBytes = est.usage ?? 0;
      quotaBytes = est.quota ?? 0;
    }
    if (navigator.storage?.persisted) {
      persisted = await navigator.storage.persisted();
    }
  } catch {
    // Ignore storage estimate errors
  }
  return { usageBytes, quotaBytes, persisted };
}

/**
 * One-time migration from legacy localStorage keys into IndexedDB.
 * Encrypts any plaintext BYOK keys found in localStorage, then removes them.
 */
export async function migrateLegacyLocalStorage(): Promise<void> {
  const db = await getDb();
  const migrated = await db.get('meta', 'migrationDoneV1');
  if (migrated?.value === '1') return;

  try {
    const rawChats = localStorage.getItem('marco_guest_conversations_v1');
    if (rawChats) {
      const parsed = JSON.parse(rawChats);
      if (Array.isArray(parsed)) {
        for (const item of parsed as Conversation[]) {
          if (item?.id && Array.isArray(item.messages) && item.messages.length > 0) {
            await db.put('conversations', { ...item, userId: 'guest' });
          }
        }
      }
      localStorage.removeItem('marco_guest_conversations_v1');
    }

    const rawSettings = localStorage.getItem('marco_guest_settings_v1');
    if (rawSettings) {
      const parsed = JSON.parse(rawSettings) as MarcoSettings;
      if (parsed && typeof parsed === 'object') {
        await db.put('settings', {
          userId: 'guest',
          settings: parsed,
          updatedAt: new Date().toISOString(),
        });
      }
      localStorage.removeItem('marco_guest_settings_v1');
    }

    const rawByok = localStorage.getItem('marco_guest_byok_v1');
    if (rawByok) {
      const parsed = JSON.parse(rawByok) as {
        keys?: Partial<Record<LlmProviderId, string>>;
        providerSummaries?: Partial<Record<LlmProviderId, ProviderSummary>>;
      };
      if (parsed?.keys) {
        for (const [provId, apiKey] of Object.entries(parsed.keys)) {
          if (typeof apiKey === 'string' && apiKey.trim()) {
            const encrypted = await encryptSecret(apiKey.trim());
            await db.put('encryptedKeys', {
              compositeKey: `guest:${provId}`,
              userId: 'guest',
              integrationId: provId as IntegrationKeyId,
              iv: encrypted.iv,
              ciphertext: encrypted.ciphertext,
              last4: apiKey.trim().slice(-4),
              providerSummary: parsed.providerSummaries?.[provId as LlmProviderId],
              updatedAt: new Date().toISOString(),
            });
          }
        }
      }
      localStorage.removeItem('marco_guest_byok_v1');
    }
  } catch {
    // Ignore malformed legacy entries
  }

  await db.put('meta', { key: 'migrationDoneV1', value: '1' });
}

/* -------------------------- Conversations & Workspace ---------------------- */

export async function listLocalConversations(userId: string): Promise<Conversation[]> {
  const db = await getDb();
  const rows = await db.getAllFromIndex('conversations', 'byUser', userId);
  return rows
    .map(({ userId: _uid, ...conv }) => conv as Conversation)
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

export async function saveLocalConversation(userId: string, conv: Conversation): Promise<void> {
  if (conv.messages.length === 0) return;
  const db = await getDb();
  await db.put('conversations', { ...conv, userId });
}

export async function deleteLocalConversation(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('conversations', id);
}

export async function listLocalProjects(userId: string): Promise<Project[]> {
  const db = await getDb();
  const rows = await db.getAllFromIndex('projects', 'byUser', userId);
  return rows
    .map(({ userId: _uid, ...proj }) => proj as Project)
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

export async function saveLocalProject(userId: string, project: Project): Promise<Project> {
  const db = await getDb();
  await db.put('projects', { ...project, userId });
  return project;
}

export async function deleteLocalProject(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('projects', id);
}

export async function listLocalPrompts(userId: string): Promise<PromptTemplate[]> {
  const db = await getDb();
  const rows = await db.getAllFromIndex('prompts', 'byUser', userId);
  return rows
    .map(({ userId: _uid, ...prompt }) => prompt as PromptTemplate)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function saveLocalPrompt(
  userId: string,
  prompt: PromptTemplate
): Promise<PromptTemplate> {
  const db = await getDb();
  await db.put('prompts', { ...prompt, userId });
  return prompt;
}

export async function deleteLocalPrompt(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('prompts', id);
}

export async function loadLocalSettings(
  userId: string,
  fallback: MarcoSettings
): Promise<MarcoSettings> {
  const db = await getDb();
  const row = await db.get('settings', userId);
  if (!row?.settings) return fallback;
  return {
    ...fallback,
    ...row.settings,
    features: { ...fallback.features, ...(row.settings.features ?? {}) },
  };
}

export async function saveLocalSettings(
  userId: string,
  settings: MarcoSettings
): Promise<MarcoSettings> {
  const db = await getDb();
  await db.put('settings', {
    userId,
    settings,
    updatedAt: new Date().toISOString(),
  });
  return settings;
}

/* --------------------------- Encrypted API Keys ---------------------------- */

export interface DecryptedIntegrationEntry {
  integrationId: IntegrationKeyId;
  apiKey: string;
  last4: string;
  providerSummary?: ProviderSummary;
}

export async function saveEncryptedIntegrationKey(
  userId: string,
  integrationId: IntegrationKeyId,
  rawApiKey: string,
  providerSummary?: ProviderSummary
): Promise<void> {
  const clean = rawApiKey.trim();
  const encrypted = await encryptSecret(clean);
  const db = await getDb();
  await db.put('encryptedKeys', {
    compositeKey: `${userId}:${integrationId}`,
    userId,
    integrationId,
    iv: encrypted.iv,
    ciphertext: encrypted.ciphertext,
    last4: clean.slice(-4),
    providerSummary,
    updatedAt: new Date().toISOString(),
  });
}

export async function removeEncryptedIntegrationKey(
  userId: string,
  integrationId: IntegrationKeyId
): Promise<void> {
  const db = await getDb();
  await db.delete('encryptedKeys', `${userId}:${integrationId}`);
}

export async function loadDecryptedIntegrationKeys(
  userId: string
): Promise<Partial<Record<IntegrationKeyId, DecryptedIntegrationEntry>>> {
  const db = await getDb();
  const rows = await db.getAllFromIndex('encryptedKeys', 'byUser', userId);
  const result: Partial<Record<IntegrationKeyId, DecryptedIntegrationEntry>> = {};
  for (const row of rows) {
    const plain = await decryptSecret({ iv: row.iv, ciphertext: row.ciphertext });
    if (plain) {
      result[row.integrationId] = {
        integrationId: row.integrationId,
        apiKey: plain,
        last4: row.last4,
        providerSummary: row.providerSummary,
      };
    }
  }
  return result;
}

/* ------------------------- Local Device Accounts --------------------------- */

function todayUtcKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function accountToPublic(acc: LocalAccountRecord): UserPublic {
  return {
    id: acc.id,
    email: acc.email,
    role: acc.role,
    hasPassword: true,
    disabled: false,
    createdAt: acc.createdAt,
    lastLoginAt: acc.lastLoginAt,
    subscription: {
      plan: acc.plan,
      status: acc.status,
      currentPeriodEnd: acc.currentPeriodEnd,
    },
  };
}

export function accountToBillingStatus(acc: LocalAccountRecord): BillingStatusResponse {
  const planDef = PLANS[acc.plan];
  const usageToday = acc.usageDayKey === todayUtcKey() ? acc.usageToday : 0;
  return {
    plan: acc.plan,
    status: acc.status,
    currentPeriodEnd: acc.currentPeriodEnd,
    usageToday,
    dailyLimit: planDef.dailyMessageLimit,
    maxUploadBytes: planDef.maxUploadBytes,
    canUseImageGen: planDef.features.imageGen,
    canUseWebSearch: planDef.features.webSearch,
    hasStripeCustomer: false,
    features: planDef.features,
  };
}

export async function ensureSeededAdminAccount(): Promise<void> {
  const db = await getDb();
  const existing = await db.getFromIndex('accounts', 'byEmail', 'sonisujal591@gmail.com');
  if (!existing) {
    const salt = 'marco-local-admin-seed';
    const passwordHash = await hashPasswordSha256('21453151', salt);
    await db.put('accounts', {
      id: 'local-admin-sujal',
      email: 'sonisujal591@gmail.com',
      name: 'Sujal',
      role: 'admin',
      salt,
      passwordHash,
      plan: 'pro',
      billingCycle: 'yearly',
      status: 'active',
      currentPeriodEnd: null,
      usageDayKey: todayUtcKey(),
      usageToday: 0,
      createdAt: '2026-01-01T00:00:00.000Z',
      lastLoginAt: null,
    });
  }
}

export async function getActiveLocalAccount(): Promise<UserPublic | null> {
  await ensureSeededAdminAccount();
  const db = await getDb();
  const sessionMeta = await db.get('meta', 'activeSessionUserId');
  if (!sessionMeta?.value) return null;
  const acc = await db.get('accounts', sessionMeta.value);
  return acc ? accountToPublic(acc) : null;
}

export async function signInLocalAccount(email: string, password: string): Promise<UserPublic> {
  await ensureSeededAdminAccount();
  const cleanEmail = email.trim().toLowerCase();
  const db = await getDb();
  const acc = await db.getFromIndex('accounts', 'byEmail', cleanEmail);
  if (!acc) {
    throw new Error('Invalid email or password.');
  }
  const hash = await hashPasswordSha256(password, acc.salt);
  if (hash !== acc.passwordHash) {
    throw new Error('Invalid email or password.');
  }
  const updated: LocalAccountRecord = {
    ...acc,
    lastLoginAt: new Date().toISOString(),
  };
  await db.put('accounts', updated);
  await db.put('meta', { key: 'activeSessionUserId', value: acc.id });
  return accountToPublic(updated);
}

export async function signUpLocalAccount(
  name: string,
  email: string,
  password: string
): Promise<UserPublic> {
  await ensureSeededAdminAccount();
  const cleanEmail = email.trim().toLowerCase();
  const db = await getDb();
  const existing = await db.getFromIndex('accounts', 'byEmail', cleanEmail);
  if (existing) {
    throw new Error('An account with this email already exists on this device.');
  }
  const salt = crypto.randomUUID();
  const passwordHash = await hashPasswordSha256(password, salt);
  const account: LocalAccountRecord = {
    id: `local-user-${crypto.randomUUID()}`,
    email: cleanEmail,
    name: name.trim() || cleanEmail.split('@')[0],
    role: 'user',
    salt,
    passwordHash,
    plan: 'free',
    billingCycle: 'monthly',
    status: 'free',
    currentPeriodEnd: null,
    usageDayKey: todayUtcKey(),
    usageToday: 0,
    createdAt: new Date().toISOString(),
    lastLoginAt: new Date().toISOString(),
  };
  await db.put('accounts', account);
  await db.put('meta', { key: 'activeSessionUserId', value: account.id });
  return accountToPublic(account);
}

export async function signOutLocalAccount(): Promise<void> {
  const db = await getDb();
  await db.delete('meta', 'activeSessionUserId');
}

export async function changeLocalAccountPassword(
  userId: string,
  currentPassword: string,
  newPassword: string
): Promise<void> {
  const db = await getDb();
  const acc = await db.get('accounts', userId);
  if (!acc) throw new Error('Account not found.');
  const currentHash = await hashPasswordSha256(currentPassword, acc.salt);
  if (currentHash !== acc.passwordHash) {
    throw new Error('Current password is incorrect.');
  }
  const newSalt = crypto.randomUUID();
  const newHash = await hashPasswordSha256(newPassword, newSalt);
  await db.put('accounts', { ...acc, salt: newSalt, passwordHash: newHash });
}

export async function getLocalBillingStatus(userId: string): Promise<BillingStatusResponse | null> {
  const db = await getDb();
  const acc = await db.get('accounts', userId);
  return acc ? accountToBillingStatus(acc) : null;
}

export async function incrementLocalDailyUsage(userId: string): Promise<void> {
  const db = await getDb();
  const acc = await db.get('accounts', userId);
  if (!acc) return;
  const day = todayUtcKey();
  const count = acc.usageDayKey === day ? acc.usageToday + 1 : 1;
  await db.put('accounts', { ...acc, usageDayKey: day, usageToday: count });
}

export async function recordLocalProUpgrade(opts: {
  userId: string;
  billingCycle: BillingCycle;
  paymentMethod: PaymentTransactionRecord['paymentMethod'];
  paymentDetailsMasked: string | null;
}): Promise<{ transaction: PaymentTransactionRecord; billing: BillingStatusResponse }> {
  const db = await getDb();
  const acc = await db.get('accounts', opts.userId);
  if (!acc) throw new Error('Sign in to activate a local workspace plan.');

  const now = new Date();
  const periodEnd = new Date(now);
  periodEnd.setDate(periodEnd.getDate() + (opts.billingCycle === 'yearly' ? 365 : 30));

  const updatedAcc: LocalAccountRecord = {
    ...acc,
    plan: 'pro',
    billingCycle: opts.billingCycle,
    status: 'active',
    currentPeriodEnd: periodEnd.toISOString(),
  };
  await db.put('accounts', updatedAcc);

  const amountCents = opts.billingCycle === 'yearly' ? 18000 : 1900;
  const txn: PaymentTransactionRecord = {
    id: `txn-${crypto.randomUUID()}`,
    userId: opts.userId,
    orderId: `ORD-${Date.now().toString(36).toUpperCase()}`,
    plan: 'pro',
    billingCycle: opts.billingCycle,
    amountCents,
    currency: 'USD',
    gateway: 'marco_pay',
    paymentMethod: opts.paymentMethod,
    paymentDetailsMasked: opts.paymentDetailsMasked,
    status: 'succeeded',
    receiptNumber: `MARCO-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
    failureReason: null,
    createdAt: now.toISOString(),
    completedAt: now.toISOString(),
  };
  await db.put('transactions', { ...txn, userId: opts.userId });

  return { transaction: txn, billing: accountToBillingStatus(updatedAcc) };
}

export async function cancelLocalProPlan(userId: string): Promise<BillingStatusResponse | null> {
  const db = await getDb();
  const acc = await db.get('accounts', userId);
  if (!acc) return null;
  const updatedAcc: LocalAccountRecord = {
    ...acc,
    plan: 'free',
    status: 'canceled',
    currentPeriodEnd: null,
  };
  await db.put('accounts', updatedAcc);
  return accountToBillingStatus(updatedAcc);
}

export async function listLocalTransactions(userId: string): Promise<PaymentTransactionRecord[]> {
  const db = await getDb();
  const rows = await db.getAllFromIndex('transactions', 'byUser', userId);
  return rows
    .map(({ userId: _uid, ...rec }) => rec as PaymentTransactionRecord)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

/* ----------------------------- Game Storage -------------------------------- */

export async function saveGameSlot(
  gameName: string,
  slotName: string,
  data: unknown
): Promise<GameSaveRecord> {
  const db = await getDb();
  const rec: GameSaveRecord = {
    compositeKey: `${gameName}::${slotName}`,
    gameName,
    slotName,
    data,
    updatedAt: new Date().toISOString(),
  };
  await db.put('gameSaves', rec);
  return rec;
}

export async function listGameSaves(gameName: string): Promise<GameSaveRecord[]> {
  const db = await getDb();
  const rows = await db.getAllFromIndex('gameSaves', 'byGame', gameName);
  return rows.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

export async function deleteGameSave(compositeKey: string): Promise<void> {
  const db = await getDb();
  await db.delete('gameSaves', compositeKey);
}

export async function recordRecentGame(rec: RecentGameRecord): Promise<void> {
  const db = await getDb();
  await db.put('recentGames', rec);
}

export async function listRecentGames(): Promise<RecentGameRecord[]> {
  const db = await getDb();
  const rows = await db.getAll('recentGames');
  return rows
    .sort((a, b) => new Date(b.lastPlayedAt).getTime() - new Date(a.lastPlayedAt).getTime())
    .slice(0, 20);
}

export async function removeRecentGame(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('recentGames', id);
}

/* -------------------------- Backup / Export / Wipe ------------------------- */

export interface MarcoBackupBundle {
  schemaVersion: 1;
  exportedAt: string;
  conversations: Conversation[];
  projects: Project[];
  prompts: PromptTemplate[];
  settings?: MarcoSettings;
  gameSaves: GameSaveRecord[];
  recentGames: RecentGameRecord[];
}

export async function exportFullBackup(userId: string): Promise<MarcoBackupBundle> {
  const db = await getDb();
  const [conversations, projects, prompts, settingsRow, gameSaves, recentGames] = await Promise.all([
    listLocalConversations(userId),
    listLocalProjects(userId),
    listLocalPrompts(userId),
    db.get('settings', userId),
    db.getAll('gameSaves'),
    listRecentGames(),
  ]);

  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    conversations,
    projects,
    prompts,
    settings: settingsRow?.settings,
    gameSaves,
    recentGames,
  };
}

export async function importFullBackup(
  userId: string,
  jsonText: string
): Promise<{ importedConversations: number; importedProjects: number; importedPrompts: number }> {
  const parsed = JSON.parse(jsonText) as Partial<MarcoBackupBundle>;
  if (!parsed || parsed.schemaVersion !== 1 || !Array.isArray(parsed.conversations)) {
    throw new Error('Invalid MARCO AI backup JSON file.');
  }

  const db = await getDb();
  let importedConversations = 0;
  let importedProjects = 0;
  let importedPrompts = 0;

  for (const conv of parsed.conversations) {
    if (conv?.id && Array.isArray(conv.messages)) {
      await db.put('conversations', { ...conv, userId });
      importedConversations++;
    }
  }
  if (Array.isArray(parsed.projects)) {
    for (const proj of parsed.projects) {
      if (proj?.id && proj.name) {
        await db.put('projects', { ...proj, userId });
        importedProjects++;
      }
    }
  }
  if (Array.isArray(parsed.prompts)) {
    for (const prompt of parsed.prompts) {
      if (prompt?.id && prompt.content) {
        await db.put('prompts', { ...prompt, userId });
        importedPrompts++;
      }
    }
  }
  if (parsed.settings && typeof parsed.settings === 'object') {
    await db.put('settings', {
      userId,
      settings: parsed.settings,
      updatedAt: new Date().toISOString(),
    });
  }
  if (Array.isArray(parsed.gameSaves)) {
    for (const save of parsed.gameSaves) {
      if (save?.compositeKey && save.gameName) {
        await db.put('gameSaves', save);
      }
    }
  }
  if (Array.isArray(parsed.recentGames)) {
    for (const recent of parsed.recentGames) {
      if (recent?.id && recent.name) {
        await db.put('recentGames', recent);
      }
    }
  }

  return { importedConversations, importedProjects, importedPrompts };
}

export async function clearAllLocalData(): Promise<void> {
  const db = await getDb();
  await Promise.all([
    db.clear('conversations'),
    db.clear('projects'),
    db.clear('prompts'),
    db.clear('settings'),
    db.clear('encryptedKeys'),
    db.clear('accounts'),
    db.clear('transactions'),
    db.clear('meta'),
    db.clear('gameSaves'),
    db.clear('recentGames'),
    clearMasterCryptoKey(),
  ]);
  try {
    localStorage.removeItem('marco_guest_conversations_v1');
    localStorage.removeItem('marco_guest_settings_v1');
    localStorage.removeItem('marco_guest_byok_v1');
    localStorage.removeItem('marco_ai_last_user');
  } catch {
    // Ignore storage cleanup errors
  }
}
