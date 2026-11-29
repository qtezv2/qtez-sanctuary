import { createHmac, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';

// This catalogue is deliberately server-owned. Never accept prices from the browser.
export const CATALOG = Object.freeze({
  '75t': { priceCents: 9000, shipping: true, expressCents: 4000, requiresShipping: true },
  basic: { priceCents: 20000 },
  advanced: { priceCents: 25000 },
  elite: { priceCents: 35000 },
  flagship: { priceCents: 80000 },
  dc500: { priceCents: 38000, shipping: true, expressCents: 4000, requiresShipping: true },
  d60: { priceCents: 33000, shipping: true, expressCents: 4000, requiresShipping: true },
  '6th-gen': { priceCents: 10000, shipping: true, expressCents: 4000, requiresShipping: true },
  ferrum: { priceCents: 20000, shipping: true, expressCents: 4000, requiresShipping: true },
  makcu: { priceCents: 3500, shipping: true, expressCents: 2000, requiresShipping: true },
  hv: { priceCents: 25000, renewalCents: 18000 },
  smm: { priceCents: 75800, renewalCents: 15900, setupCents: 59900 },
});

export const FIRMWARE_IDS = new Set(['basic', 'advanced', 'elite']);

export function formatCents(cents) {
  if (!Number.isSafeInteger(cents) || cents < 0) throw new Error('Invalid amount.');
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}

export function compareDecimalStrings(left, right) {
  const parse = (value) => {
    const s = String(value ?? '').trim();
    if (!/^\d+(?:\.\d{1,8})?$/.test(s)) return null;
    const [whole, fraction = ''] = s.split('.');
    return BigInt(whole) * 100000000n + BigInt((fraction + '00000000').slice(0, 8));
  };
  const a = parse(left);
  const b = parse(right);
  if (a === null || b === null) return null;
  return a < b ? -1 : a > b ? 1 : 0;
}

export function priceCart(items) {
  if (!Array.isArray(items) || items.length < 1 || items.length > 30) {
    throw new Error('Your cart is empty or contains too many different items.');
  }

  let totalCents = 0;
  let renewalCents = 0;
  let setupFeeCents = 0;
  const cleanItems = [];

  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('Invalid cart item.');
    const id = String(item.id ?? '');
    const product = CATALOG[id];
    const qty = Number(item.qty);
    if (!product || !Number.isInteger(qty) || qty < 1 || qty > 10) {
      throw new Error('Invalid product or quantity. Maximum quantity is 10 per product.');
    }

    const express = item.express === true;
    if (express && !product.shipping) throw new Error('Express shipping is unavailable for this product.');

    const fw = item.fw == null || item.fw === '' ? '' : String(item.fw);
    if (fw && (id !== '75t' || !FIRMWARE_IDS.has(fw))) {
      throw new Error('Invalid firmware selection.');
    }

    const firmware = fw ? CATALOG[fw] : null;
    const setupCents = product.setupCents ?? 0;
    const recurringFirstMonthCents = product.priceCents - setupCents;
    if (recurringFirstMonthCents < 0) throw new Error('Invalid product setup pricing.');
    const unitCents = recurringFirstMonthCents + (express ? (product.expressCents ?? 4000) : 0) + (firmware?.priceCents ?? 0);
    const lineCents = unitCents * qty;
    if (!Number.isSafeInteger(lineCents)) throw new Error('Cart total is too large.');

    totalCents += lineCents;
    // A setup fee is charged once per order, regardless of license quantity.
    if (setupCents > 0 && setupFeeCents === 0) setupFeeCents = setupCents;
    renewalCents += (product.renewalCents ?? 0) * qty;
    cleanItems.push({
      id,
      qty,
      express,
      fw,
      requires_shipping: Boolean(product.requiresShipping),
      unit_price: formatCents(unitCents),
      line_total: formatCents(lineCents),
      setup_fee: formatCents(setupCents),
    });
  }

  totalCents += setupFeeCents;
  if (!Number.isSafeInteger(totalCents) || totalCents <= 0) throw new Error('Invalid cart total.');
  return {
    items: cleanItems,
    requiresShipping: cleanItems.some((item) => item.requires_shipping),
    setupFeeCents,
    totalCents,
    total: formatCents(totalCents),
    renewalMonthly: formatCents(renewalCents),
  };
}

