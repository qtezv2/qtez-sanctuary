# QTZ Sanctuary — NoHoldPay production integration (V12)

The site uses a server-side Node.js checkout. The browser never receives the NoHoldPay API key or webhook signing secret. Customers are redirected to NoHoldPay's hosted checkout for coin selection, QR/address, locked crypto amount and expiry timer.

## Implemented in this build

- `POST /api/checkout/create`: validates the cart against the server-owned catalogue and creates a NoHoldPay payment.
- Server-calculated prices: the browser cannot change the charged amount by editing local storage or request JSON. The SMM $599 setup fee is charged once per order; the $159 first-month subscription is multiplied by license quantity.
- Checkout idempotency: repeated clicks/retries with the same cart request reuse the same invoice; the same order ID is also sent as NoHoldPay's provider-side `Idempotency-Key`.
- Hosted checkout URL validation: only HTTPS URLs on `checkout.noholdpay.com` are accepted.
- `GET /api/orders/:id`: returns the public order status used by the payment-return page.
- `POST /api/webhooks/noholdpay`: reads the raw request bytes and verifies `X-Webhook-Signature` using HMAC-SHA256, the timestamp tolerance and constant-time comparison. It reads the payment identifier from the documented `data.id` payment object (and tolerates `payment_id` variants).
- Event deduplication: event IDs are persisted so provider retries do not process an event twice.
- Independent payment verification: before an order becomes `paid`, the server calls `GET /api/v1/payments/{id}` and checks payment ID, order ID, fiat amount, fiat currency and the provider's `confirmed` state.
- Stale non-success events cannot silently demote a paid order. Reorg notifications are flagged for manual review.
- Atomic JSON persistence for a single Node.js application instance.
- `/api/health` and a GET health check for the webhook route.

## What is intentionally not in the ZIP

The production API key, webhook secret, order-data encryption key and live domain are private deployment settings. They must be entered in Arhosting's Node.js environment. Never paste secrets into HTML, JavaScript, GitHub, Discord or support chats.

## After purchasing the domain and activating HTTPS

### 1. Deploy this project through Arhosting Node.js Hosting

- Connect the private Git repository to the Node.js Hosting service and deploy the project root (not a static-only website directory).
- Use Node.js 22 or newer (prefer the current LTS release).
- Install/build command: `npm install` (this build intentionally does not require `npm ci` or a pre-generated lockfile).
- Start command: `npm start`.
- Application port: use the platform-provided `PORT`; the current panel configuration is set to `3000`.
- Start command: `npm start`.
- Keep one running application instance while using the included JSON order store.
- Configure a persistent writable directory for `DATA_DIR`. The order database stores shipping addresses encrypted with AES-256-GCM; the data directory and order file are also created with restrictive filesystem permissions where the host permits. Back up `data/orders.json` regularly, and protect those backups.

### 2. Generate the order-data encryption key and configure the server

Generate a random 32-byte key once on a trusted computer with Node.js:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Copy the output into Arhosting as `ORDER_DATA_ENCRYPTION_KEY`. Keep a separate, secure offline copy. This key is not recoverable from the database: if it is lost, encrypted shipping addresses cannot be decrypted. Do not rotate or replace it unless you perform a planned decrypt-and-re-encrypt migration. The application refuses to start without a valid key, rather than silently storing customer addresses in plaintext.

Set the remaining variables in the hosting panel's Node.js application environment. Do not create a public `.env` file in the web root.

```env
NODE_ENV=production
TRUST_PROXY=1
DATA_DIR=./data
ORDER_DATA_ENCRYPTION_KEY=YOUR_PRIVATE_32_BYTE_BASE64_KEY
PUBLIC_BASE_URL=https://qtezsanctuary.es
STORE_CURRENCY=USD
NOHOLDPAY_API_BASE=https://api.noholdpay.com
NOHOLDPAY_API_KEY=pk_live_YOUR_FULL_LIVE_KEY
NOHOLDPAY_WEBHOOK_SECRET=YOUR_WEBHOOK_SECRET
ALLOW_TEST_CHECKOUT=false
```

Arhosting normally supplies the application port through its environment. Do not hardcode a different port; the server reads the platform-provided `PORT` automatically.

### 3. Register the webhook in NoHoldPay

After the domain resolves publicly and HTTPS works:

1. Open NoHoldPay → **API Keys**.
2. Expand the **live** API key used by QTZ Sanctuary.
3. Open its **Webhook** settings.
4. Set the endpoint URL to `https://qtezsanctuary.es/api/webhooks/noholdpay`.
5. Subscribe to the payment events, including `payment.confirmed`, `payment.overpaid`, `payment.detected`, `payment.confirming`, `payment.underpaid`, `payment.expired`, `payment.expired_underpaid`, `payment.expired_reorged`, `payment.cancelled`, `payment.failed`, `payment.refund_requested` and `payment.refunded`.
6. Save the endpoint and copy the webhook signing secret shown by NoHoldPay.
7. Put that secret into Arhosting as `NOHOLDPAY_WEBHOOK_SECRET`, then restart/redeploy the Node.js application.

