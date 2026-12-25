ALTER TABLE payments
  ADD COLUMN provider TEXT NOT NULL DEFAULT 'mock'
    CHECK (provider IN ('mock', 'chapa')),
  ADD COLUMN currency TEXT NOT NULL DEFAULT 'ETB'
    CHECK (currency = 'ETB'),
  ADD COLUMN merchant_reference TEXT,
  ADD COLUMN idempotency_key TEXT,
  ADD COLUMN provider_payment_reference TEXT,
  ADD COLUMN checkout_url TEXT;

ALTER TABLE payments
  DROP CONSTRAINT IF EXISTS payments_status_check;

ALTER TABLE payments
  ADD CONSTRAINT payments_status_check
  CHECK (status IN (
    'PENDING', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'INCOMPLETE', 'BLOCKED',
    'REFUNDED', 'REFUND_REQUIRED'
  ));

CREATE UNIQUE INDEX payments_merchant_reference_uidx
  ON payments(merchant_reference)
  WHERE merchant_reference IS NOT NULL;

CREATE UNIQUE INDEX payments_idempotency_key_uidx
  ON payments(idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE UNIQUE INDEX payments_provider_payment_reference_uidx
  ON payments(provider_payment_reference)
  WHERE provider_payment_reference IS NOT NULL;

CREATE TABLE payment_webhook_events (
  body_sha256 CHAR(64) PRIMARY KEY,
  event_type TEXT NOT NULL,
  merchant_reference TEXT NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
