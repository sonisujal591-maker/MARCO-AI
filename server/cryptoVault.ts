import crypto from 'node:crypto';

export interface EncryptedBlob {
  iv: string;
  tag: string;
  ciphertext: string;
  last4: string;
  updatedAt: string;
}

// Derive a 32-byte AES-256 key from ENCRYPTION_KEY env var, or ephemeral boot key
const RAW_ENCRYPTION_SECRET =
  (process.env.ENCRYPTION_KEY || '').trim() || crypto.randomBytes(32).toString('hex');

function getAesKey(): Buffer {
  return crypto.createHash('sha256').update(RAW_ENCRYPTION_SECRET, 'utf8').digest();
}

export function encryptApiKey(plaintextKey: string): EncryptedBlob {
  const trimmed = plaintextKey.trim();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getAesKey(), iv);
  const encrypted = Buffer.concat([cipher.update(trimmed, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext: encrypted.toString('base64'),
    last4: trimmed.slice(-4),
    updatedAt: new Date().toISOString(),
  };
}

export function decryptApiKey(blob: EncryptedBlob): string | null {
  try {
    const iv = Buffer.from(blob.iv, 'base64');
    const tag = Buffer.from(blob.tag, 'base64');
    const ciphertext = Buffer.from(blob.ciphertext, 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', getAesKey(), iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

export function scrubPotentialKeys(input: string): string {
  return input
    .replace(/sk-[a-zA-Z0-9_-]{10,}/g, '[redacted]')
    .replace(/gsk_[a-zA-Z0-9_-]{10,}/g, '[redacted]')
    .replace(/AIza[a-zA-Z0-9_-]{10,}/g, '[redacted]')
    .replace(/tvly-[a-zA-Z0-9_-]{10,}/g, '[redacted]')
    .replace(/BSA[a-zA-Z0-9_-]{10,}/g, '[redacted]');
}
