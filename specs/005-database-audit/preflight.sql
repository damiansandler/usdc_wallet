-- Pre-flight check for spec 005, phases 1 and 2. READ ONLY: changes nothing.
-- Run it against the Railway database BEFORE migration 008 (and again before 009).
-- Works in psql or in Railway's query tab: it returns ONE table, one row per check.
-- Expected: every row with kind = 'must_be_zero' has count = 0. Rows with kind = 'info' are context.
-- If any must_be_zero row is not 0: stop, do not migrate, and record the rows in decisions.md.

BEGIN TRANSACTION READ ONLY;

SELECT kind, check_name, count, detail FROM (
  -- Environment
  SELECT 'info' AS kind, 'postgres_version' AS check_name, NULL::bigint AS count,
         current_setting('server_version') AS detail
  UNION ALL
  SELECT 'info', 'current_user_can_create_role', NULL,
         (SELECT CASE WHEN rolsuper OR rolcreaterole THEN 'yes' ELSE 'no' END FROM pg_roles WHERE rolname = current_user)
  UNION ALL
  SELECT 'info', 'last_migration', NULL, (SELECT max(name) FROM schema_migrations)
  UNION ALL
  SELECT 'info', 'migrations_applied', (SELECT count(*) FROM schema_migrations), NULL

  -- Row counts (context for the migration duration and the backup check)
  UNION ALL SELECT 'info', 'rows_drips', (SELECT count(*) FROM drips), NULL
  UNION ALL SELECT 'info', 'rows_purchases', (SELECT count(*) FROM purchases), NULL
  UNION ALL SELECT 'info', 'rows_withdrawals', (SELECT count(*) FROM withdrawals), NULL
  UNION ALL SELECT 'info', 'rows_mx_withdrawals', (SELECT count(*) FROM mx_withdrawals), NULL
  UNION ALL SELECT 'info', 'rows_transfers', (SELECT count(*) FROM transfers), NULL
  UNION ALL SELECT 'info', 'rows_card_accounts', (SELECT count(*) FROM card_accounts), NULL
  UNION ALL SELECT 'info', 'rows_card_payments', (SELECT count(*) FROM card_payments), NULL
  UNION ALL SELECT 'info', 'rows_coinflow_webhook_events', (SELECT count(*) FROM coinflow_webhook_events), NULL

  -- Duplicate hashes / provider ids (would block the new unique indexes)
  UNION ALL
  SELECT 'must_be_zero', 'dup_drips_tx_hash', count(*), string_agg(tx_hash, ', ')
  FROM (SELECT tx_hash FROM drips WHERE tx_hash IS NOT NULL GROUP BY tx_hash HAVING count(*) > 1) d
  UNION ALL
  SELECT 'must_be_zero', 'dup_purchases_forward_tx_hash', count(*), string_agg(forward_tx_hash, ', ')
  FROM (SELECT forward_tx_hash FROM purchases WHERE forward_tx_hash IS NOT NULL GROUP BY forward_tx_hash HAVING count(*) > 1) d
  UNION ALL
  SELECT 'must_be_zero', 'dup_withdrawals_deposit_tx_hash', count(*), string_agg(h, ', ')
  FROM (SELECT data->>'depositTxHash' AS h FROM withdrawals WHERE data->>'depositTxHash' IS NOT NULL GROUP BY 1 HAVING count(*) > 1) d
  UNION ALL
  SELECT 'must_be_zero', 'dup_withdrawals_provider_payout_id', count(*), string_agg(p, ', ')
  FROM (SELECT data->>'providerPayoutId' AS p FROM withdrawals WHERE data->>'providerPayoutId' IS NOT NULL GROUP BY 1 HAVING count(*) > 1) d

  -- withdrawals: status values and consistency between the column and the JSON
  UNION ALL
  SELECT 'must_be_zero', 'withdrawals_unknown_status', count(*), string_agg(id::text || '=' || status, ', ')
  FROM withdrawals
  WHERE status NOT IN ('quoted', 'payout_created', 'awaiting_deposit', 'deposit_confirmed', 'executed_pending', 'completed', 'failed')
  UNION ALL
  SELECT 'must_be_zero', 'withdrawals_status_column_vs_json', count(*), string_agg(id::text, ', ')
  FROM withdrawals WHERE status IS DISTINCT FROM data->>'status'

  -- withdrawals: amounts the generated column / format CHECK would reject
  UNION ALL
  SELECT 'must_be_zero', 'withdrawals_amount_bad_format', count(*), string_agg(id::text || '=' || coalesce(data->>'amountUsdc', 'NULL'), ', ')
  FROM withdrawals
  WHERE NOT coalesce(jsonb_typeof(data->'amountUsdc') = 'string', false)
     OR coalesce(data->>'amountUsdc', '') !~ '^[0-9]+(\.[0-9]{1,6})?$'
  UNION ALL
  SELECT 'must_be_zero', 'withdrawals_status_json_missing_or_not_string', count(*), string_agg(id::text, ', ')
  FROM withdrawals WHERE NOT coalesce(jsonb_typeof(data->'status') = 'string', false)
  UNION ALL
  SELECT 'must_be_zero', 'withdrawals_amount_zero_or_overflow', count(*), string_agg(id::text, ', ')
  FROM withdrawals
  -- CASE: the cast only runs on text that already matches the format (AND does not guarantee order).
  WHERE CASE WHEN data->>'amountUsdc' ~ '^[0-9]+(\.[0-9]{1,6})?$'
             THEN (data->>'amountUsdc')::numeric <= 0 OR (data->>'amountUsdc')::numeric * 1000000 > 9223372036854775807
             ELSE false END

  -- Lifecycle invariants (spec 005, phase 1)
  UNION ALL
  SELECT 'must_be_zero', 'transfers_pending_or_confirmed_without_hash', count(*), string_agg(id::text, ', ')
  FROM transfers WHERE status IN ('pending', 'confirmed') AND tx_hash IS NULL
  UNION ALL
  SELECT 'must_be_zero', 'card_payments_collecting_without_hash', count(*), string_agg(id::text, ', ')
  FROM card_payments WHERE status IN ('collecting', 'collected') AND tx_hash IS NULL
  UNION ALL
  SELECT 'must_be_zero', 'purchases_deposited_without_deposited_at', count(*), string_agg(id::text, ', ')
  FROM purchases WHERE status = 'deposited' AND deposited_at IS NULL
  UNION ALL
  SELECT 'must_be_zero', 'mx_sending_without_deposit_hash', count(*), string_agg(id::text, ', ')
  FROM mx_withdrawals WHERE status = 'sending' AND deposit_tx_hash IS NULL
  UNION ALL
  SELECT 'must_be_zero', 'mx_negative_amounts', count(*), string_agg(id::text, ', ')
  FROM mx_withdrawals
  WHERE quote_fee_cents < 0 OR quote_receive_cents < 0 OR final_fee_cents < 0 OR final_receive_cents < 0

  -- Context for phase 2 (idempotency): withdrawals stuck before the payout was created
  UNION ALL
  SELECT 'info', 'withdrawals_stuck_in_quoted', count(*), string_agg(id::text, ', ')
  FROM withdrawals WHERE status = 'quoted'
  UNION ALL
  SELECT 'info', 'withdrawals_without_mural_idempotency_key', count(*), NULL
  FROM withdrawals WHERE NOT (data ? 'idempotencyKey')
) checks
ORDER BY kind DESC, check_name;

ROLLBACK;