export function cartFingerprint(pricedCart, shippingAddress = null, fingerprintKey) {
  if (!Buffer.isBuffer(fingerprintKey) || fingerprintKey.length !== 32) {
    throw new Error('A derived checkout fingerprint key is required.');
  }
  const canonical = JSON.stringify({ items: pricedCart.items, total: pricedCart.total, shipping_address: shippingAddress });
  return createHmac('sha256', fingerprintKey).update(canonical).digest('hex');
}

export function verifyWebhookSignature(rawBody, signatureHeader, secret, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!secret) return { valid: false, reason: 'webhook_secret_missing' };
  if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) return { valid: false, reason: 'empty_body' };
  if (typeof signatureHeader !== 'string' || !signatureHeader.trim()) return { valid: false, reason: 'signature_missing' };

  let timestamp = null;
  const signatures = [];
  let lastKey = '';
  for (const rawPart of signatureHeader.split(',')) {
    const part = rawPart.trim();
    if (!part) continue;
    const separator = part.indexOf('=');
    if (separator >= 0) {
      const key = part.slice(0, separator).trim();
      const value = part.slice(separator + 1).trim();
      if (key === 't') {
        timestamp = value;
        lastKey = 't';
      } else if (key === 'v1') {
        signatures.push(value);
        lastKey = 'v1';
      } else {
        lastKey = key;
      }
    } else if (lastKey === 'v1') {
      // Tolerate the comma-separated multi-secret rotation form documented by NoHoldPay.
      signatures.push(part);
    }
  }

  if (!timestamp || !/^\d+$/.test(timestamp) || signatures.length === 0) {
    return { valid: false, reason: 'signature_malformed' };
  }
  if (Math.abs(nowSeconds - Number(timestamp)) > 300) {
    return { valid: false, reason: 'timestamp_out_of_range' };
  }

  const expected = createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest();
  for (const candidate of signatures) {
    if (!/^[a-f0-9]{64}$/i.test(candidate)) continue;
    const received = Buffer.from(candidate, 'hex');
    if (received.length === expected.length && timingSafeEqual(expected, received)) {
      return { valid: true, reason: 'ok' };
    }
  }
  return { valid: false, reason: 'signature_mismatch' };
}

export function isPublicHttpsBaseUrl(value) {
  try {
    const url = new URL(String(value));
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || (url.port && url.port !== '443')) return false;
    if (!host || isIP(host) || host === 'localhost' || !host.includes('.')) return false;
    if (url.username || url.password || url.search || url.hash) return false;
    if (url.pathname !== '/' && url.pathname !== '') return false;
    const blockedSuffixes = ['.local', '.localhost', '.test', '.example', '.invalid', '.internal', '.arpa', '.onion', '.alt'];
    if (blockedSuffixes.some((suffix) => host.endsWith(suffix))) return false;
    if (['example.com', 'example.net', 'example.org'].includes(host)) return false;
    return true;
  } catch {
    return false;
  }
}

export function isAllowedCheckoutUrl(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === 'https:' && url.hostname === 'checkout.noholdpay.com' && !url.username && !url.password;
  } catch {
    return false;
  }
}

export const EVENT_STATUS = Object.freeze({
  'payment.awaiting': 'awaiting_payment',
  'payment.detected': 'payment_detected',
  'payment.confirming': 'confirming',
  'payment.confirmed': 'confirmed',
  'payment.overpaid': 'confirmed',
  'payment.underpaid': 'underpaid',
  'payment.refund_requested': 'refund_requested',
  'payment.refunded': 'refunded',
  'payment.cancelled': 'cancelled',
  'payment.expired': 'expired',
  'payment.expired_underpaid': 'expired_underpaid',
  'payment.expired_reorged': 'expired_reorged',
  'payment.failed': 'failed',
});
