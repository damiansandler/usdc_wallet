-- Rollback of migration 008_integrity_guards.sql (spec 005, phase 1).
-- NOT a migration: it lives outside db/migrations so it never runs by itself. Run it by hand, only if the PM
-- decides to undo phase 1, and revert the code (the 008 file) in the same deploy.
-- It only drops what 008 added; no row is deleted or changed. After it the schema is back to 007.

BEGIN;

ALTER TABLE mx_withdrawals
  DROP CONSTRAINT IF EXISTS mx_withdrawals_hash_when_sending,
  DROP CONSTRAINT IF EXISTS mx_withdrawals_quote_fee_not_negative,
  DROP CONSTRAINT IF EXISTS mx_withdrawals_quote_receive_not_negative,
  DROP CONSTRAINT IF EXISTS mx_withdrawals_final_fee_not_negative,
  DROP CONSTRAINT IF EXISTS mx_withdrawals_final_receive_not_negative;
ALTER TABLE purchases DROP CONSTRAINT IF EXISTS purchases_deposited_at_when_deposited;
ALTER TABLE card_payments DROP CONSTRAINT IF EXISTS card_payments_hash_when_collecting;
ALTER TABLE transfers DROP CONSTRAINT IF EXISTS transfers_hash_when_sent;

ALTER TABLE withdrawals
  DROP CONSTRAINT IF EXISTS withdrawals_status_known,
  DROP CONSTRAINT IF EXISTS withdrawals_status_matches_data,
  DROP CONSTRAINT IF EXISTS withdrawals_amount_format,
  DROP CONSTRAINT IF EXISTS withdrawals_amount_positive;
DROP INDEX IF EXISTS withdrawals_deposit_tx_hash;
DROP INDEX IF EXISTS withdrawals_provider_payout_id;
ALTER TABLE withdrawals
  DROP COLUMN IF EXISTS deposit_tx_hash,
  DROP COLUMN IF EXISTS provider_payout_id,
  DROP COLUMN IF EXISTS amount_usdc_units;

DROP INDEX IF EXISTS purchases_forward_tx_hash;
DROP INDEX IF EXISTS drips_tx_hash;

DELETE FROM schema_migrations WHERE name = '008_integrity_guards.sql';

COMMIT;
