-- Una liquidación on-chain de Coinflow solo puede pertenecer a una compra.
CREATE UNIQUE INDEX purchases_settle_tx_hash ON purchases (settle_tx_hash) WHERE settle_tx_hash IS NOT NULL;
