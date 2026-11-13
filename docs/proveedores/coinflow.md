# Coinflow

## Para qué lo usamos
**Add funds:** el usuario paga con tarjeta en la pantalla alojada de Coinflow (iframe) y recibe
USDC. Código en `src/server/onramp/coinflow/` (adaptador) y `src/server/purchases/` (flujo).

## Autenticación y sandbox
- API: `https://api-sandbox.coinflow.cash` (producción: `https://api.coinflow.cash`).
- Panel: https://sandbox-merchant.coinflow.cash
- Header `Authorization: <API key>` en todas las llamadas del servidor.
- Variables: `COINFLOW_API_KEY`, `COINFLOW_MERCHANT_ID`, `COINFLOW_WEBHOOK_KEY`, `COINFLOW_ENV`.

## Endpoints que usamos
| Uso | Endpoint |
|---|---|
| Totales con fees | `POST /api/checkout/totals/{merchantId}` (headers `x-coinflow-auth-wallet`, `x-coinflow-auth-blockchain: polygon`) |
| Link de pago | `POST /api/checkout/link` con `blockchain: polygon`, `settlementType: USDC`, `allowedPaymentMethods: ["card"]`, `webhookInfo.purchaseId`, `idempotencyKey`, `expiresIn`, `chargebackProtectionData` |
| Pago por id | `GET /api/merchant/payments/{paymentId}` (estado en `cardInfo.status`, hash en `signature`, monto en `totals.subtotal.cents`) |
| Pagos recientes | `GET /api/merchant/payments?since=&until=&page=&limit=` (lista) |

## Aprendizajes de las pruebas (sandbox, noviembre 2026)
- **`destinationAuthKey` y `destination` están deshabilitados** en nuestra cuenta ("destinationAuthKey is disabled for this merchant"). Por eso Coinflow liquida en la dirección de la cuenta (la tesorería) y la app reenvía al usuario. Es un permiso que activa Coinflow; no hay ajuste en el panel.
- **`chargebackProtectionData` es obligatorio** para pagar con tarjeta, aunque el panel muestre la protección "not enabled". Mandamos `{ productName: "USDC", productType: "cryptoOnramp", quantity: 1, partnerId: "test" }` (el `partnerId` de producción lo da Coinflow).
- **En el webhook, `data.signature` puede NO ser un hash de transacción** (llegó un UUID). El hash real sale de `GET /api/merchant/payments/{id}`. La app solo acepta valores `0x` + 64 hex.
- La liquidación en Amoy llegó desde `0xfcc779B1bc3b6C05406244107bAe04B858E7ED38`, entre segundos y unos minutos después del pago.
- La pantalla de pago avisa por `postMessage` al terminar; la app además reconcilia consultando a Coinflow.
- **Fees en sandbox:** 10 USDC → USD 11.27 (tarjeta 0.75, protección 0.48, gas 0.04); 50 USDC → USD 53.16. Aproximadamente 4.7% + USD 0.76. No son precios negociados.

## Webhooks
- Panel: **Developers → Webhooks**. Versión 3, header *Authorization* activado, *Signing secret* = `COINFLOW_WEBHOOK_KEY`.
- URL: `https://usdcwallet-testnet.up.railway.app/api/webhooks/coinflow`.
- Eventos suscriptos: Settled, Card Payment Authorized, Card Payment Declined, Payment Expiration, Card Payment Chargeback Opened/Won/Lost, Card Payment Suspected Fraud, Payment Pending Review, Refund.
- Verificación: el header `Authorization` es igual a la clave (comparación en tiempo constante). Responder 200 en menos de 5 s; Coinflow reintenta hasta 36 h y puede repetir eventos (deduplicamos por pago + evento).

## Errores típicos
- Rechazos de tarjeta: se agrupan en 4 mensajes (`src/server/onramp/coinflow/mapping.ts`).
- 429 (demasiados intentos), 423 (usuario bloqueado), 451 (verificación requerida): mensajes propios.

## Cómo se simula en los tests
Coinflow falso en `tests/purchases.flow.test.ts` y `tests/purchases.http.test.ts`. Los tests no llaman al sandbox real.

## Otros
- Tarjetas de prueba: `4242 4242 4242 4242`, CVV 123, fecha futura; código postal `99999` = rechazo.
- El estilo del checkout se configura en el panel (*Checkout theme*) o con el campo `theme` del link.
- Panel **Developers → Allowed domains**: ahí van los dominios permitidos (no es obligatorio en sandbox).
