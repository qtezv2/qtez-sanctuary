import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import 'dotenv/config';
import { createFileStore } from './lib/file-store.js';
import { deriveSubkey, parseEncryptionKey } from './lib/data-protection.js';
import {
  cartFingerprint,
  compareDecimalStrings,
  EVENT_STATUS,
  isAllowedCheckoutUrl,
  isPublicHttpsBaseUrl,
  priceCart,
  verifyWebhookSignature,
} from './lib/payment-core.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function getConfig(env = process.env) {
  const apiBase = String(env.NOHOLDPAY_API_BASE || 'https://api.noholdpay.com').replace(/\/$/, '');
  const config = {
    port: Number(env.PORT || 3000),
    apiBase,
    apiKey: String(env.NOHOLDPAY_API_KEY || '').trim(),
    webhookSecret: String(env.NOHOLDPAY_WEBHOOK_SECRET || '').trim(),
    discordWebhookUrl: String(env.DISCORD_ORDER_WEBHOOK_URL || '').trim(),
    publicBaseUrl: String(env.PUBLIC_BASE_URL || '').trim().replace(/\/$/, ''),
    currency: String(env.STORE_CURRENCY || 'USD').trim().toUpperCase(),
    allowTestCheckout: String(env.ALLOW_TEST_CHECKOUT || 'false').toLowerCase() === 'true',
    dataDir: path.resolve(__dirname, env.DATA_DIR || './data'),
    orderDataEncryptionKey: parseEncryptionKey(env.ORDER_DATA_ENCRYPTION_KEY),
    orderFingerprintKey: null,
    trustProxy: env.TRUST_PROXY === undefined ? 1 : (/^\d+$/.test(String(env.TRUST_PROXY)) ? Number(env.TRUST_PROXY) : env.TRUST_PROXY),
    nodeEnv: String(env.NODE_ENV || 'development'),
  };
  config.orderFingerprintKey = config.orderDataEncryptionKey
    ? deriveSubkey(config.orderDataEncryptionKey, 'checkout-fingerprint-v1')
    : null;
  return config;
}

function publicConfigProblem(config) {
  if (!config.orderDataEncryptionKey) return 'Customer order-data encryption is not configured. Checkout is disabled until ORDER_DATA_ENCRYPTION_KEY is set.';
  if (!config.apiKey) return 'NoHoldPay is not connected yet. The server API key has not been configured.';
  if (!config.apiKey.startsWith('pk_live_') && !config.apiKey.startsWith('pk_test_')) {
    return 'The NoHoldPay API key format is invalid. Use the full pk_live_ key for production.';
  }
  if (config.apiKey.startsWith('pk_test_') && !config.allowTestCheckout) {
    return 'The configured key is test-only. Live checkout is disabled.';
  }
  if (!config.webhookSecret) return 'The NoHoldPay webhook secret has not been configured. Checkout remains disabled until payment confirmations can be verified.';
  if (config.apiKey.startsWith('pk_live_') && !isPublicHttpsBaseUrl(config.publicBaseUrl)) {
    return 'Set PUBLIC_BASE_URL to your public HTTPS domain before enabling live checkout.';
  }
  try {
    const url = new URL(config.apiBase);
    if (url.protocol !== 'https:' && config.nodeEnv === 'production') return 'NOHOLDPAY_API_BASE must use HTTPS in production.';
  } catch {
    return 'NOHOLDPAY_API_BASE is not a valid URL.';
  }
  return '';
}

async function noHoldPayRequest(config, method, endpoint, payload, idempotencyKey = '') {
  const headers = {
    Authorization: `Bearer ${config.apiKey}`,
    Accept: 'application/json',
    'User-Agent': 'QTZ-Sanctuary/12.0 (NoHoldPay Merchant API)',
  };
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const options = { method, headers, signal: AbortSignal.timeout(30000) };
  if (payload !== undefined) {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(payload);
  }

  let response;
  try {
    response = await fetch(`${config.apiBase}${endpoint}`, options);
  } catch (error) {
    const wrapped = new Error('Could not reach NoHoldPay. The payment creation or verification result is uncertain.');
    wrapped.kind = 'transport';
    wrapped.cause = error;
    throw wrapped;
  }

  const raw = await response.text();
  let decoded = {};
  try { decoded = raw ? JSON.parse(raw) : {}; } catch { decoded = {}; }
  const data = decoded && typeof decoded === 'object' && decoded.data && typeof decoded.data === 'object'
    ? decoded.data
    : decoded;

  if (!response.ok) {
    const message = decoded?.error?.message || decoded?.message || `NoHoldPay returned HTTP ${response.status}.`;
    const error = new Error(String(message).slice(0, 300));
    error.kind = 'http';
    error.status = response.status;
    error.code = decoded?.error?.code || 'NOHOLDPAY_API_ERROR';
    throw error;
  }

  return { data, rawStatus: response.status };
}

