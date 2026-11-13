-- Envíos de USDC entre usuarios de la app (Send → USDC, SPEC.md).
-- El usuario firma una autorización EIP-3009 y la tesorería la envía pagando el gas:
-- los USDC van directo de la wallet de quien envía a la de quien recibe.

CREATE TABLE transfers (
  id                UUID        PRIMARY KEY,
  sender_id         TEXT        NOT NULL,
  sender_email      TEXT,
  sender_wallet     TEXT        NOT NULL,
  recipient_id      TEXT        NOT NULL,
  recipient_email   TEXT        NOT NULL,
  -- Wallet de Privy del destinatario, buscada en el servidor (nunca la manda el cliente).
  recipient_wallet  TEXT        NOT NULL,
  -- Unidades on-chain de USDC (6 decimales).
  amount            BIGINT      NOT NULL CHECK (amount > 0),
  -- created: autorización armada, esperando firma. pending: hash guardado y transmitido.
  status            TEXT        NOT NULL CHECK (status IN ('created', 'pending', 'confirmed', 'failed')),
  -- Clave que manda el cliente por intento de envío: un doble toque devuelve el mismo envío.
  idempotency_key   TEXT        NOT NULL,
  authorization_data JSONB      NOT NULL,
  -- Vencimiento de la autorización: un envío `created` vencido ya no cuenta para el límite.
  expires_at        TIMESTAMPTZ NOT NULL,
  tx_hash           TEXT,
  submitted_at      TIMESTAMPTZ,
  failure_reason    TEXT,
  created_at        TIMESTAMPTZ NOT NULL,
  updated_at        TIMESTAMPTZ NOT NULL,
  UNIQUE (sender_id, idempotency_key)
);
CREATE INDEX transfers_sender_time ON transfers (sender_id, created_at DESC);
CREATE INDEX transfers_recipient_time ON transfers (recipient_id, created_at DESC);
CREATE INDEX transfers_pending ON transfers (created_at) WHERE status = 'pending';
-- Defensa extra contra el doble envío: una transacción on-chain pertenece a un solo envío.
CREATE UNIQUE INDEX transfers_tx_hash ON transfers (tx_hash) WHERE tx_hash IS NOT NULL;
