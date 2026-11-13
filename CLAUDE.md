@AGENTS.md

# Proyecto

Wallet USDC en Polygon Amoy (testnet) con Privy, faucet interno y vista admin de tesorería. Funcionalidad, definiciones y arquitectura: @README.md

## Comandos
- `npm run dev` · `npm run build` · `npm run lint` · `npm test` · `npm run db:migrate` · `npx tsc --noEmit`
- Postgres local (Homebrew `postgresql@17`): `offramp_dev` para la app, `offramp_test` para tests.
- Antes de dar algo por terminado: `npx tsc --noEmit && npx eslint src tests && npm test` sin errores.

## Reglas que no se rompen
- **La cuenta admin es la tesorería**: `TREASURY_PRIVATE_KEY` es la clave de la wallet de Privy del admin. No generar ni usar otra wallet de tesorería.
- **Ningún secreto con prefijo `NEXT_PUBLIC_`** (`PRIVY_APP_SECRET`, `TREASURY_PRIVATE_KEY`). Nunca leer ni imprimir sus valores en la consola o el chat.
- Todo lo que use secretos va en `src/server/` (con `import 'server-only'`) o en `src/app/api/`.
- Toda ruta de la API valida la sesión con `requireUser` o `requireAdmin` (`src/server/auth.ts`). El rol admin se decide en el servidor, no en la UI.
- El destino de un envío es siempre la wallet que devuelve Privy para el usuario, nunca una dirección enviada por el cliente.
- El faucet no se muestra a admins y la API lo rechaza (`403`).
- Los límites del faucet se chequean y reservan dentro de `reserveDrip` (una transacción con advisory lock por usuario). No separar el chequeo del insert.
- Un envío nunca se marca `failed` por timeout: el hash se calcula y guarda antes de transmitir (`sendUsdc` → `onSigned`), y `reconcilePending` decide el estado final contra la red.
- Los envíos de la tesorería van serializados (`serialized` en `treasury.ts`), con el nonce `pending` leído de la red.
- Montos de USDC en `bigint` con 6 decimales (`parseUnits` / `formatUnits`). Nunca usar `number` para montos en el servidor.

## Offramp (Mural)
- Nombres, estados y formatos de Mural solo dentro de `src/server/offramp/mural/`. El resto de la app usa `src/server/offramp/types.ts`. Lo verifica `tests/mural.mapping.test.ts`.
- El simulador es fiel al sandbox: no le agregues comportamiento "mejor". Las decisiones de producto van en la capa de aplicación.
- Todo valor o nombre inventado lleva `// UNVERIFIED` y, si es un valor, es configurable con `SIM_*`.
- Montos con los helpers de `amounts.ts`: centavos (payout de Mural) y unidades on-chain (balances) no se mezclan.
- Un test nuevo de comportamiento común va en `offramp.contract.test.ts` (sin llaves mágicas); uno del simulador, en `simulated.scenarios.test.ts`.
- Referencia de la API: https://developers.muralpay.com/openapi/open-api-spec.json

## Retiros (src/server/withdrawals/)
- El payout se crea ANTES del depósito, para que los rechazos del proveedor no dejen fondos del usuario en el aire.
- El depósito es EIP-3009: la autorización la arma el servidor (from = wallet de Privy del usuario, to = depósito del proveedor, monto exacto). El cliente solo firma; nunca aceptar destino ni monto del cliente.
- Toda transición pasa por `withLock` (flow.ts). No ejecutar el payout fuera de `advanceLocked`.
- El depósito se confirma por diferencia de saldo del proveedor contra `providerBalanceBefore`, nunca por "saldo ≥ monto".
- `PENDING_IS_SUCCESS` vive en la capa de aplicación (`status.ts`), no en el adaptador.
- El flujo recibe dependencias (`WithdrawalDeps`) para poder testearlo sin red ni Next.

## Base de datos
- Postgres vía `pg` (sin ORM). Acceso solo desde `src/server/` (`db.ts`, `withdrawals/store.ts`, `simulated/postgres-store.ts`).
- Cambios de esquema = archivo nuevo en `db/migrations/` (`00N_nombre.sql`). Nunca editar una migración ya aplicada.
- Nada de estado compartido en memoria del proceso: exclusión mutua con `withAdvisoryLock` / `pg_advisory_xact_lock` (puede haber varias instancias).
- Los callbacks `onSigned` se esperan (`await`) antes de transmitir: el hash tiene que quedar guardado primero.
- Los tests corren contra `offramp_test` (global-setup la migra y la vacía). Nunca apuntar tests a la base de desarrollo.

## Trampas conocidas
- Privy exporta la clave privada **sin `0x`**; `config.treasuryKey()` la normaliza.
- `@privy-io/react-auth` necesita los peers de Solana instalados (`@solana/kit@5`, `@solana-program/{system,token,memo}` en versiones compatibles con kit 5), aunque solo usemos EVM.
- El RPC default de viem para Amoy (drpc) a veces tarda >10 s en `eth_sendRawTransaction`. Usar siempre `amoyTransport()` (`src/lib/rpc.ts`).
- El RPC público de Amoy rechaza `eth_getLogs`: no sirve para historial de transferencias.
- `next.config.ts` fija `turbopack.root` porque `~/Applications` tiene otro `package-lock.json`.
- El proveedor de offramp es un singleton de módulo (no en `globalThis`), para que el hot reload no deje código viejo en uso.
- Las páginas usan `export const instant = false` (Cache Components activado; la UI depende de la sesión en el cliente).

## Estilo
- UI en inglés, basada en `design/stitch/` (Geist, slate, azul USDC `#2775ca`, cards `rounded-2xl`/`rounded-3xl`).
- Comentarios de código y documentación en español.
