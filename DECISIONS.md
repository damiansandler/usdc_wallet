# DECISIONS (build Send USDC)

> Las decisiones del build de Add funds están en `docs/specs/add-funds-decisions.md`.

- ⚠️ Ruling: `TRANSFER_MIN_USDC` y `TRANSFER_MAX_USDC_PER_DAY` NO se agregaron a `.env.example` — la configuración de permisos del proyecto bloquea leer o escribir archivos `.env*` — se documentan en la tabla de configuración del README — costo si está mal: hay que copiarlas a mano a `.env.example` (los defaults 1 y 500 funcionan sin definirlas).
- Ruling: una variable de límite sin definir o vacía usa el default (como las del faucet); un valor inválido (no numérico, 0, más de 2 decimales, o máximo < mínimo) es un error de configuración y no un default silencioso — un límite mal escrito que se ignora en silencio es peor que un error visible — costo si está mal: el envío responde 500 hasta corregir la variable.
- Ruling: la migración `006_transfers.sql` se corrigió en el mismo archivo (índice único sobre `tx_hash`) — solo estaba aplicada en `offramp_test`, que se reseteó; no llegó a desarrollo ni a Railway — costo si está mal: ninguno mientras la rama no se haya publicado.
