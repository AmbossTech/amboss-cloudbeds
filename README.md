# amboss-cloudbeds

A thin connector between [Cloudbeds](https://www.cloudbeds.com) and [Amboss Payments](https://amboss.tech) hosted checkout. Hotel guests pay with **Cash App / Bitcoin / Stablecoins**, funds settle directly to the hotel's own wallet, and a paid checkout is posted to the Cloudbeds folio.

- **Self-custodial.** Amboss creates the checkout; payment settles directly to the wallet the hotel controls. The connector never asks for or stores a seed, private key, or macaroon.
- **No guest data.** Reservations are read live for their balance only. Guest names, emails, phone numbers, and card details are never stored or logged.
- **Credentials encrypted.** Per-hotel Cloudbeds and Amboss API keys and the webhook secret are stored with AES-256-GCM.
- **Reservation status untouched.** The connector only adds a payment (`postPayment`). It never calls `putReservation`.

## How a payment works

1. A guest, a Cloudbeds email, or the front desk opens `GET /cb/<property token>/<reservation id>`.
2. The connector reads the reservation from Cloudbeds and picks the amount:
   - the suggested deposit when `suggestedDeposit > 0` and nothing is paid yet (capped at the balance),
   - otherwise the open `balance`,
   - or `?amount=` for a smaller partial payment within the open balance.
3. It creates an Amboss receive (`create_receive`) with a hosted checkout and redirects the guest to `https://ambosspay.com/checkout/…`:
   - **USD** is sent as `fiat_amount`. Amboss prices it for a BTC wallet, or charges it 1:1 on a USD stablecoin wallet.
   - **Any other currency** (MXN for Flow Hotels) is priced as an exact sat amount from a live BTC spot rate (Coinbase, then CoinGecko, cached 60 s). This needs a BTC wallet.
   - The description carries the reservation and the property-currency total, e.g. `Reservation #12345 — MXN 2,450.00`.
   - Every visit mints a fresh checkout, so an expired one is fixed by opening the link again.
4. Amboss sends `payment.completed` to `POST /webhooks/amboss/<property token>`. The connector verifies the signature and posts **one** Cloudbeds payment per Amboss transaction, with method code `cash_app_bitcoin_stablecoins` and the Amboss transaction ID as the description.

If a link cannot be paid (unknown property or reservation, already paid, amount outside the balance, or a wallet that cannot take the currency), the guest sees the same page every time, "This payment link is not currently payable. Please contact the hotel." It never reveals whether the reservation exists, whether it is paid, or its balance.

## 10-minute hotel setup

1. **Cloudbeds API key.** It needs to read reservations and hotel details, and write payments and custom payment methods. Self-service keys expire after 30 days without use, so the connector makes one `getHotelDetails` read for any property idle for 7 days.
2. **Amboss wallet.** Use a wallet the hotel controls. A BTC wallet takes any property currency; a USD stablecoin wallet takes USD properties only. Copy the API key and wallet ID.
3. **Add the property** on the admin page: name, Cloudbeds property ID, currency, Cloudbeds API key, Amboss API key, and wallet ID. Optional: checkout `style_id`, `success_url`, `return_url`.
4. **Webhook.** In the Amboss dashboard, add the property's webhook URL (`https://<host>/webhooks/amboss/<token>`) for `payment.completed`. Then edit the property and paste the endpoint's signing secret (`whsec_…`). Webhooks are refused until it is saved.
5. **Payment method.** Click **Test connection**, then **Create method**. Cloudbeds gets a custom payment method named **Cash App / Bitcoin / Stablecoins**, code `cash_app_bitcoin_stablecoins`.
6. **Email template.** Paste `https://<host>/cb/<token>/[reservation_number]` into your Cloudbeds email templates.
7. **Booking Engine Plus (optional).** Paste `<script src="https://<host>/cb/<token>/booking-engine.js"></script>` into Settings → Booking Engine → Customize. It uses the Bank Transfer slot on the hosted Booking Engine, not Immersive Experience 2.0. The script is public on your booking page, and so is the property token in it.
8. **Front desk.** Open `https://<host>/cb/<token>`, enter a reservation ID, and share the link or QR.
9. **Test.** Pay a small reservation. The reconciliation log shows one posted payment with its Cloudbeds payment ID.
10. **Next hotel.** Repeat from step 3. No code change.

## Security

| Surface | Who can use it | Protection |
| --- | --- | --- |
| `GET /cb/:token/:reservationId` | Anyone with the link | 20 visits/min per visitor and property; 300/min per property. One non-revealing answer for every unpayable case. |
| `POST /webhooks/amboss/:token` | Amboss | HMAC-SHA256 over `timestamp.body`, 5-minute tolerance, 64 KB cap. The per-property quota (120/min) only counts **verified** deliveries. Failed signatures and unknown endpoints are counted separately per caller (20/min); past that, the caller's unsigned requests are refused before any database work and bad signatures get 429. A correctly signed request is never refused by that count, so forged traffic cannot lock Amboss out, even from a shared proxy address. Idempotent per Amboss transaction. |
| `/` and `/api/*` | Hotel admin | `CONNECTOR_ADMIN_TOKEN`, either as `Authorization: Bearer …` or as a 12-hour HttpOnly, `SameSite=Strict` session cookie from the unlock form. State-changing cookie requests must be same-origin and send `x-admin-request: 1`. Login is limited to 10 tries per 10 minutes per caller. |

Rate limits are in memory, per server instance. Expired windows are swept and the table is capped at 10,000 keys. Client IPs come from the rightmost `X-Forwarded-For` entry, which is what a single trusted reverse proxy appends. Set `TRUSTED_PROXY_HOPS` for more proxies, or `TRUSTED_IP_HEADER` for a platform header such as `cf-connecting-ip`. With no trustworthy address, per-caller limits are skipped rather than shared, and the per-property ceilings still apply.

## Amboss integration

- GraphQL `https://app.amboss.tech/graphql`, with headers `x-api-key` and `apollographql-client-name: amboss-cloudbeds`.
- `payment.wallet.find_one` reads the wallet asset (cached 10 min). The connector refuses to send a sat amount to a non-BTC wallet.
- `payment.transaction.create_receive` gets `wallet_id`, either `fiat_amount { amount, currency: "USD" }` or `amount` in sats, plus `description`, `metadata` (property token, reservation ID, Cloudbeds property ID, amount, currency, charge kind), `checkout`, and `expires_in_seconds`. That is 900 for BTC; asset invoices are capped at 600 by Amboss. No `idempotency_key` is sent, so each visit gets a fresh invoice.
- The webhook reads `id`, `event_type`, `data.id`, `data.direction`, and `data.metadata`. Only `payment.completed` with direction `receive` and this connector's metadata posts a payment. Other events (`payment.pending`, `payment.failed`, `payment.expired`, payments that did not start from a pay link) get `200 ignored`.
- Response codes follow Amboss retry rules: `2xx` once handled, `429`/`5xx` to ask for a retry (for example a failed Cloudbeds post), and other `4xx` for permanent rejections.

## Running it

Requires Node 20.3+ and, in production, Postgres.

```bash
npm install
cp .env.example .env.local   # set CREDENTIALS_ENCRYPTION_KEY and CONNECTOR_ADMIN_TOKEN
npm run dev                  # http://localhost:3000, embedded PGlite in .pglite/
```

| Script | What it does |
| --- | --- |
| `npm run dev` | Development server. Migrations run on first database use. |
| `npm run build` | `next build`, then `npm run migrate` against `DATABASE_URL` (skipped when unset). |
| `npm start` | Production server. |
| `npm run migrate` | Applies `migrations/*.sql` once each, under an advisory lock. |
| `npm test` | Unit and route tests against in-memory PGlite, with all network calls mocked. |
| `npm run typecheck` / `npm run lint` | TypeScript and ESLint. |
| `npm run check` | All of the above plus a production build. |

The connector is a plain Next.js app and runs anywhere Node and Postgres do: Docker, a VM, Fly, Render, Railway, Vercel, or any other Node host. Provision Postgres on that host and set `DATABASE_URL`.

For production, set `DATABASE_URL`, `CREDENTIALS_ENCRYPTION_KEY`, and `CONNECTOR_ADMIN_TOKEN`, plus `TRUSTED_PROXY_HOPS` or `TRUSTED_IP_HEADER` to match your proxy. For hosts that can go months without traffic, schedule a daily keep-alive:

```bash
curl -X POST -H "Authorization: Bearer $CONNECTOR_ADMIN_TOKEN" https://<host>/api/keepalive
```

## Layout

```
app/cb/[propertyToken]/[reservationId]/route.ts   pay link
app/cb/[propertyToken]/page.tsx                   front-desk page with QR
app/cb/[propertyToken]/booking-engine.js/route.ts Booking Engine Plus script
app/webhooks/amboss/[propertyToken]/route.ts      Amboss webhook
app/api/…                                         admin API (properties, test, payment method, retry, keep-alive, session)
app/page.tsx, app/ui/                             admin page
src/lib/                                          Cloudbeds, Amboss, money, reconciliation, crypto, rate limits
migrations/                                       Postgres schema
```