function apiErrorResponse(error) {
  if (error.kind === 'transport') {
    return { status: 502, body: { error: 'NoHoldPay did not return a definite result. To avoid creating duplicate invoices, this checkout is locked for manual verification.', code: 'PAYMENT_CREATION_UNCERTAIN', retryable: false } };
  }
  const status = error.status === 429 ? 503 : (error.status >= 500 ? 503 : 502);
  return {
    status,
    body: {
      error: error.message || 'NoHoldPay could not create the payment.',
      code: error.code || 'NOHOLDPAY_API_ERROR',
      retryable: error.status < 500,
    },
  };
}

function pruneOldRecords(db) {
  const now = Date.now();
  for (const [id, event] of Object.entries(db.events)) {
    const timestamp = Date.parse(event.received_at || '');
    if (Number.isFinite(timestamp) && now - timestamp > 60 * 24 * 60 * 60 * 1000) delete db.events[id];
  }
  for (const [key, request] of Object.entries(db.checkoutRequests)) {
    const timestamp = Date.parse(request.created_at || '');
    if (Number.isFinite(timestamp) && now - timestamp > 60 * 24 * 60 * 60 * 1000) delete db.checkoutRequests[key];
  }
}

function safeScalar(value) {
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

function normalizeShippingAddress(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, error: 'Please enter your shipping address before continuing.' };
  }
  const clean = (input, max) => typeof input === 'string'
    ? input.trim().replace(/\s+/g, ' ').slice(0, max)
    : '';
  const address = {
    full_name: clean(value.full_name, 100),
    email: clean(value.email, 254).toLowerCase(),
    phone: clean(value.phone, 30),
    address_line1: clean(value.address_line1, 160),
    address_line2: clean(value.address_line2, 160),
    city: clean(value.city, 100),
    region: clean(value.region, 100),
    postal_code: clean(value.postal_code, 20),
    country: clean(value.country, 80),
  };
  const hasControl = Object.values(address).some((field) => /[\u0000-\u001F\u007F]/.test(field));
  if (hasControl
    || address.full_name.length < 2
    || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address.email)
    || !/^[+0-9().\s-]{7,30}$/.test(address.phone)
    || address.address_line1.length < 3
    || address.city.length < 2
    || address.region.length < 2
    || address.postal_code.length < 2
    || address.country.length < 2) {
    return { ok: false, error: 'Please complete all required shipping fields with valid contact details.' };
  }
  return { ok: true, value: address };
}


const PRODUCT_LABELS = Object.freeze({
  '75t': 'Captain 75T DMA Card',
  basic: 'Basic Firmware',
  advanced: 'Advanced Firmware',
  elite: 'Elite Firmware',
  flagship: 'Flagship Firmware',
  dc500: 'DICHEN DC500 Fuser',
  d60: 'DICHEN D60',
  '6th-gen': 'DICHEN 6th Gen Fuser (HDMI)',
  ferrum: 'Ferrum',
  makcu: 'MAKCU',
  hv: 'QTEZ Sanctuary HV Software',
  smm: 'QTEZ Sanctuary SMM Software',
});

function isValidDiscordWebhookUrl(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === 'https:'
      && ['discord.com', 'discordapp.com'].includes(url.hostname)
      && /^\/api\/webhooks\/\d+\/[A-Za-z0-9._-]+$/.test(url.pathname)
      && !url.username && !url.password && !url.search && !url.hash;
  } catch {
    return false;
  }
}

