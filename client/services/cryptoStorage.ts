import { openDB, type IDBPDatabase } from 'idb';

const KEYSTORE_DB_NAME = 'marco-ai-keystore-v1';
const KEYSTORE_STORE = 'keys';
const MASTER_KEY_ID = 'marco-master-aes-gcm-v1';

interface KeyStoreSchema {
  keys: {
    key: string;
    value: { id: string; key: CryptoKey; createdAt: string };
  };
}

let cachedKeyPromise: Promise<CryptoKey> | null = null;

async function openKeyStore(): Promise<IDBPDatabase<KeyStoreSchema>> {
  return openDB<KeyStoreSchema>(KEYSTORE_DB_NAME, 1, {
    upgrade(db) {
      if (!db.objectStoreNames.contains(KEYSTORE_STORE)) {
        db.createObjectStore(KEYSTORE_STORE, { keyPath: 'id' });
      }
    },
  });
}

async function getOrCreateMasterKey(): Promise<CryptoKey> {
  if (!cachedKeyPromise) {
    cachedKeyPromise = (async () => {
      const db = await openKeyStore();
      const existing = await db.get(KEYSTORE_STORE, MASTER_KEY_ID);
      if (existing?.key) {
        return existing.key;
      }
      // Non-extractable AES-GCM key persisted inside IndexedDB
      const generated = await window.crypto.subtle.generateKey(
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
      );
      await db.put(KEYSTORE_STORE, {
        id: MASTER_KEY_ID,
        key: generated,
        createdAt: new Date().toISOString(),
      });
      return generated;
    })();
  }
  return cachedKeyPromise;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export interface EncryptedSecretPayload {
  iv: string;
  ciphertext: string;
}

export async function encryptSecret(plaintext: string): Promise<EncryptedSecretPayload> {
  const key = await getOrCreateMasterKey();
  const ivBuffer = new ArrayBuffer(12);
  const iv = new Uint8Array(ivBuffer);
  window.crypto.getRandomValues(iv);
  const encoded = new TextEncoder().encode(plaintext);
  const cipherBuffer = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoded
  );
  return {
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(cipherBuffer)),
  };
}

export async function decryptSecret(payload: EncryptedSecretPayload): Promise<string | null> {
  try {
    const key = await getOrCreateMasterKey();
    const iv = base64ToBytes(payload.iv);
    const cipherBytes = base64ToBytes(payload.ciphertext);
    const plainBuffer = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      cipherBytes
    );
    return new TextDecoder().decode(plainBuffer);
  } catch {
    return null;
  }
}

export async function hashPasswordSha256(password: string, salt: string): Promise<string> {
  const input = new TextEncoder().encode(`${salt}:${password}`);
  const digest = await window.crypto.subtle.digest('SHA-256', input);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function clearMasterCryptoKey(): Promise<void> {
  cachedKeyPromise = null;
  const db = await openKeyStore();
  await db.clear(KEYSTORE_STORE);
}
