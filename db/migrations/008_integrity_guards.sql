-- Guardas de integridad (specs/005-database-audit, fase 1).
-- Solo agrega índices, columnas calculadas y reglas: no borra ni reescribe datos. La base pasa a ser la última
-- línea de defensa contra un doble envío o un dato corrupto, igual en todas las tablas que mueven dinero.
-- Rollback (no es una migración): specs/005-database-audit/rollback-008.sql.

-- 1.1 Un hash on-chain pertenece a una sola operación (el resto de las tablas ya lo garantizaba).
CREATE UNIQUE INDEX drips_tx_hash ON drips (tx_hash) WHERE tx_hash IS NOT NULL;
CREATE UNIQUE INDEX purchases_forward_tx_hash ON purchases (forward_tx_hash) WHERE forward_tx_hash IS NOT NULL;

-- Retiros a Colombia: el detalle vive en `data` (JSONB). Estas columnas las calcula la base desde el JSON,
-- así que la app no cambia y no pueden quedar desincronizadas.
ALTER TABLE withdrawals
  ADD COLUMN deposit_tx_hash TEXT GENERATED ALWAYS AS (data->>'depositTxHash') STORED,
  ADD COLUMN provider_payout_id TEXT GENERATED ALWAYS AS (data->>'providerPayoutId') STORED,
  -- Monto en unidades USDC (6 decimales), con numeric: nunca punto flotante. NOT NULL: sin monto, no hay retiro.
  ADD COLUMN amount_usdc_units BIGINT GENERATED ALWAYS AS (((data->>'amountUsdc')::numeric * 1000000)::bigint) STORED NOT NULL;

CREATE UNIQUE INDEX withdrawals_deposit_tx_hash ON withdrawals (deposit_tx_hash) WHERE deposit_tx_hash IS NOT NULL;
CREATE UNIQUE INDEX withdrawals_provider_payout_id ON withdrawals (provider_payout_id) WHERE provider_payout_id IS NOT NULL;

-- 1.2 Estado y monto. Un CHECK que da NULL se acepta en Postgres, y `data->>'x'` es NULL tanto si falta la
-- clave como si vale null: por eso cada término va envuelto en coalesce(..., false) y solo puede ser true o false.
ALTER TABLE withdrawals
  ADD CONSTRAINT withdrawals_status_known CHECK (
    status IN ('quoted', 'payout_created', 'awaiting_deposit', 'deposit_confirmed', 'executed_pending', 'completed', 'failed')),
  ADD CONSTRAINT withdrawals_status_matches_data CHECK (
    coalesce(jsonb_typeof(data->'status') = 'string', false) AND coalesce(status = data->>'status', false)),
  -- Texto con hasta 6 decimales: así la conversión nunca redondea y no pasan formatos que Postgres aceptaría
  -- como número (1e3, -1, ' 5'). La app siempre lo escribe como texto.
  ADD CONSTRAINT withdrawals_amount_format CHECK (
    coalesce(jsonb_typeof(data->'amountUsdc') = 'string', false)
    AND coalesce(data->>'amountUsdc' ~ '^[0-9]+(\.[0-9]{1,6})?$', false)),
  ADD CONSTRAINT withdrawals_amount_positive CHECK (amount_usdc_units > 0);

-- 1.3 Reglas de ciclo de vida que el código ya cumple (status es NOT NULL en todas: no pueden dar NULL).
-- Envío entre usuarios: el hash se guarda junto con el paso a pending (transfers/flow.ts).
ALTER TABLE transfers
  ADD CONSTRAINT transfers_hash_when_sent CHECK (status NOT IN ('pending', 'confirmed') OR tx_hash IS NOT NULL);
-- Pago con tarjeta: collecting/collected siempre tienen hash. not_collected puede no tenerlo (aprobado que
-- venció sin transmitirse, cards/payments.ts).
ALTER TABLE card_payments
  ADD CONSTRAINT card_payments_hash_when_collecting CHECK (status NOT IN ('collecting', 'collected') OR tx_hash IS NOT NULL);
ALTER TABLE purchases
  ADD CONSTRAINT purchases_deposited_at_when_deposited CHECK (status <> 'deposited' OR deposited_at IS NOT NULL);
ALTER TABLE mx_withdrawals
  ADD CONSTRAINT mx_withdrawals_hash_when_sending CHECK (status <> 'sending' OR deposit_tx_hash IS NOT NULL),
  -- NULL = todavía sin cotizar (permitido a propósito); un monto de Transak nunca es negativo.
  ADD CONSTRAINT mx_withdrawals_quote_fee_not_negative CHECK (quote_fee_cents IS NULL OR quote_fee_cents >= 0),
  ADD CONSTRAINT mx_withdrawals_quote_receive_not_negative CHECK (quote_receive_cents IS NULL OR quote_receive_cents >= 0),
  ADD CONSTRAINT mx_withdrawals_final_fee_not_negative CHECK (final_fee_cents IS NULL OR final_fee_cents >= 0),
  ADD CONSTRAINT mx_withdrawals_final_receive_not_negative CHECK (final_receive_cents IS NULL OR final_receive_cents >= 0);
