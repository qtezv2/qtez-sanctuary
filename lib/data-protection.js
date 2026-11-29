import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

function assertKey(key) {
  if (!Buffer.isBuffer(key) || key.length !== KEY_BYTES) {
    throw new TypeError('A 32-byte ORDER_DATA_ENCRYPTION_KEY is required.');
  }
}

export function parseEncryptionKey(value) {
  const encoded = String(value || '').trim();
  if (!encoded) return null;

  const key = Buffer.from(encoded, 'base64');
  if (key.length !== KEY_BYTES || key.toString('base64') !== encoded) {
    throw new Error('ORDER_DATA_ENCRYPTION_KEY must be a canonical base64-encoded 32-byte key.');
  }
  return key;
}

export function deriveSubkey(masterKey, purpose) {
  assertKey(masterKey);
  const context = String(purpose || '').trim();
  if (!context) throw new Error('A key-derivation purpose is required.');
  return createHmac('sha256', masterKey).update('QTZ-Sanctuary\\0' + context).digest();
}

export function isEncryptedJson(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value)
    && value.$encrypted === ALGORITHM);
}

export function encryptJson(value, key) {
  assertKey(key);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const plaintext = Buffer.from(JSON.stringify(value), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);

  return {
    $encrypted: ALGORITHM,
    version: 1,
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: ciphertext.toString('base64'),
  };
}

export function decryptJson(envelope, key) {
  assertKey(key);
  if (!isEncryptedJson(envelope) || envelope.version !== 1) {
    throw new Error('Unsupported or malformed encrypted order-data envelope.');
  }

  const iv = Buffer.from(String(envelope.iv || ''), 'base64');
  const tag = Buffer.from(String(envelope.tag || ''), 'base64');
  const ciphertext = Buffer.from(String(envelope.data || ''), 'base64');
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES || ciphertext.length === 0) {
    throw new Error('Malformed encrypted order-data envelope.');
  }

  try {
    const decipher = createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return JSON.parse(plaintext.toString('utf8'));
  } catch {
    throw new Error('Could not decrypt order data. Check ORDER_DATA_ENCRYPTION_KEY; do not replace it with a new key.');
  }
}
