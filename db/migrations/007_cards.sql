-- Tarjeta virtual de Immersve (specs/004-virtual-card-immersve, ADR 0012 y 0013).

-- Una fila por usuario: su cuenta en Immersve, la sesión (cifrada) y su única tarjeta.
CREATE TABLE card_accounts (
  user_id             TEXT        PRIMARY KEY,
  wallet              TEXT        NOT NULL,
  provider_account_id TEXT        NOT NULL,
  funding_source_id   TEXT,
  -- Tokens de sesión de Immersve, cifrados con CARD_TOKEN_ENCRYPTION_KEY (nunca en claro).
  access_token_sealed  TEXT       NOT NULL,
  access_expires_at    TIMESTAMPTZ NOT NULL,
  refresh_token_sealed TEXT       NOT NULL,
  card_id             TEXT,
  card_last4          TEXT,
  card_expiry         TEXT,       -- "MM/YY"
  holder_name         TEXT,
  nickname            TEXT,
  frozen              BOOLEAN     NOT NULL DEFAULT false,
  pin_set_at          TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL,
  updated_at          TIMESTAMPTZ NOT NULL
);
CREATE UNIQUE INDEX card_accounts_card ON card_accounts (card_id) WHERE card_id IS NOT NULL;

-- Pagos de prueba con la tarjeta (solo sandbox) y sus devoluciones.
-- El usuario firma una autorización EIP-3009 hacia la tesorería; se transmite solo si Immersve aprueba.
CREATE TABLE card_payments (
  id                 UUID        PRIMARY KEY,
  user_id            TEXT        NOT NULL,
  wallet             TEXT        NOT NULL,
  merchant           TEXT        NOT NULL,
  amount             BIGINT      NOT NULL CHECK (amount > 0),  -- unidades USDC (6 decimales)
  -- created: autorización armada, esperando firma. signed: firma verificada, se le pide a Immersve.
  -- approved: Immersve aprobó, falta cobrar el USDC. collecting: hash guardado y transmitido.
  -- collected / not_collected: decidido contra la red. declined: Immersve (o la tarjeta congelada) lo rechazó.
  -- expired: venció sin firma, o Immersve no contestó y la autorización venció sin transmitirse.
  status             TEXT        NOT NULL CHECK (status IN ('created', 'signed', 'declined', 'approved', 'collecting', 'collected', 'not_collected', 'expired')),
  idempotency_key    TEXT        NOT NULL,
  authorization_data JSONB       NOT NULL,
  expires_at         TIMESTAMPTZ NOT NULL,
  signature          TEXT,
  decline_reason     TEXT,
  provider_reference TEXT,
  tx_hash            TEXT,
  -- Devolución: refund_requested = se le pidió a Immersve; refunding = Immersve devolvió y falta
  -- (o está en camino) el USDC de la tesorería; refunded = el USDC volvió a la wallet.
  refund_status      TEXT        CHECK (refund_status IN ('refund_requested', 'refunding', 'refunded')),
  refund_tx_hash     TEXT,
  refunded_at        TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL,
  updated_at         TIMESTAMPTZ NOT NULL,
  UNIQUE (user_id, idempotency_key)
);
CREATE INDEX card_payments_user_time ON card_payments (user_id, created_at DESC);
-- Un solo pago de prueba en curso por usuario.
CREATE UNIQUE INDEX card_payments_one_in_progress ON card_payments (user_id) WHERE status IN ('created', 'signed', 'approved');
CREATE UNIQUE INDEX card_payments_tx_hash ON card_payments (tx_hash) WHERE tx_hash IS NOT NULL;
CREATE UNIQUE INDEX card_payments_refund_tx_hash ON card_payments (refund_tx_hash) WHERE refund_tx_hash IS NOT NULL;
