CREATE TABLE app_keystore (
  id text PRIMARY KEY,
  value text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE properties (
  token text PRIMARY KEY,
  name text NOT NULL,
  cloudbeds_property_id text NOT NULL,
  currency char(3) NOT NULL,
  payment_method_name text NOT NULL,
  payment_method_type text NOT NULL,
  cloudbeds_api_key_ciphertext text NOT NULL,
  cloudbeds_api_key_iv text NOT NULL,
  amboss_api_key_ciphertext text NOT NULL,
  amboss_api_key_iv text NOT NULL,
  amboss_wallet_id text NOT NULL,
  amboss_webhook_secret_ciphertext text NOT NULL,
  amboss_webhook_secret_iv text NOT NULL,
  style_id text,
  success_url text,
  return_url text,
  last_activity_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX properties_last_activity_idx ON properties (last_activity_at);

-- One Amboss transaction posts at most once. event_id is unique so a replay of the
-- same delivery and a second event for the same transaction both collide.
CREATE TABLE amboss_tx_claims (
  amboss_tx_id text PRIMARY KEY,
  event_id text NOT NULL UNIQUE,
  property_token text NOT NULL,
  reservation_id text NOT NULL,
  property_id text NOT NULL,
  amount text NOT NULL,
  currency text NOT NULL,
  charge_kind text NOT NULL,
  cloudbeds_payment_id text,
  status text NOT NULL,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE reconciliation_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  property_token text NOT NULL,
  reservation_id text NOT NULL,
  amboss_tx_id text,
  event_id text,
  cloudbeds_payment_id text,
  amount text NOT NULL,
  currency text NOT NULL,
  status text NOT NULL,
  error text
);

CREATE INDEX reconciliation_log_created_at_idx ON reconciliation_log (created_at DESC);