function discordSafe(value, maxLength = 1024) {
  return String(value ?? '')
    .replace(/@/g, '@\u200b')
    .replaceAll(String.fromCharCode(96), "'")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLength) || '—';
}

function discordOrderItems(order) {
  return (order.items || []).map((item) => {
    const name = PRODUCT_LABELS[item.id] || item.id;
    const details = [];
    if (item.fw) details.push('Firmware: ' + (PRODUCT_LABELS[item.fw] || item.fw));
    if (item.requires_shipping) details.push(item.express ? 'Express shipping' : 'Standard shipping');
    return name + ' × ' + item.qty + ' — ' + order.currency + ' ' + (item.line_total || item.unit_price)
      + (details.length ? ' (' + details.join(' · ') + ')' : '');
  }).join('\n').slice(0, 1024) || '—';
}

function discordShippingAddress(address) {
  if (!address) return 'No shipping address required.';
  return [
    address.full_name + ' · ' + address.email + ' · ' + address.phone,
    address.address_line1,
    address.address_line2,
    (address.postal_code + ' ' + address.city).trim(),
    address.region,
    address.country,
  ].filter(Boolean).map((value) => discordSafe(value, 180)).join('\n').slice(0, 1024);
}

async function sendDiscordOrderNotification(config, order, eventType) {
  if (!isValidDiscordWebhookUrl(config.discordWebhookUrl)) return false;
  const paid = eventType === 'payment_confirmed';
  const shippingMethods = (order.shipping_methods || []).map((item) =>
    (PRODUCT_LABELS[item.product_id] || item.product_id) + ': ' + (item.method === 'express' ? 'Express' : 'Standard')
  ).join('\n') || 'Standard / not applicable';
  const fields = [
    { name: 'Order ID', value: discordSafe(order.id, 100), inline: true },
    { name: 'Total', value: discordSafe(order.currency + ' ' + order.amount, 80), inline: true },
    { name: 'Items', value: discordOrderItems(order), inline: false },
  ];
  if (paid && order.shipping_address) {
    fields.push(
      { name: 'Buyer', value: discordSafe(order.shipping_address.full_name + '\n' + order.shipping_address.email + '\n' + order.shipping_address.phone, 300), inline: false },
      { name: 'Shipping address', value: discordShippingAddress(order.shipping_address), inline: false },
      { name: 'Shipping option', value: discordSafe(shippingMethods, 300), inline: false },
    );
  }
  try {
    const response = await fetch(config.discordWebhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'QTZ Sanctuary Orders',
        allowed_mentions: { parse: [] },
        embeds: [{
          title: paid ? 'Hardware payment confirmed' : 'Hardware checkout started',
          description: paid ? 'Payment verified — order ready for fulfilment.' : 'A customer has created a NoHoldPay invoice.',
          color: paid ? 0x2ecc71 : 0x00cfe6,
          fields,
          timestamp: new Date().toISOString(),
          footer: { text: 'QTZ Sanctuary · NoHoldPay' },
        }],
      }),
      signal: AbortSignal.timeout(7000),
    });
    if (!response.ok) {
      console.warn('[Discord orders] webhook returned HTTP ' + response.status + '.');
      return false;
    }
    return true;
  } catch (error) {
    console.warn('[Discord orders] notification delivery failed:', error?.message || error);
    return false;
  }
}

function webhookStatus(eventName, data) {
  const fromEvent = EVENT_STATUS[eventName];
  if (fromEvent) return fromEvent;
  const status = safeScalar(data?.status);
  const known = new Set([
    'pending', 'awaiting_payment', 'payment_detected', 'confirming', 'confirmed',
    'underpaid', 'refund_requested', 'refunded', 'expired', 'expired_underpaid',
    'expired_reorged', 'cancelled', 'failed',
  ]);
  return known.has(status) ? status : '';
}

