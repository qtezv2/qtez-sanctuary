import { chmod, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { decryptJson, encryptJson, isEncryptedJson } from './data-protection.js';

const EMPTY_DB = () => ({ version: 1, orders: {}, events: {}, checkoutRequests: {} });

export async function createFileStore(filePath, { encryptionKey } = {}) {
  if (!Buffer.isBuffer(encryptionKey) || encryptionKey.length !== 32) {
    throw new Error('ORDER_DATA_ENCRYPTION_KEY is required before the order database can be opened.');
  }

  const directory = path.dirname(filePath);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  try {
    await chmod(directory, 0o700);
  } catch (error) {
    if (!['EPERM', 'ENOSYS', 'ENOTSUP'].includes(error.code)) throw error;
  }

  let db;
  try {
    const parsed = JSON.parse(await readFile(filePath, 'utf8'));
    db = {
      ...EMPTY_DB(),
      ...parsed,
      orders: parsed.orders && typeof parsed.orders === 'object' && !Array.isArray(parsed.orders) ? parsed.orders : {},
      events: parsed.events && typeof parsed.events === 'object' && !Array.isArray(parsed.events) ? parsed.events : {},
      checkoutRequests: parsed.checkoutRequests && typeof parsed.checkoutRequests === 'object' && !Array.isArray(parsed.checkoutRequests) ? parsed.checkoutRequests : {},
    };

    // Encrypted records are decrypted only in server memory. Legacy plaintext
    // addresses are accepted for one startup so the first save can migrate them.
    for (const order of Object.values(db.orders)) {
      if (!order || typeof order !== 'object' || !order.shipping_address) continue;
      if (isEncryptedJson(order.shipping_address)) {
        order.shipping_address = decryptJson(order.shipping_address, encryptionKey);
      } else if (typeof order.shipping_address !== 'object' || Array.isArray(order.shipping_address)) {
        throw new Error('The order database contains an invalid shipping-address record.');
      }
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error('Could not read or decrypt the order database: ' + error.message);
    db = EMPTY_DB();
  }

  let writeQueue = Promise.resolve();
  const locks = new Map();

  async function save() {
    // Encrypt a detached snapshot so the live in-memory records remain usable
    // for order fulfilment without ever writing customer PII in plaintext.
    const persisted = JSON.parse(JSON.stringify(db));
    for (const order of Object.values(persisted.orders)) {
      if (!order || typeof order !== 'object' || !order.shipping_address) continue;
      if (!isEncryptedJson(order.shipping_address)) {
        order.shipping_address = encryptJson(order.shipping_address, encryptionKey);
      }
    }
    const snapshot = JSON.stringify(persisted, null, 2);

    writeQueue = writeQueue.catch(() => {}).then(async () => {
      const temporary = filePath + '.' + process.pid + '.' + randomUUID() + '.tmp';
      try {
        await writeFile(temporary, snapshot, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
        await rename(temporary, filePath);
      } catch (error) {
        await unlink(temporary).catch(() => {});
        throw error;
      }
    });
    return writeQueue;
  }

  async function withLock(key, operation) {
    const previous = locks.get(key) ?? Promise.resolve();
    let release;
    const current = new Promise((resolve) => { release = resolve; });
    locks.set(key, current);
    await previous;
    try {
      return await operation();
    } finally {
      release();
      if (locks.get(key) === current) locks.delete(key);
    }
  }

  return { db, save, withLock, filePath };
}
