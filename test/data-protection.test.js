import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createFileStore } from '../lib/file-store.js';
import { decryptJson, encryptJson, parseEncryptionKey } from '../lib/data-protection.js';

const key = Buffer.alloc(32, 0x51);

test('AES-256-GCM encrypts customer fields and authenticates ciphertext', () => {
  const customer = { full_name: 'Test Buyer', email: 'buyer@example.com', phone: '+1 555 010 1234' };
  const encrypted = encryptJson(customer, key);

  assert.equal(encrypted.$encrypted, 'aes-256-gcm');
  assert.equal(JSON.stringify(encrypted).includes(customer.email), false);
  assert.deepEqual(decryptJson(encrypted, key), customer);
  assert.throws(() => decryptJson(encrypted, Buffer.alloc(32, 0x52)), /Could not decrypt/);

  const tampered = { ...encrypted, tag: Buffer.from(encrypted.tag, 'base64').map((byte, index) => index === 0 ? byte ^ 1 : byte).toString('base64') };
  assert.throws(() => decryptJson(tampered, key), /Could not decrypt/);
});

test('encryption key parser accepts only canonical base64 32-byte keys', () => {
  assert.deepEqual(parseEncryptionKey(key.toString('base64')), key);
  assert.equal(parseEncryptionKey(''), null);
  assert.throws(() => parseEncryptionKey('too-short'), /32-byte key/);
});

test('order store encrypts addresses on disk and decrypts them for server use', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'qtez-encryption-test-'));
  const filePath = path.join(directory, 'orders.json');

  try {
    const store = await createFileStore(filePath, { encryptionKey: key });
    store.db.orders['QTZ-TEST-ORDER'] = {
      id: 'QTZ-TEST-ORDER',
      shipping_address: {
        full_name: 'Test Buyer',
        email: 'buyer@example.com',
        phone: '+1 555 010 1234',
        address_line1: '123 Test Street',
      },
    };
    await store.save();

    const raw = await readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    assert.equal(raw.includes('buyer@example.com'), false);
    assert.equal(raw.includes('123 Test Street'), false);
    assert.equal(parsed.orders['QTZ-TEST-ORDER'].shipping_address.$encrypted, 'aes-256-gcm');

    const reopened = await createFileStore(filePath, { encryptionKey: key });
    assert.equal(reopened.db.orders['QTZ-TEST-ORDER'].shipping_address.email, 'buyer@example.com');
    assert.equal(reopened.db.orders['QTZ-TEST-ORDER'].shipping_address.address_line1, '123 Test Street');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('legacy plaintext order addresses are migrated to encrypted storage on save', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'qtez-migration-test-'));
  const filePath = path.join(directory, 'orders.json');

  try {
    await writeFile(filePath, JSON.stringify({
      version: 1,
      orders: {
        'QTZ-LEGACY': {
          id: 'QTZ-LEGACY',
          shipping_address: { full_name: 'Legacy Buyer', email: 'legacy@example.com' },
        },
      },
      events: {},
      checkoutRequests: {},
    }));

    const store = await createFileStore(filePath, { encryptionKey: key });
    assert.equal(store.db.orders['QTZ-LEGACY'].shipping_address.email, 'legacy@example.com');
    await store.save();

    const raw = await readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    assert.equal(raw.includes('legacy@example.com'), false);
    assert.equal(parsed.orders['QTZ-LEGACY'].shipping_address.$encrypted, 'aes-256-gcm');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