Each API key has its own webhook endpoint and signing secret. The secret shown after saving must belong to the same live key as `NOHOLDPAY_API_KEY`.

NoHoldPay requires a public domain name for the endpoint. Live webhooks must use HTTPS on the standard port 443. `localhost`, a bare IP address, an unregistered domain, or a custom port such as `:3000` will not work as a live webhook destination.

### 4. Check the deployment before enabling checkout

Open these URLs in a browser:

- `https://qtezsanctuary.es/api/health` — should return JSON with `"ok": true`.
- `https://qtezsanctuary.es/api/webhooks/noholdpay` — should show that the webhook endpoint is alive.

Then use NoHoldPay's **Send test** action for the live endpoint if the dashboard permits it. Confirm that the delivery log reports HTTP 200. A synthetic test event must not mark a customer order as paid.

### 5. Confirm live wallet and prepaid-credit readiness

The live API key must be attached to the intended active mainnet wallets and enabled coins. NoHoldPay's live Prepaid Credit balance must also be funded: its processing fee and any platform-paid network costs are taken from that prepaid balance, not deducted from the customer's on-chain payment. If the live balance is zero, NoHoldPay will reject live payment creation until it is topped up.

## Important operational notes

- The customer pays through NoHoldPay's hosted checkout; this site does not build or custody crypto QR payment addresses itself.
- The order is marked `paid` only after a valid signed webhook and a successful server-to-server payment re-check. A success redirect alone never marks an order paid.
- `payment.detected` and `payment.confirming` are not final. Do not fulfil an order until its status is `paid`.
- `manual_review` and `reorg_review` require a human check. The site deliberately does not auto-fulfil those orders.
- The included JSON store is for a low-volume, single-instance deployment. Do not run multiple Node.js instances against the same JSON file. For multiple instances or higher order volume, migrate the store to a managed SQL database before scaling.
- Shipping names, email addresses, phone numbers and postal addresses are encrypted at rest with AES-256-GCM using `ORDER_DATA_ENCRYPTION_KEY`. Encryption uses a fresh random nonce per record write and an authentication tag. The key is never stored in the database or repository.
- Checkout idempotency fingerprints use HMAC-SHA256 with a separately derived key, so the stored fingerprint cannot be used as an offline guess-check for a buyer's address. Existing fingerprints are upgraded at startup.
- Existing plaintext shipping addresses are transparently migrated to encrypted records on the first successful save after the encryption key is configured. Keep the same key across restarts and backups.
- The public order-status endpoint never returns shipping details. API responses are marked `Cache-Control: no-store`.
- Helmet security headers and a Content Security Policy are enabled. Scripts are restricted to the same origin; the policy allows the site's YouTube preview frames and thumbnails.
- Checkout-started Discord notifications contain order ID, products and total only. Buyer contact and shipping details are sent to the private fulfilment channel only after payment confirmation.
- The API key and webhook secret are never sent to browser JavaScript.

## Local development

```bash
npm install
cp .env.example .env
# For a deliberate test-mode integration only, set a pk_test_ key,
# a test webhook secret, and ALLOW_TEST_CHECKOUT=true.
npm run dev
```

The production configuration intentionally keeps `ALLOW_TEST_CHECKOUT=false`.


## Physical-product shipping details

The checkout requests a delivery address only when the cart contains physical hardware (Captain 75T DMA Card, Fusers, Ferrum or MAKCU). Firmware and software-only orders do not request a shipping address.

The server validates the address and stores it in `data/orders.json` encrypted at rest. The buyer's email is also passed to NoHoldPay using its optional `customer_email` field; the full postal address remains in the merchant's encrypted server order store. The selected standard/express method is stored per physical line item.

Existing delivery windows and express surcharges are unchanged. MAKCU has been restored from the temporary checkout-test price to $35.00, with standard delivery included and its existing express option (+$20.00, 1–3 days).

 
## Hardware order notifications

Create a webhook in a **private Discord channel** used only by the people who fulfil orders, then add its URL to the Node.js environment in Arhosting:

```env
DISCORD_ORDER_WEBHOOK_URL=https://discord.com/api/webhooks/...
```

For hardware orders only, the server sends two notifications:
- **Checkout started:** order ID, items and total only. No customer contact details or postal address are sent before payment.
- **Payment confirmed:** buyer contact details, shipping address and selected shipping method, but only after NoHoldPay's signed webhook and independent payment re-check both succeed.

The invite link to the Discord server is not a webhook URL. Do not put the webhook URL in frontend code or commit it to GitHub. Because the payment-confirmed notification includes a customer's postal address and contact details, keep the destination channel private and restrict access to fulfilment staff.

NoHoldPay's documented payment-creation fields include `order_id`, `description` (up to 200 characters) and `customer_email`, but do not document a structured shipping-address or metadata field. The hardware invoice description therefore contains the product summary; the full address is retained in the private server order store and delivered to the private Discord orders channel. The NoHoldPay order ID is the link between both records.

The site does not track anonymous page views. Notifications are generated only when a hardware checkout is created and when the payment is confirmed.
