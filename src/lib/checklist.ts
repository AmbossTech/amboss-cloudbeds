export const ONBOARDING_STEPS = [
  "In Cloudbeds, create an API key that can read reservations and hotel details, and write payments and custom payment methods. Self-service keys expire after 30 days without use, so this app makes one light read for any property idle for 7 days.",
  "In Amboss, pick a wallet the hotel controls: funds settle directly to it. A BTC wallet takes any property currency; a USD stablecoin wallet takes USD properties only. Copy the API key and wallet ID. This app never asks for a seed or wallet key.",
  "Add the property here: name, Cloudbeds property ID, currency (MXN for Flow Hotels), Cloudbeds API key, Amboss API key, and wallet ID.",
  "In the Amboss dashboard, add the property's webhook URL for payment.completed, then edit the property and paste the endpoint's signing secret (whsec_…). Webhooks are refused until it is saved.",
  "Click Test connection, then Create method. Cloudbeds gets a custom payment method named “Cash App / Bitcoin / Stablecoins” with the code cash_app_bitcoin_stablecoins.",
  "Paste the pay-link template into your Cloudbeds email templates. Each visit reads the live balance and opens a fresh checkout, so an expired checkout is fixed by opening the link again.",
  "Optional: paste the Booking Engine Plus script into Settings → Booking Engine → Customize. It uses the Bank Transfer slot on the hosted Booking Engine (not Immersive Experience 2.0).",
  "Front desk: open the desk page, enter a reservation ID, and share the link or QR.",
  "Pay a small test reservation. The reconciliation log shows one posted payment with its Cloudbeds payment ID; the reservation status is not changed.",
] as const;
