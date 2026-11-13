-- Esquema inicial (migración desde SQLite; se empieza de cero).

-- Envíos del faucet interno (tesorería → usuario).
CREATE TABLE drips (
  id          BIGSERIAL PRIMARY KEY,
  user_id     TEXT        NOT NULL,
  email       TEXT,
  address     TEXT        NOT NULL,
  -- Unidades on-chain de USDC (6 decimales).
  amount      BIGINT      NOT NULL CHECK (amount > 0),
  tx_hash     TEXT,
  status      TEXT        NOT NULL CHECK (status IN ('pending', 'confirmed', 'failed')),
  error       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX drips_user_time ON drips (user_id, created_at DESC);
CREATE INDEX drips_pending ON drips (created_at) WHERE status = 'pending';

-- Configuración editable desde /admin (ej. pausa del faucet).
CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Retiros a COP. El detalle vive en `data` (JSONB); las columnas sirven para filtrar y ordenar.
CREATE TABLE withdrawals (
  id          UUID        PRIMARY KEY,
  user_id     TEXT        NOT NULL,
  status      TEXT        NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL,
  data        JSONB       NOT NULL
);
CREATE INDEX withdrawals_user_time ON withdrawals (user_id, created_at DESC);
CREATE INDEX withdrawals_time ON withdrawals (created_at DESC);

-- Estado del simulador de Mural (clave-valor).
CREATE TABLE sim_mural_kv (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
