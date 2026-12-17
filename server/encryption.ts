import crypto from 'node:crypto';
import { logError } from './logger';

const ALGORITHM = 'aes-256-gcm';
let warnedMissingSecret = false;

function getEncryptionKey(): Buffer {
  const envSecret = process.env.MARCO_ENC_KEY || process.env.SESSION_SECRET;
  if (!envSecret && process.env.NODE_ENV === 'production' && !warnedMissingSecret) {
    warnedMissingSecret = true;
    logError('encryption_fallback_key_warning', {
      statusCode: 500,
      provider: 'security',
      latencyMs: 0,
      errorType: 'MARCO_ENC_KEY_UNSET',
    });
  }
  const secret = envSecret || 'marco-default-master-encryption-key-32-bytes!!';
  return crypto.createHash('sha256').update(secret).digest();
}

export function encryptApiKey(plainText: string): string {
  if (!plainText) return '';
  const iv = crypto.randomBytes(12);
  const key = getEncryptionKey();
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptApiKey(cipherText: string): string {
  if (!cipherText || !cipherText.includes(':')) return '';
  try {
    const parts = cipherText.split(':');
    if (parts.length !== 3) return '';
    const [ivHex, tagHex, encHex] = parts;
    if (!ivHex || !tagHex || !encHex) return '';
    const iv = Buffer.from(ivHex, 'hex');
    const tag = Buffer.from(tagHex, 'hex');
    const encrypted = Buffer.from(encHex, 'hex');
    if (iv.length !== 12 || tag.length !== 16) return '';
    const key = getEncryptionKey();
    const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return '';
  }
}
