import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const EMPTY_DB = () => ({ version: 1, orders: {}, events: {}, checkoutRequests: {} });

export async function createFileStore(filePath) {
  const directory = path.dirname(filePath);
  await mkdir(directory, { recursive: true });

  let db;
  try {
    const parsed = JSON.parse(await readFile(filePath, 'utf8'));
    db = {
      ...EMPTY_DB(),
      ...parsed,
      orders: parsed.orders && typeof parsed.orders === 'object' ? parsed.orders : {},
      events: parsed.events && typeof parsed.events === 'object' ? parsed.events : {},
      checkoutRequests: parsed.checkoutRequests && typeof parsed.checkoutRequests === 'object' ? parsed.checkoutRequests : {},
    };
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Error(`Could not read the order database: ${error.message}`);
    db = EMPTY_DB();
  }

  let writeQueue = Promise.resolve();
  const locks = new Map();

  async function save() {
    const snapshot = JSON.stringify(db, null, 2);
    writeQueue = writeQueue.catch(() => {}).then(async () => {
      const temporary = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
      await writeFile(temporary, snapshot, { encoding: 'utf8', mode: 0o600 });
      await rename(temporary, filePath);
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
