import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { deriveSubkey } from '../lib/data-protection.js';
import {
  cartFingerprint,
  compareDecimalStrings,
  EVENT_STATUS,
  formatCents,
  isAllowedCheckoutUrl,
  isPublicHttpsBaseUrl,
  priceCart,
  verifyWebhookSignature,
} from '../lib/payment-core.js';
let createApplication;
let integrationSkip = '';
try { ({ createApplication } = await import('../server.js')); }
catch (error) {
  if (error.code === 'ERR_MODULE_NOT_FOUND') integrationSkip = 'Run npm install to install the server dependencies before running integration tests.';
  else throw error;
}

 test('server-side catalogue prices the cart in integer cents', () => {
  const priced = priceCart([
    { id: '75t', qty: 1, fw: 'advanced' },
    { id: 'ferrum', qty: 2, express: true },
    { id: 'smm', qty: 1 },
  ]);
  assert.equal(priced.total, '1578.00');
  assert.equal(priced.renewalMonthly, '159.00');
  assert.equal(priced.items[0].unit_price, '340.00');
  assert.equal(priced.items[1].unit_price, '240.00');
  const fingerprintKey = deriveSubkey(Buffer.alloc(32, 7), 'checkout-fingerprint-v1');
  const fingerprint = cartFingerprint(priced, null, fingerprintKey);
  assert.equal(fingerprint.length, 64);
  assert.notEqual(
    fingerprint,
    cartFingerprint(priced, null, deriveSubkey(Buffer.alloc(32, 8), 'checkout-fingerprint-v1')),
    'checkout fingerprints must be keyed so customer data cannot be guessed from a plain hash',
  );
});

test('physical hardware requires shipping details and retains existing prices', () => {
  const makcu = priceCart([{ id: 'makcu', qty: 1 }]);
  const makcuExpress = priceCart([{ id: 'makcu', qty: 1, express: true }]);
  const dmaCardExpress = priceCart([{ id: '75t', qty: 1, express: true }]);
  const digital = priceCart([{ id: 'basic', qty: 1 }]);
  assert.equal(makcu.total, '35.00');
  assert.equal(makcu.requiresShipping, true);
  assert.equal(makcuExpress.total, '55.00');
  assert.equal(dmaCardExpress.total, '130.00');
  assert.equal(digital.requiresShipping, false);
});

test('cart rejects invalid products, invalid firmware and excessive quantity', () => {
  assert.throws(() => priceCart([{ id: 'not-a-product', qty: 1 }]), /Invalid product/);
  assert.throws(() => priceCart([{ id: '75t', qty: 1, fw: 'flagship' }]), /Invalid firmware/);
  assert.throws(() => priceCart([{ id: 'ferrum', qty: 11 }]), /Maximum quantity/);
  assert.throws(() => priceCart([{ id: 'basic', qty: 1, express: true }]), /Express shipping/);
});

test('decimal comparison avoids floating point rounding', () => {
  assert.equal(compareDecimalStrings('758.00', '758'), 0);
  assert.equal(compareDecimalStrings('758.00000001', '758'), 1);
  assert.equal(compareDecimalStrings('757.99', '758'), -1);
  assert.equal(compareDecimalStrings('not-money', '1'), null);
  assert.equal(formatCents(75800), '758.00');
});

test('NoHoldPay webhook HMAC verifies raw bytes and enforces the timestamp window', () => {
  const secret = 'test-webhook-secret';
  const raw = Buffer.from('{"id":"evt_12345678","event":"payment.confirmed"}');
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac('sha256', secret).update(`${timestamp}.`).update(raw).digest('hex');
  assert.deepEqual(verifyWebhookSignature(raw, `t=${timestamp},v1=${signature}`, secret), { valid: true, reason: 'ok' });
  assert.equal(verifyWebhookSignature(Buffer.from(raw.toString() + ' '), `t=${timestamp},v1=${signature}`, secret).valid, false);
  assert.equal(verifyWebhookSignature(raw, `t=${Number(timestamp) - 600},v1=${signature}`, secret).reason, 'timestamp_out_of_range');
  assert.equal(verifyWebhookSignature(raw, `t=${timestamp},v1=${'a'.repeat(64)}`, secret).reason, 'signature_mismatch');
});