async function verifyConfirmedPayment(config, order, paymentId) {
  let result;
  try {
    result = await noHoldPayRequest(config, 'GET', `/api/v1/payments/${encodeURIComponent(paymentId)}`);
  } catch (error) {
    if (error.kind === 'transport' || error.status === 429 || error.status >= 500) {
      return { ok: false, transient: true, reason: 'NoHoldPay payment re-check is temporarily unavailable.' };
    }
    return { ok: false, transient: false, reason: `NoHoldPay payment re-check failed (${error.code || error.status || 'API error'}).` };
  }

  const payment = result.data;
  const returnedId = safeScalar(payment?.id || payment?.payment_id);
  if (!payment || typeof payment !== 'object') return { ok: false, transient: false, reason: 'NoHoldPay returned an invalid payment record.' };
  if (returnedId !== paymentId) return { ok: false, transient: false, reason: 'Payment ID does not match the stored order.' };
  if (safeScalar(payment.order_id) !== order.id) return { ok: false, transient: false, reason: 'NoHoldPay order reference does not match this store order.' };

  const status = safeScalar(payment.status);
  if (status !== 'confirmed') {
    const stillMoving = new Set(['pending', 'awaiting_payment', 'payment_detected', 'confirming', 'underpaid']);
    if (stillMoving.has(status)) return { ok: false, transient: true, reason: `NoHoldPay currently reports ${status}; waiting for the confirmed state.` };
    return { ok: false, transient: false, reason: `NoHoldPay payment status is ${status || 'missing'}, not confirmed.` };
  }

  if (safeScalar(payment.fiat_currency).toUpperCase() !== order.currency) {
    return { ok: false, transient: false, reason: 'Payment currency does not match the order currency.' };
  }
  if (compareDecimalStrings(payment.fiat_amount, order.amount) !== 0) {
    return { ok: false, transient: false, reason: 'Payment amount does not exactly match the server-calculated order amount.' };
  }
  return { ok: true };
}

const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

