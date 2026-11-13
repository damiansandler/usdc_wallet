# TASKS: Send con opciones (Cash / USDC) y envío de USDC por email (SPEC.md)

Orden de contrato: primero servidor, después UI. "C<n>" = criterio n de SPEC.md.
Las tareas de Add funds están en `docs/specs/add-funds-tasks.md`.

## 1. Límites configurables y esquema ✅ (⚠️ `.env.example` sin editar: permisos)
1. `src/server/config.ts`: `config.transfers()` → `{ min, maxPerDay }` en unidades de 6 decimales
   (`TRANSFER_MIN_USDC`, default `1`; `TRANSFER_MAX_USDC_PER_DAY`, default `500`). Valores
   inválidos = `ConfigError`. (C14)
2. `.env.example`: documentar las dos variables.
3. `db/migrations/006_transfers.sql`: tabla `transfers` (id, emisor, destinatario, monto en
   unidades, estado `created|pending|confirmed|failed`, clave de idempotencia única por emisor,
   autorización JSONB, hash, vencimiento, motivo de falla, fechas).
4. `tests/global-setup.ts`: incluir `transfers` en el TRUNCATE.
- Test: `tests/transfers.config.test.ts` (C14: defaults, cambio por variable, inválidos).

## 2. Dominio de envíos (servidor) ✅
1. `src/server/transfers/store.ts`: acceso a `transfers` (insertar, leer, actualizar, uso en 24 h,
   listados por emisor/destinatario, pendientes).
2. `src/server/transfers/flow.ts` con dependencias inyectables (`TransferDeps`: directorio de
   usuarios, red, límites, TTL, reloj):
   - `normalizeEmail` / `lookupRecipient`: minúsculas y sin espacios (C9); `0x…` rechazado (C8);
     `found` / `not_found` / `self` / `cannot_receive` (admin o sin wallet) (C5, C6, C7).
   - `startTransfer`: monto con 2 decimales y ≥ mínimo (C11); saldo on-chain (C10); destinatario
     buscado en el servidor (C16); reserva con `pg_advisory_xact_lock` por emisor y tope de 24 h
     (C12, C13); idempotencia por clave (C17); devuelve la autorización EIP-3009 a firmar (C15).
   - `submitTransfer`: lock por emisor; firma válida; vencimiento; re-chequeo de saldo (C19);
     hash guardado antes de transmitir; rechazo → `failed` sin mover fondos (C21); repetir = mismo envío (C17).
   - `advanceTransfer` / `reconcileTransfers`: `pending` → `confirmed` | `failed` (revertido o no
     aparece en 10 min), nunca por timeout (C20); `created` vencido → `failed`.
   - `recentRecipients`: últimos destinatarios USDC y Bre-B sin repetir (C4).
3. `src/server/transfers/activity.ts`: envío → `Transfer · Sent to` (emisor) / `Deposit · Received from` (destinatario) (C24, C25).
4. `src/server/auth.ts`: `findUserByEmail` (Privy `getByEmailAddress`), sin exponer el cliente.
5. `src/server/transfers/deps.ts`: dependencias reales.
- Tests: `tests/transfers.flow.test.ts` (Postgres de tests, red y directorio falsos, firmas EIP-3009 reales).

## 3. Contrato y rutas de la API ✅
1. `openapi.yaml`: `POST /api/transfers/lookup`, `GET /api/transfers/limits`, `POST /api/transfers`,
   `GET /api/transfers/{id}`, `POST /api/transfers/{id}/submit`, `GET /api/send/recents`, y
   `transfers` en `GET /api/admin`. Antes de implementar.
2. `src/server/transfers/http.ts`: `requireTransferUser` (admin = 403, C22), errores y vista pública.
3. Rutas en `src/app/api/transfers/…` y `src/app/api/send/recents/route.ts`.
4. `src/server/activity.ts`: sumar los envíos (C24, C25).
5. `src/app/api/admin/route.ts`: devolver los límites vigentes (C14).
- Test: `tests/transfers.http.test.ts` (C16, C17, C22, códigos de error).

## 4. UI ✅ (⚠️ pantallas posteriores a la firma sin ver en el navegador: requieren login real)
1. `src/components/send.tsx`: pantalla Send (buscador, Cash/USDC, Recent) y Send cash (Colombia /
   Mexico *Soon*) (C1–C4).
2. `src/components/cash-out.tsx`: prop `onBack` para volver a la lista de países (C2).
3. `src/components/send-usdc.tsx`: email → monto → revisión → Privy → Processing → éxito / falla,
   aviso a los 2 min (C5–C12, C18–C23).
4. `src/components/wallet-app.tsx`: Send abre la nueva pantalla.
5. `src/components/admin-app.tsx`: tarjeta *USDC transfers* de solo lectura (C14).
- Verificación: `tsc`, `eslint`, `next build` y recorrido en el navegador hasta donde lo permite
  el login (Privy pide código por email).

## 5. Cierre ✅
- `npx tsc --noEmit && npx eslint src tests && npm test && npm run build`.
- README (Send, API, variables, tablas), `docs/estado.md`, enlaces a `docs/specs/add-funds.md`.
- `refuter`, push de la rama.