test('public URL and hosted checkout URL checks are strict', () => {
  assert.equal(isPublicHttpsBaseUrl('https://qtezsanctuary.com'), true);
  assert.equal(isPublicHttpsBaseUrl('http://qtezsanctuary.com'), false);
  assert.equal(isPublicHttpsBaseUrl('https://localhost'), false);
  assert.equal(isPublicHttpsBaseUrl('https://127.0.0.1'), false);
  assert.equal(isPublicHttpsBaseUrl('https://qtezsanctuary.local'), false);
  assert.equal(isAllowedCheckoutUrl('https://checkout.noholdpay.com/abc'), true);
  assert.equal(isAllowedCheckoutUrl('https://evil.example/redirect'), false);
});

test('application refuses to open customer order data without an encryption key', { skip: integrationSkip || false }, async () => {
  await assert.rejects(
    () => createApplication({ env: { NODE_ENV: 'test', DATA_DIR: path.join(os.tmpdir(), 'qtez-no-key-test') } }),
    /ORDER_DATA_ENCRYPTION_KEY is required/,
  );
});

test('NoHoldPay checkout is idempotent and a confirmed webhook is re-verified before paid', { skip: integrationSkip || false }, async (t) => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'qtez-payment-test-'));
  const dbFile = path.join(tempDir, 'orders.json');
  const secret = 'integration-test-secret';
  const providerPayments = new Map();
  let createCalls = 0;

  const provider = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
    res.setHeader('Content-Type', 'application/json');

    if (req.method === 'POST' && req.url === '/api/v1/payments') {
      createCalls += 1;
      const payment = {
        id: `pay_${createCalls}`,
        status: 'pending',
        fiat_amount: body.fiat_amount,
        fiat_currency: body.fiat_currency,
        order_id: body.order_id,
        checkout_url: `https://checkout.noholdpay.com/pay_${createCalls}`,
        expires_at: new Date(Date.now() + 20 * 60_000).toISOString(),
      };
      providerPayments.set(payment.id, payment);
      res.writeHead(201).end(JSON.stringify({ data: payment }));
      return;
    }

    if (req.method === 'GET' && req.url.startsWith('/api/v1/payments/')) {
      const id = decodeURIComponent(req.url.split('/').pop());
      const payment = providerPayments.get(id);
      if (!payment) {
        res.writeHead(404).end(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Not found' } }));
        return;
      }
      res.writeHead(200).end(JSON.stringify({ data: payment }));
      return;
    }

    res.writeHead(404).end(JSON.stringify({ error: { message: 'Unknown endpoint' } }));
  });
  await new Promise((resolve) => provider.listen(0, '127.0.0.1', resolve));
  const providerPort = provider.address().port;
  const encryptionKey = Buffer.alloc(32, 7).toString('base64');
  const env = {
    ...process.env,
    PORT: '0',
    NODE_ENV: 'test',
    DATA_DIR: tempDir,
    ORDER_DATA_ENCRYPTION_KEY: encryptionKey,
    NOHOLDPAY_API_BASE: `http://127.0.0.1:${providerPort}`,
    NOHOLDPAY_API_KEY: 'pk_test_unit_test_key',
    NOHOLDPAY_WEBHOOK_SECRET: secret,
    ALLOW_TEST_CHECKOUT: 'true',
    PUBLIC_BASE_URL: '',
    STORE_CURRENCY: 'USD',
    TRUST_PROXY: 'loopback',
  };
  const { app, store } = await createApplication({ env, dataFile: dbFile });
  const storeServer = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => storeServer.once('listening', resolve));
  const base = `http://127.0.0.1:${storeServer.address().port}`;

  const home = await fetch(`${base}/`);
  assert.match(home.headers.get('content-security-policy') || '', /script-src 'self'/);
  assert.equal(home.headers.get('x-frame-options'), 'DENY');
  assert.equal(home.headers.get('permissions-policy'), 'camera=(), microphone=(), geolocation=()');
  const privateDeployFile = await fetch(`${base}/qtez-sanctuary-v12-deploy/server.js`);
  assert.equal(privateDeployFile.status, 404, 'the duplicate deployment tree must not be publicly served');

  t.after(async () => {
    await new Promise((resolve) => storeServer.close(resolve));
    await new Promise((resolve) => provider.close(resolve));
    await rm(tempDir, { recursive: true, force: true });
  });

  const idempotencyKey = randomUUID();
  const createPayload = {
    items: [{ id: '75t', qty: 1 }],
    shipping_address: {
      full_name: 'Test Buyer',
      email: 'buyer@example.com',
      phone: '+1 555 010 1234',
      address_line1: '123 Test Street',
      address_line2: '',
      city: 'Test City',
      region: 'Test State',
      postal_code: '12345',
      country: 'United States',
    },
  };
  const missingAddress = await fetch(`${base}/api/checkout/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify({ items: createPayload.items }),
  });
  assert.equal(missingAddress.status, 400);
  assert.equal((await missingAddress.json()).code, 'SHIPPING_ADDRESS_REQUIRED');

  const first = await fetch(`${base}/api/checkout/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(createPayload),
  });
  assert.equal(first.status, 201);
  const firstBody = await first.json();
  assert.equal(firstBody.checkout_url, 'https://checkout.noholdpay.com/pay_1');
  assert.equal(store.db.orders[firstBody.order_id].shipping_address.email, 'buyer@example.com');
  assert.equal(store.db.orders[firstBody.order_id].shipping_methods[0].method, 'standard');
  const persistedText = await readFile(dbFile, 'utf8');
  const persistedDb = JSON.parse(persistedText);
  assert.equal(persistedText.includes('buyer@example.com'), false, 'customer email must not be written in plaintext');
  assert.equal(persistedDb.orders[firstBody.order_id].shipping_address.$encrypted, 'aes-256-gcm');

  const second = await fetch(`${base}/api/checkout/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(createPayload),
  });
  assert.equal(second.status, 200);
  assert.equal((await second.json()).reused, true);
  assert.equal(createCalls, 1, 'same browser checkout must not create a second provider invoice');

  const payment = providerPayments.get('pay_1');
  payment.status = 'confirmed';
  providerPayments.set('pay_1', payment);
  const event = {
    id: 'evt_12345678',
    event: 'payment.confirmed',
    created_at: new Date().toISOString(),
    data: { id: 'pay_1', order_id: firstBody.order_id, status: 'confirmed' },
  };
  const raw = Buffer.from(JSON.stringify(event));
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac('sha256', secret).update(`${timestamp}.`).update(raw).digest('hex');

  const forged = await fetch(`${base}/api/webhooks/noholdpay`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Webhook-Signature': `t=${timestamp},v1=${'0'.repeat(64)}` },
    body: raw,
  });
  assert.equal(forged.status, 401, 'unsigned/forged callbacks must be rejected');

  const delivered = await fetch(`${base}/api/webhooks/noholdpay`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Webhook-Event': event.event, 'X-Webhook-Signature': `t=${timestamp},v1=${signature}` },
    body: raw,
  });
  assert.equal(delivered.status, 200);

  const orderResponse = await fetch(`${base}/api/orders/${encodeURIComponent(firstBody.order_id)}`);
  assert.equal(orderResponse.status, 200);
  const publicOrder = await orderResponse.json();
  assert.equal(publicOrder.status, 'paid');
  assert.equal(publicOrder.shipping_address, undefined, 'public order status must never expose customer PII');

  const duplicate = await fetch(`${base}/api/webhooks/noholdpay`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Webhook-Event': event.event, 'X-Webhook-Signature': `t=${timestamp},v1=${signature}` },
    body: raw,
  });
  assert.equal(duplicate.status, 200);
});
