# TASKS: Add funds (SPEC.md)

Orden de contrato: primero servidor, después UI. Criterios = números de SPEC.md.

## 1. Contrato y esquema ✅/⬜
- `openapi.yaml` (raíz): endpoints nuevos de compras y el webhook.
- `db/migrations/002_purchases.sql`: tablas `purchases` y `coinflow_webhook_events`.

## 2. Adaptador de Coinflow
- `src/server/logs.ts`: registro JSONL en `logs/` (sin secretos ni datos personales; apagado en tests).
- `src/server/onramp/coinflow/http.ts`: wrapper único con timeout, reintentos (solo GET o POST con clave de idempotencia) y registro.
- `src/server/onramp/coinflow/api.ts`: `CoinflowApi` (totales, link de pago, pago por id, pagos recientes) y la implementación HTTP.
- `src/server/onramp/coinflow/mapping.ts`: estado de pago de Coinflow → etapa propia; código de rechazo → 4 mensajes; parseo del webhook.
- Tests: `tests/coinflow.mapping.test.ts` (criterio 6: categorías; criterio 13: parseo).

## 3. Dominio de compras
- `src/server/purchases/store.ts`: acceso a `purchases` (Postgres).
- `src/server/purchases/flow.ts`:
  - `quotePurchase` / `startPurchase`: validación de monto (mín. 5, 2 decimales), tope 24 h con lock por usuario (criterio 2), link de pago con `webhookInfo` e `idempotencyKey` = id de compra.
  - `bindPayment`: el navegador informa el `paymentId`; se verifica contra Coinflow (monto y cliente) antes de guardarlo.
  - `applyWebhook`: autenticación, deduplicación por (pago, evento), cambio de estado (criterio 13).
  - `advancePurchase`: reconciliación contra Coinflow (criterio 17), validación del depósito en la tesorería (criterio 14), reenvío único con lock + UPDATE condicional (criterio 15), `delayed` a los 10 min (criterio 16).
- `src/server/treasury.ts`: `usdcTransferTo(hash, to)` para validar el depósito de Coinflow en la red (monto y confirmaciones).
- Tests: `tests/purchases.flow.test.ts` con Coinflow y red falsos (criterios 2, 5, 6, 7, 12, 14, 15, 16, 17).

## 4. Rutas de la API
- `src/app/api/purchases/quote/route.ts`, `purchases/route.ts`, `purchases/[id]/route.ts`, `purchases/[id]/payment/route.ts`, `purchases/[id]/receipt/route.ts`, `webhooks/coinflow/route.ts` (responde 200 y procesa con `after()`).
- `src/server/purchases/http.ts`: `requirePurchaseUser` (admin = 403, criterio 11) y vista pública.
- Tests: `tests/purchases.http.test.ts` (criterios 11, 13).

## 5. UI
- `src/components/add-funds.tsx`: pantalla completa (monto → resumen con Fees desplegable → pago de Coinflow en iframe → estados → recibo).
- `src/components/wallet-app.tsx`: botón **Add funds** a la izquierda de Send (solo no admin).
- `src/server/activity.ts`: compras como **Deposit · Card purchase** (criterio 8).
- Recibo PDF de compras (criterio 9), reutilizando el dibujo del recibo de retiros.
- `CoinflowPurchaseProtection` en el layout.

## 6. Cierre
- `npx tsc --noEmit`, `npm run lint`, `npm test`, `npm run build`.
- README (sección Add funds), `.env.example`.
- Revisión con `refuter`, push de la rama.
