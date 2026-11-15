-- Withdraw → México (specs/003-cash-out-mexico-transak): el usuario vende sus USDC con Transak y
-- cobra pesos en su propia tarjeta. Sin datos personales ni de tarjeta (solo los últimos 4 dígitos si
-- Transak los informa): los datos del usuario van directo a Transak y no se guardan.

CREATE TABLE mx_withdrawals (
  id                    UUID        PRIMARY KEY,
  user_id               TEXT        NOT NULL,
  -- Wallet de Privy del usuario (de donde salen los USDC), decidida por el servidor.
  user_wallet           TEXT        NOT NULL,
  -- Unidades on-chain de USDC (6 decimales).
  amount                BIGINT      NOT NULL CHECK (amount > 0),
  status                TEXT        NOT NULL CHECK (status IN ('created', 'awaiting_signature', 'sending', 'processing', 'on_hold', 'completed', 'refunded', 'failed', 'cancelled')),
  idempotency_key       TEXT        NOT NULL,
  -- Con el puente de testnet (ADR 0011) los USDC van a la tesorería y la tesorería manda TRNSK a Transak.
  bridge                BOOLEAN     NOT NULL,
  transak_order_id      TEXT,
  -- Dirección de depósito de la orden, leída de Transak en el servidor.
  deposit_address       TEXT,
  authorization_data    JSONB,
  auth_expires_at       TIMESTAMPTZ,
  deposit_tx_hash       TEXT,
  deposit_submitted_at  TIMESTAMPTZ,
  bridge_tx_hash        TEXT,
  bridge_sent_at        TIMESTAMPTZ,
  -- Cotización al confirmar la orden y montos finales de Transak (centavos de peso; tasa decimal).
  quote_rate            TEXT,
  quote_fee_cents       BIGINT,
  quote_receive_cents   BIGINT,
  final_rate            TEXT,
  final_fee_cents       BIGINT,
  final_receive_cents   BIGINT,
  card_last4            TEXT CHECK (card_last4 IS NULL OR card_last4 ~ '^[0-9]{4}$'),
  provider_status       TEXT,
  notice                TEXT,
  failure_reason        TEXT,
  cancel_reason         TEXT CHECK (cancel_reason IS NULL OR cancel_reason IN ('closed', 'not_signed', 'expired')),
  created_at            TIMESTAMPTZ NOT NULL,
  updated_at            TIMESTAMPTZ NOT NULL,
  completed_at          TIMESTAMPTZ,
  UNIQUE (user_id, idempotency_key)
);
CREATE INDEX mx_withdrawals_user_time ON mx_withdrawals (user_id, created_at DESC);
-- Un retiro en curso por usuario, garantizado por la base (spec: uno a la vez).
CREATE UNIQUE INDEX mx_withdrawals_one_active ON mx_withdrawals (user_id)
  WHERE status IN ('created', 'awaiting_signature', 'sending', 'processing', 'on_hold');
-- Una orden de Transak y una transacción on-chain pertenecen a un solo retiro.
CREATE UNIQUE INDEX mx_withdrawals_order ON mx_withdrawals (transak_order_id) WHERE transak_order_id IS NOT NULL;
CREATE UNIQUE INDEX mx_withdrawals_deposit_tx ON mx_withdrawals (deposit_tx_hash) WHERE deposit_tx_hash IS NOT NULL;
CREATE UNIQUE INDEX mx_withdrawals_bridge_tx ON mx_withdrawals (bridge_tx_hash) WHERE bridge_tx_hash IS NOT NULL;