export async function createApplication({ env = process.env, dataFile } = {}) {
  const config = getConfig(env);
  if (!config.orderDataEncryptionKey) {
    throw new Error('ORDER_DATA_ENCRYPTION_KEY is required. Generate a private 32-byte key and add it to the server environment before starting the store.');
  }
  await mkdir(config.dataDir, { recursive: true, mode: 0o700 });
  const store = await createFileStore(dataFile || path.join(config.dataDir, 'orders.json'), {
    encryptionKey: config.orderDataEncryptionKey,
  });
  const { db } = store;
  // Upgrade pre-HMAC idempotency fingerprints without invalidating pending carts.
  for (const [requestKey, request] of Object.entries(db.checkoutRequests)) {
    if (!request || request.fingerprint_version === 2) continue;
    const order = db.orders[request.order_id];
    if (!order || !Array.isArray(order.items) || !order.amount) {
      delete db.checkoutRequests[requestKey];
      continue;
    }
    request.fingerprint = cartFingerprint(
      { items: order.items, total: order.amount },
      order.shipping_address || null,
      config.orderFingerprintKey,
    );
    request.fingerprint_version = 2;
  }
  pruneOldRecords(db);
  await store.save();

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        objectSrc: ["'none'"],
        scriptSrc: ["'self'"],
        scriptSrcAttr: ["'none'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:', 'https://i.ytimg.com', 'https://*.ytimg.com'],
        fontSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        mediaSrc: ["'self'", 'blob:'],
        frameSrc: ['https://www.youtube.com', 'https://www.youtube-nocookie.com'],
        frameAncestors: ["'none'"],
        formAction: ["'self'"],
      },
    },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    frameguard: { action: 'deny' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  }));
  app.use((_req, res, next) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ ok: true, service: 'qtez-sanctuary', version: '12.0.0' });
  });

  app.get('/api/webhooks/noholdpay', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.status(200).type('text/plain').send('QTZ Sanctuary NoHoldPay webhook endpoint is alive.');
  });

  // This route must use the exact raw bytes. Do not move express.json() above it.
  app.post('/api/webhooks/noholdpay', express.raw({ type: ['application/json', 'application/*+json'], limit: '256kb' }), asyncRoute(async (req, res) => {
    const rawBody = req.body;
    const signature = req.get('X-Webhook-Signature') || '';
    const signatureResult = verifyWebhookSignature(rawBody, signature, config.webhookSecret);
    if (!signatureResult.valid) {
      console.warn(`[NoHoldPay webhook] rejected: ${signatureResult.reason}`);
      return res.status(config.webhookSecret ? 401 : 503).type('text/plain').send('Invalid or unavailable webhook signature.');
    }

    let event;
    try { event = JSON.parse(rawBody.toString('utf8')); } catch {
      return res.status(400).type('text/plain').send('Invalid JSON body.');
    }

    const eventId = safeScalar(event?.id);
    const eventName = safeScalar(event?.event);
    const data = event?.data && typeof event.data === 'object' && !Array.isArray(event.data) ? event.data : {};
    if (!eventId || !/^evt_[a-zA-Z0-9_-]{8,160}$/.test(eventId) || !eventName) {
      return res.status(400).type('text/plain').send('Missing or invalid event ID/name.');
    }
    const headerEvent = req.get('X-Webhook-Event');
    if (headerEvent && headerEvent !== eventName) return res.status(400).type('text/plain').send('Event header/body mismatch.');

    // NoHoldPay's webhook data is the payment object; its identifier is `id`.
    // Accept `payment_id` too for compatibility with older payload variants.
    const paymentObject = data.payment && typeof data.payment === 'object' ? data.payment : data;
    const orderId = safeScalar(paymentObject.order_id || data.order_id);
    const paymentId = safeScalar(paymentObject.payment_id || paymentObject.id || data.payment_id || data.id);
    if (!orderId || !paymentId) {
      db.events[eventId] = { event: eventName, outcome: 'ignored_missing_order_or_payment', received_at: new Date().toISOString() };
      await store.save();
      return res.status(200).json({ received: true, ignored: true });
    }

    return store.withLock(`order:${orderId}`, async () => {
      if (db.events[eventId]) return res.status(200).json({ received: true, deduplicated: true });
      const order = db.orders[orderId];
      if (!order) {
        console.warn(`[NoHoldPay webhook] unknown order ${orderId}; event ${eventId} acknowledged without changing an order.`);
        db.events[eventId] = { event: eventName, outcome: 'ignored_unknown_order', received_at: new Date().toISOString() };
        await store.save();
        return res.status(200).json({ received: true, ignored: true });
      }
      if (!order.payment_id || order.payment_id !== paymentId) {
        console.error(`[NoHoldPay webhook] payment ${paymentId} does not belong to order ${orderId}.`);
        db.events[eventId] = { event: eventName, outcome: 'ignored_payment_mismatch', order_id: orderId, received_at: new Date().toISOString() };
        order.last_webhook_warning = 'A signed webhook referenced a payment ID that was not created for this order.';
        await store.save();
        return res.status(200).json({ received: true, ignored: true });
      }

      const nextStatus = webhookStatus(eventName, data);
      if (!nextStatus) {
        db.events[eventId] = { event: eventName, outcome: 'ignored_unhandled_event', order_id: orderId, received_at: new Date().toISOString() };
        await store.save();
        return res.status(200).json({ received: true, ignored: true });
      }

      if (nextStatus === 'confirmed') {
        const verdict = await verifyConfirmedPayment(config, order, paymentId);
        if (!verdict.ok && verdict.transient) {
          console.warn(`[NoHoldPay webhook] temporary verification issue for ${orderId}: ${verdict.reason}`);
          return res.status(503).type('text/plain').send('Payment verification temporarily unavailable; retry requested.');
        }
        if (!verdict.ok) {
          order.status = 'manual_review';
          order.review_reason = verdict.reason;
          order.last_event = eventName;
          order.updated_at = new Date().toISOString();
          db.events[eventId] = { event: eventName, outcome: 'manual_review', order_id: orderId, received_at: new Date().toISOString() };
          await store.save();
          console.error(`[NoHoldPay webhook] order ${orderId} sent to manual review: ${verdict.reason}`);
          return res.status(200).json({ received: true, manual_review: true });
        }

        if (order.status !== 'refunded') {
          order.status = 'paid';
          order.paid_at = order.paid_at || new Date().toISOString();
          order.review_reason = '';
        }
      } else if (nextStatus === 'refunded') {
        order.status = 'refunded';
        order.refunded_at = new Date().toISOString();
      } else if (nextStatus === 'refund_requested') {
        order.refund_requested_at = new Date().toISOString();
        if (order.status !== 'paid' && order.status !== 'refunded') order.status = 'refund_requested';
      } else if (nextStatus === 'expired_reorged') {
        order.reorg_alert = true;
        order.review_reason = 'NoHoldPay reported a chain reorganisation after confirmation. Manual review is required.';
        order.status = order.status === 'paid' ? 'reorg_review' : 'expired_reorged';
      } else if (order.status === 'paid' || order.status === 'refunded' || order.status === 'reorg_review') {
        // Ignore stale/out-of-order non-success events after settlement.
      } else {
        order.status = nextStatus;
      }

      order.last_event = eventName;
      order.updated_at = new Date().toISOString();
      if (nextStatus === 'confirmed'
        && order.status === 'paid'
        && order.shipping_address
        && isValidDiscordWebhookUrl(config.discordWebhookUrl)
        && !order.discord_paid_notified_at) {
        const notified = await sendDiscordOrderNotification(config, order, 'payment_confirmed');
        if (!notified) {
          return res.status(503).type('text/plain').send('Order notification temporarily unavailable; retry requested.');
        }
        order.discord_paid_notified_at = new Date().toISOString();
      }
      db.events[eventId] = { event: eventName, outcome: 'processed', order_id: orderId, received_at: new Date().toISOString() };
      await store.save();
      return res.status(200).json({ received: true });
    });
  }));

  app.use(express.json({ limit: '32kb' }));
  app.use('/api/checkout', rateLimit({ windowMs: 60_000, limit: 12, standardHeaders: 'draft-7', legacyHeaders: false }));
  app.use('/api/orders', rateLimit({ windowMs: 15 * 60_000, limit: 120, standardHeaders: 'draft-7', legacyHeaders: false }));

  app.post('/api/checkout/create', asyncRoute(async (req, res) => {
    const configProblem = publicConfigProblem(config);
    if (configProblem) return res.status(503).json({ error: configProblem, code: 'PAYMENTS_NOT_READY' });

    let priced;
    try { priced = priceCart(req.body?.items); } catch (error) {
      return res.status(400).json({ error: error.message, code: 'INVALID_CART' });
    }

    const shippingResult = priced.requiresShipping
      ? normalizeShippingAddress(req.body?.shipping_address)
      : { ok: true, value: null };
    if (!shippingResult.ok) {
      return res.status(400).json({ error: shippingResult.error, code: 'SHIPPING_ADDRESS_REQUIRED' });
    }
    const shippingAddress = shippingResult.value;

    const idempotencyKey = String(req.get('Idempotency-Key') || '').trim();
    if (!/^[a-zA-Z0-9._:-]{16,128}$/.test(idempotencyKey)) {
      return res.status(400).json({ error: 'A valid checkout request ID is required. Refresh the cart and try again.', code: 'INVALID_IDEMPOTENCY_KEY' });
    }

    const fingerprint = cartFingerprint(priced, shippingAddress, config.orderFingerprintKey);
    return store.withLock(`checkout:${idempotencyKey}`, async () => {
      const previousRequest = db.checkoutRequests[idempotencyKey];
      if (previousRequest) {
        if (previousRequest.fingerprint !== fingerprint) {
          return res.status(409).json({ error: 'This checkout request ID is already linked to a different cart. Refresh the page and try again.', code: 'IDEMPOTENCY_CONFLICT' });
        }
        const previousOrder = db.orders[previousRequest.order_id];
        if (previousOrder?.checkout_url && previousOrder.creation_state === 'created') {
          if (previousOrder.status === 'paid' || previousOrder.status === 'refunded') {
            return res.status(409).json({ error: 'This order has already been paid. Please check your order confirmation.', code: 'ORDER_ALREADY_PAID' });
          }
          if (['manual_review', 'reorg_review'].includes(previousOrder.status)) {
            return res.status(409).json({ error: 'This order requires manual review. Contact support before starting another payment.', code: 'ORDER_REQUIRES_REVIEW' });
          }
          const expiresAt = Date.parse(previousOrder.expires_at || '');
          const lateGraceEnded = Number.isFinite(expiresAt) && Date.now() > expiresAt + 12 * 60 * 60 * 1000;
          const canStartFreshInvoice = ['cancelled', 'failed'].includes(previousOrder.status)
            || (['expired', 'expired_underpaid'].includes(previousOrder.status) && lateGraceEnded);
          if (canStartFreshInvoice) {
            delete db.checkoutRequests[idempotencyKey];
            await store.save();
          } else {
            return res.status(200).json({ order_id: previousOrder.id, checkout_url: previousOrder.checkout_url, expires_at: previousOrder.expires_at, reused: true });
          }
        }
        if (previousOrder?.creation_state === 'creating' || previousOrder?.creation_state === 'unknown') {
          return res.status(409).json({ error: 'A payment request for this cart may already exist. Do not retry and create a second invoice; contact support if no checkout opened.', code: 'PAYMENT_CREATION_UNCERTAIN' });
        }
      }

      const orderId = `QTZ-${randomUUID().toUpperCase()}`;
      const order = {
        id: orderId,
        status: 'pending',
        creation_state: 'creating',
        amount: priced.total,
        currency: config.currency,
        renewal_monthly: priced.renewalMonthly,
        items: priced.items,
        shipping_address: shippingAddress,
        shipping_methods: priced.items
          .filter((item) => item.requires_shipping)
          .map((item) => ({ product_id: item.id, method: item.express ? 'express' : 'standard' })),
        payment_id: null,
        checkout_url: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        expires_at: null,
      };
      db.orders[orderId] = order;
      db.checkoutRequests[idempotencyKey] = { order_id: orderId, fingerprint, fingerprint_version: 2, created_at: new Date().toISOString() };
      await store.save();

      const payload = {
        fiat_amount: priced.total,
        fiat_currency: config.currency,
        order_id: orderId,
        description: shippingAddress
          ? (orderId + ' | ' + priced.items.map((item) => (PRODUCT_LABELS[item.id] || item.id) + ' x' + item.qty + (item.express ? ' (express)' : '')).join(', ')).slice(0, 200)
          : ('QTZ Sanctuary order ' + orderId).slice(0, 200),
      };
      if (shippingAddress?.email) payload.customer_email = shippingAddress.email;
      if (isPublicHttpsBaseUrl(config.publicBaseUrl)) {
        payload.success_url = `${config.publicBaseUrl}/payment-result.html?status=returned&order=${encodeURIComponent(orderId)}`;
        payload.cancel_url = `${config.publicBaseUrl}/payment-result.html?status=cancelled&order=${encodeURIComponent(orderId)}`;
      }

      let payment;
      try {
        const response = await noHoldPayRequest(config, 'POST', '/api/v1/payments', payload, orderId);
        payment = response.data;
      } catch (error) {
        const apiError = apiErrorResponse(error);
        order.creation_state = error.kind === 'transport' || error.status >= 500 ? 'unknown' : 'failed';
        order.status = order.creation_state === 'unknown' ? 'creation_unknown' : 'creation_failed';
        order.review_reason = order.creation_state === 'unknown' ? 'The provider response was not definitive. Check the NoHoldPay dashboard before retrying.' : error.message;
        order.updated_at = new Date().toISOString();
        if (order.creation_state === 'failed') delete db.checkoutRequests[idempotencyKey];
        await store.save();
        return res.status(apiError.status).json(apiError.body);
      }

      const paymentId = safeScalar(payment?.id || payment?.payment_id);
      const checkoutUrl = safeScalar(payment?.checkout_url);
      if (!paymentId || !isAllowedCheckoutUrl(checkoutUrl)) {
        order.creation_state = 'unknown';
        order.status = 'creation_unknown';
        order.review_reason = 'NoHoldPay did not return a valid payment ID and hosted checkout URL.';
        order.updated_at = new Date().toISOString();
        await store.save();
        return res.status(502).json({ error: 'NoHoldPay returned an unexpected response. Check the NoHoldPay dashboard before retrying.', code: 'INVALID_PROVIDER_RESPONSE', retryable: false });
      }
      if (payment.fiat_amount !== undefined && compareDecimalStrings(payment.fiat_amount, priced.total) !== 0) {
        order.creation_state = 'unknown';
        order.status = 'creation_unknown';
        order.payment_id = paymentId;
        order.review_reason = 'The amount returned by NoHoldPay did not match the server-calculated order amount.';
        order.updated_at = new Date().toISOString();
        await store.save();
        return res.status(502).json({ error: 'NoHoldPay returned a different invoice amount. The order has been held for review.', code: 'PROVIDER_AMOUNT_MISMATCH', retryable: false });
      }
      if (payment.fiat_currency && safeScalar(payment.fiat_currency).toUpperCase() !== config.currency) {
        order.creation_state = 'unknown';
        order.status = 'creation_unknown';
        order.payment_id = paymentId;
        order.review_reason = 'The currency returned by NoHoldPay did not match the store currency.';
        order.updated_at = new Date().toISOString();
        await store.save();
        return res.status(502).json({ error: 'NoHoldPay returned an unexpected invoice currency. The order has been held for review.', code: 'PROVIDER_CURRENCY_MISMATCH', retryable: false });
      }

      order.payment_id = paymentId;
      order.checkout_url = checkoutUrl;
      order.status = safeScalar(payment.status) || 'pending';
      order.creation_state = 'created';
      order.expires_at = payment.expires_at || null;
      order.updated_at = new Date().toISOString();
      await store.save();
      if (order.shipping_address && isValidDiscordWebhookUrl(config.discordWebhookUrl)) {
        const notified = await sendDiscordOrderNotification(config, order, 'checkout_created');
        if (notified) {
          order.discord_checkout_notified_at = new Date().toISOString();
          await store.save();
        }
      }
      return res.status(201).json({ order_id: orderId, checkout_url: checkoutUrl, expires_at: order.expires_at });
    });
  }));

  app.get('/api/orders/:id', (req, res) => {
    res.set('Cache-Control', 'no-store');
    const order = db.orders[req.params.id];
    if (!order) return res.status(404).json({ error: 'Order not found.' });
    return res.json({
      order_id: order.id,
      status: order.status,
      amount: order.amount,
      currency: order.currency,
      renewal_monthly: order.renewal_monthly,
      created_at: order.created_at,
      expires_at: order.expires_at,
      review_required: ['manual_review', 'reorg_review'].includes(order.status),
    });
  });

  app.use('/api', (_req, res) => res.status(404).json({ error: 'API route not found.' }));

  const privatePaths = new Set([
    '/server.js', '/package.json', '/package-lock.json', '/.env', '/.env.example', '/.gitignore',
    '/PAYMENTS-SETUP.md', '/lib', '/test', '/data', '/node_modules', '/qtez-sanctuary-v12-deploy',
  ]);
  app.use((req, res, next) => {
    const firstSegment = `/${req.path.split('/').filter(Boolean)[0] || ''}`;
    if (privatePaths.has(req.path) || privatePaths.has(firstSegment) || req.path.startsWith('/data/')) return res.sendStatus(404);
    next();
  });
  app.use(express.static(__dirname, {
    dotfiles: 'deny',
    index: 'index.html',
    setHeaders(res, filePath) {
      if (/\.(?:png|jpe?g|webp|mp4|svg|woff2?)$/i.test(filePath)) res.setHeader('Cache-Control', 'public, max-age=2592000, immutable');
      else if (/\.html?$/i.test(filePath)) res.setHeader('Cache-Control', 'no-cache');
    },
  }));
  app.use((error, req, res, next) => {
    console.error(`[Server error] ${req.method} ${req.path}:`, error?.message || error);
    if (res.headersSent) return next(error);
    if (req.path.startsWith('/api/')) return res.status(500).json({ error: 'Internal server error. Please try again or contact support.' });
    return res.status(500).type('text/plain').send('Internal server error.');
  });
  app.use((_req, res) => res.sendFile(path.join(__dirname, 'index.html')));

  return { app, store, config };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { app, config } = await createApplication();
  const server = app.listen(config.port, () => {
    const address = server.address();
    console.log(`QTZ Sanctuary v12.0.0 listening on port ${typeof address === 'object' ? address.port : config.port}`);
    const issue = publicConfigProblem(config);
    if (issue) console.warn(`[Payments disabled] ${issue}`);
    else console.log('[Payments] NoHoldPay configuration is present; live checkout is enabled.');
    if (config.discordWebhookUrl && !isValidDiscordWebhookUrl(config.discordWebhookUrl)) console.warn('[Discord orders] DISCORD_ORDER_WEBHOOK_URL is invalid; notifications are disabled.');
  });
}
