-- Compras de USDC con tarjeta vía Coinflow (Add funds, SPEC.md).
-- Coinflow liquida en la tesorería y la app reenvía al usuario.

CREATE TABLE purchases (
  id                  UUID        PRIMARY KEY,
  user_id             TEXT        NOT NULL,
  email               TEXT,
  -- Wallet de Privy del usuario (destino del reenvío). La decide el servidor.
  wallet_address      TEXT        NOT NULL,
  -- Lo que recibe el usuario, en unidades on-chain de USDC (6 decimales).
  amount              BIGINT      NOT NULL CHECK (amount > 0),
  -- Lo que se cobra en la tarjeta y el detalle de fees, en centavos de USD.
  total_cents         INTEGER     NOT NULL CHECK (total_cents > 0),
  fees                JSONB       NOT NULL,
  status              TEXT        NOT NULL CHECK (status IN (
                        'created', 'processing', 'in_review', 'paid', 'forwarding', 'deposited',
                        'failed', 'delayed', 'refunded', 'charged_back')),
  coinflow_payment_id TEXT        UNIQUE,
  -- Hash de la liquidación de Coinflow hacia la tesorería.
  settle_tx_hash      TEXT,
  -- Reenvío tesorería → usuario. Solo puede haber uno en curso o confirmado por compra.
  forward_status      TEXT        NOT NULL DEFAULT 'none' CHECK (forward_status IN ('none', 'pending', 'confirmed', 'failed')),
  forward_tx_hash     TEXT,
  forward_started_at  TIMESTAMPTZ,
  forward_attempts    INTEGER     NOT NULL DEFAULT 0,
  failure_category    TEXT,
  failure_message     TEXT,
  notice              TEXT,
  paid_at             TIMESTAMPTZ,
  deposited_at        TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL,
  updated_at          TIMESTAMPTZ NOT NULL
);
CREATE INDEX purchases_user_time ON purchases (user_id, created_at DESC);
CREATE INDEX purchases_open ON purchases (created_at) WHERE status NOT IN ('deposited', 'failed', 'refunded', 'charged_back');

-- Webhooks de Coinflow recibidos: auditoría y deduplicación por (pago, evento).
CREATE TABLE coinflow_webhook_events (
  id          BIGSERIAL   PRIMARY KEY,
  dedupe_key  TEXT        NOT NULL UNIQUE,
  event_type  TEXT        NOT NULL,
  payment_id  TEXT,
  purchase_id UUID,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
