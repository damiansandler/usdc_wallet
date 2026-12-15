-- Colombia cash-outs: the client's idempotency key, as the other money tables already have.
-- If the response to "Confirm" is lost and the user presses it again, the same key finds the same
-- cash-out instead of creating a second one. It lives in `data` like the rest of the cash-out;
-- rows from before this migration don't have it and are left as they are.
CREATE UNIQUE INDEX withdrawals_user_client_key ON withdrawals (user_id, (data->>'clientKey')) WHERE data->>'clientKey' IS NOT NULL;
