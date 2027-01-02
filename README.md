# AutoForge AI checkout — Render setup

This package contains your complete website in `public/` plus a Node 24 server. Pricing buttons now lead to `/checkout/`, which creates a new Dodo hosted checkout session for each attempt. Prices are USD: $15 minimum, $29 suggested, $49 preset, or a custom amount up to $10,000 with two decimals. This upper bound is an implementation limit; change both client and server validation together if needed.

## Current status

Code and local integration tests are complete. Nothing has been deployed. No Dodo product or webhook endpoint has been created. Your connected Dodo account returned no active products, and your website review is pending. Real payment, license email and download delivery have NOT been tested. Dodo credentials are not included.

## 1. Configure Dodo in TEST mode

In the Dodo dashboard, explicitly select test mode. Create an AutoForge AI one-time product in USD with Pay What You Want enabled, minimum 1500 cents ($15), suggested 2900 cents ($29). Server cart `amount` values are cents, not dollars. Keep the product as a one-time purchase, with the product's tax treatment set deliberately in Dodo.

Attach a License Key entitlement and a Digital Product Delivery entitlement with the actual app downloads or delivery instructions. Dodo must be configured to issue/email the license and deliver the files; the website does not manufacture license keys or send fulfillment emails. Test this before promising delivery. Do not expire the perpetual software license after a year solely because updates/support last a year. Decide device activation limits and configure them in the entitlement. The desktop app's license activation/validation is a separate integration and is not included in this website ZIP.

Save the test product ID and test API key in Render server environment variables. Never commit keys or put them in `public/`.

## 2. Run on Render

This checkout needs a Render **Web Service**, not just a Static Site. If your existing site is a Static Site, create a Web Service for this package, validate it on its Render URL, then move the custom domain to the working service. Keep the current site running while testing.

Build command: `npm ci --ignore-scripts`
Start command: `npm start`
Node version: 24.18.0 (or compatible Node 24)
Health check: `/pricing/`

Set these variables in Render's Environment screen:

- `APP_URL`: exact public origin without a trailing path, initially your Render HTTPS URL; change to `https://theautoforgeai.com` after domain cutover. It must match the browser origin. Pick one canonical www/non-www domain and redirect the other.
- `DODO_PAYMENTS_ENVIRONMENT`: `test_mode`
- `DODO_PAYMENTS_API_KEY`: your test key
- `DODO_PAYMENTS_WEBHOOK_KEY`: the webhook signing secret from step 3
- `DODO_PRODUCT_ID`: the test one-time product ID
- `DATA_DIR`: `/var/data`

Use one instance with a persistent disk mounted at `/var/data`. SQLite stores webhook IDs and checkout/session associations on disk. **Render's Starter service and persistent disk are paid resources.** The included `render.yaml` is an optional template using those resources; review their cost before using it. It has not been deployed. If you need free or multi-instance hosting, replace SQLite with a shared durable database before deployment. Do not deploy this on an ephemeral filesystem: order associations would be lost on restart.

For local use, copy `.env.example` to `.env`, fill in TEST credentials, run `npm ci`, `npm test`, then `npm start` and visit `http://localhost:3000/pricing/`. Only `public/` is served; `.env`, server code and the database are outside the public directory.

## 3. Register and test the webhook

In Dodo's TEST dashboard add:
`https://YOUR-RENDER-HOST/api/webhooks/dodo`

Subscribe to `payment.succeeded`. Copy its signing secret into `DODO_PAYMENTS_WEBHOOK_KEY`, then redeploy. On cutover update the test endpoint to your custom-domain URL if needed. The handler verifies the exact raw body with the Dodo SDK, deduplicates `webhook-id`, and records confirmation in the same SQLite transaction. It only associates payments with server-created checkout session IDs. Dodo manages configured license/download entitlements separately.

Test all preset prices and custom $35.12, rejected amounts below $15, a failed checkout, a successful checkout, duplicate webhook deliveries, delayed confirmation, and receipt/license/download email delivery. Complete an actual Dodo test payment and replay its webhook from the dashboard. The automated tests mock Dodo checkout API calls and use real SDK signature verification; they do not prove dashboard configuration or real delivery.

The return page uses the browser's HttpOnly order cookie and a server-side checkout-session read or verified webhook. Browser query parameters such as `status=succeeded`, `payment_id`, and `license_key` never prove payment, expose a trusted license, or grant access. If the cookie is unavailable, the page asks the buyer to check email/contact support. A successful payment does not prove that email has already been delivered.

## 4. Go live after approval

After Dodo approves the business/site, confirm the live product, license entitlement, delivery settings, refund policy, and live webhook endpoint. Obtain live credentials and the live product ID (test IDs do not carry over). Set `APP_URL=https://theautoforgeai.com`, `DODO_PAYMENTS_ENVIRONMENT=live_mode`, and live server credentials together. Register the live webhook with its own signing secret. Any live account changes should be reviewed explicitly before applying them. This package defaults to test mode; no live account changes have been made.

## Files changed

- `public/pricing/index.html`: sends the selected price to `/checkout/`; removes the old unsigned after-payment success/license display and blank-product checkout script.
- `public/checkout/index.html`, `public/assets/checkout.css`, `public/assets/checkout.js`: responsive order summary, price selection, secure redirect, retryable errors and server-confirmed return flow.
- `server.mjs`: same-origin checkout endpoint, allowlisted server product, amount validation, rate limiting, private status endpoint and verified durable webhook handling.
- `checkout.test.mjs`, package manifest/lock, `.env.example`, `.gitignore`, `render.yaml`: testing and deployment setup.

Other supplied pages and assets are preserved. The package retains your existing third-party scripts and content. Read its terms/refund policy and confirm they match the Dodo dashboard before going live.
