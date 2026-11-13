-- Última vez que se buscó en Coinflow el pago de una compra sin vincular (para espaciar consultas).
ALTER TABLE purchases ADD COLUMN coinflow_checked_at TIMESTAMPTZ;
