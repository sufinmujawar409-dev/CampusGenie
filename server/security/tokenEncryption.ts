import crypto from 'crypto';

export interface EncryptedTokenBlob {
  algorithm: 'aes-256-gcm';
  keyVersion: number;
  iv: string; // base64url (12 bytes)
  authTag: string; // base64url (16 bytes)
  ciphertext: string; // base64url
}

const AES_GCM_IV_BYTES = 12;
const AES_GCM_TAG_BYTES = 16;
const CURRENT_KEY_VERSION = 1;
const DEFAULT_AAD = Buffer.from('campusgenie:gmail-oauth:kle-bca-gokak:v1', 'utf8');

/**
 * Derives a 256-bit AES key from GOOGLE_TOKEN_ENCRYPTION_KEY.
 * Accepts 64-char hex, 32-byte base64/base64url, or any high-entropy >= 32 character secret
 * via domain-separated HKDF-SHA256. Never falls back to hardcoded keys or JWT_SECRET.
 */
export function deriveAes256TokenKey(rawKey: string): Buffer {
  if (typeof rawKey !== 'string') {
    throw new Error('GOOGLE_TOKEN_ENCRYPTION_KEY must be configured.');
  }
  const trimmed = rawKey.trim();
  if (trimmed.length < 32 || /[\r\n\0]/.test(trimmed)) {
    throw new Error('GOOGLE_TOKEN_ENCRYPTION_KEY must be at least 32 valid characters.');
  }

  if (/^[0-9a-f]{64}$/i.test(trimmed)) {
    return Buffer.from(trimmed, 'hex');
  }

  if (/^[A-Za-z0-9+/=-]{43,44}$/.test(trimmed) || /^[A-Za-z0-9_-]{43,44}$/.test(trimmed)) {
    const normalized = trimmed.replace(/-/g, '+').replace(/_/g, '/');
    const decoded = Buffer.from(normalized, 'base64');
    if (decoded.length === 32) {
      return decoded;
    }
  }

  return Buffer.from(
    crypto.hkdfSync(
      'sha256',
      Buffer.from(trimmed, 'utf8'),
      Buffer.from('campusgenie-google-oauth-token-salt-v1', 'utf8'),
      Buffer.from('aes-256-gcm-v1', 'utf8'),
      32,
    ),
  );
}

/**
 * Encrypts a sensitive OAuth token using AES-256-GCM with a fresh 96-bit CSPRNG IV
 * and authenticated context AAD.
 */
export function encryptOAuthToken(
  plaintextToken: string,
  rawEncryptionKey: string,
  aad: Buffer = DEFAULT_AAD,
): EncryptedTokenBlob {
  if (typeof plaintextToken !== 'string' || plaintextToken.length === 0) {
    throw new Error('Cannot encrypt empty OAuth token.');
  }
  const key = deriveAes256TokenKey(rawEncryptionKey);
  const iv = crypto.randomBytes(AES_GCM_IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, {
    authTagLength: AES_GCM_TAG_BYTES,
  });
  cipher.setAAD(aad);

  const encrypted = Buffer.concat([cipher.update(plaintextToken, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    algorithm: 'aes-256-gcm',
    keyVersion: CURRENT_KEY_VERSION,
    iv: iv.toString('base64url'),
    authTag: authTag.toString('base64url'),
    ciphertext: encrypted.toString('base64url'),
  };
}

/**
 * Decrypts an AES-256-GCM encrypted OAuth token blob and verifies authentication tag & AAD.
 * Throws a sanitized error on key mismatch or ciphertext tampering.
 */
export function decryptOAuthToken(
  blob: EncryptedTokenBlob,
  rawEncryptionKey: string,
  aad: Buffer = DEFAULT_AAD,
): string {
  if (!blob || blob.algorithm !== 'aes-256-gcm') {
    throw new Error('Unsupported encrypted OAuth token format.');
  }
  const key = deriveAes256TokenKey(rawEncryptionKey);
  const iv = Buffer.from(blob.iv, 'base64url');
  const authTag = Buffer.from(blob.authTag, 'base64url');
  const ciphertext = Buffer.from(blob.ciphertext, 'base64url');

  if (iv.length !== AES_GCM_IV_BYTES || authTag.length !== AES_GCM_TAG_BYTES) {
    throw new Error('Invalid encrypted OAuth token envelope.');
  }

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, {
    authTagLength: AES_GCM_TAG_BYTES,
  });
  decipher.setAAD(aad);
  decipher.setAuthTag(authTag);

  try {
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    throw new Error('Failed to decrypt stored OAuth token (authentication failed).');
  }
}
