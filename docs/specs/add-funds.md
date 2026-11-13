Estado: aprobado

# SPEC: Add funds (compra de USDC con tarjeta vía Coinflow)

## Objetivo
Que un usuario pueda **cargar saldo** en su wallet pagando con una tarjeta de
crédito o débito (de prueba). El pago en dólares se convierte en USDC y llega
a la wallet del usuario (Polygon Amoy).

**La tesorería es intermediaria:** Coinflow liquida los USDC en la tesorería y
la app se los reenvía al usuario. Es así porque la cuenta sandbox de Coinflow
no tiene habilitado el envío directo a la wallet de un tercero
(`destinationAuthKey`), y ese permiso solo lo activa Coinflow. Si algún día se
habilita, se cambia solo el paso de reenvío y la tesorería deja de intervenir.

Ese saldo es el mismo que ya usa **Send** (retiro a COP): no hace falta ningún
cambio en Send para gastarlo.

Todo en **sandbox**: tarjetas de prueba y USDC de testnet, sin plata real.

## Flujo
1. En la home, el usuario toca **Add funds**. El botón está a la izquierda de
   **Send** y ocupa una pantalla completa, igual que Send.
2. En la misma pantalla escribe el monto en USDC a recibir (campo libre, mínimo **5**, con
   hasta 2 decimales) o toca uno de los atajos **10**, **25** o **50**.
3. Apenas hay un monto válido, debajo aparece el resumen calculado por Coinflow:
   **Recibís 10 USDC · Fees USD 1.27 · Pagás USD 11.27**.
   - Todos los fees los paga el usuario y se muestran juntos en una sola
     línea, **Fees**, con un detalle desplegable (tarjeta, protección contra
     contracargos, gas, red y conversión, según lo que informe Coinflow).
   - No hay una pantalla de revisión aparte: el botón **Pay USD 11.27** abre
     directamente el pago.
4. Se abre la **pantalla de pago de Coinflow** dentro de la app:
   - El email del usuario ya viene completo.
   - El usuario carga la tarjeta y los datos de facturación, y paga.
   - Los datos de la tarjeta nunca pasan por nuestro servidor.
5. **Pago aprobado**: se muestra *"Payment approved · Your USDC is on the way"*,
   con el monto.
6. **Enviando a tu wallet**: cuando los USDC llegan a la tesorería, la app se
   los reenvía al usuario. Se muestra *"Sending to your wallet"*.
7. **Depositado**: cuando el reenvío se confirma en la red:
   - Check verde, el **recibo** con monto recibido, total pagado, fees,
     transacción y fecha, y **Download receipt** en PDF.
   - El saldo de la home se actualiza.
8. En **Last transactions** aparece como **Deposit · Card purchase**, con el
   monto en USDC y su estado.

### Estados de una compra
`created` → `processing` | `in_review` → `paid` → `forwarding` → `deposited`, o terminales
`failed` | `refunded` | `charged_back`, y `delayed` como aviso.

| Estado | Significa | Qué ve el usuario |
|---|---|---|
| `created` | Se armó el link de pago; el usuario todavía no pagó | Nada en *Last transactions* |
| `processing` | Coinflow todavía está procesando el cobro (por ejemplo, la tarjeta solo está autorizada o el pago se demoró) | *"Payment processing · Don't retry"*, sin botón de reintentar |
| `in_review` | Coinflow dejó el pago en revisión antifraude | *"In review · We'll let you know when it's done"* |
| `paid` | Coinflow confirmó el cobro; los USDC todavía no llegaron a la tesorería | *Payment approved · USDC on the way* |
| `forwarding` | Los USDC de esta compra llegaron a la tesorería (verificado con Coinflow y en la red) y la app los está reenviando | *Sending to your wallet* |
| `deposited` | El reenvío a la wallet del usuario se confirmó en la red | Check verde y recibo |
| `failed` | La tarjeta fue rechazada o el pago falló | Uno de 4 mensajes (ver Errores) y "No se te cobró" |
| `delayed` | Pasaron 10 minutos desde `paid` y los USDC no llegaron a la tesorería, o el reenvío no se pudo confirmar | *"Delayed"* con el número de pago de Coinflow |
| `refunded` | Coinflow reembolsó el pago después de cobrarlo | *"Refunded"* |
| `charged_back` | El titular de la tarjeta desconoció el pago (contracargo) | *"Charged back"* |

- `processing` e `in_review` no son fallas: no cuentan como `failed` y no
  permiten reintentar, para que nadie pague dos veces.
- Una compra `delayed` puede seguir a `forwarding` y `deposited` si los USDC
  llegan después o si el reenvío se confirma.
- Una compra en `created` que nunca se paga no se muestra y no cuenta para el
  límite diario.
- `refunded` y `charged_back` solo se registran y se muestran. No hay ninguna
  acción automática sobre el saldo del usuario.

### Errores
Los códigos de rechazo de Coinflow y del banco se agrupan en **4 mensajes**:

| Mensaje | Cuándo |
|---|---|
| **Incorrect card details** | Número, CVV o vencimiento incorrectos |
| **Insufficient funds** | Fondos insuficientes o límite de la tarjeta |
| **Contact your bank** | El banco exige autorizar la compra (es común con cripto). Pasos: llamar al banco, autorizar el pago y volver a intentar |
| **Card declined** | Cualquier otro rechazo, incluido fraude o tarjeta bloqueada |

Además:
- **Demasiados intentos:** *"Too many attempts. Please wait a few minutes."*
- **Usuario bloqueado por Coinflow:** *"Your account has been restricted."*
- **Verificación requerida:** *"Additional verification is required."* No
  esperamos que pase en sandbox (ver Fuera de alcance).

## Reglas de negocio
- **Solo usuarios.** La cuenta admin (tesorería) no ve **Add funds** y la API
  la rechaza (`403`).
- **Destino fijo:** Coinflow liquida siempre en la tesorería (configurado en su
  panel). El reenvío va siempre a la wallet que Privy tiene registrada para el
  usuario. El servidor arma el destino; nunca se acepta una dirección enviada
  por el navegador.
- **Reenvío solo con la plata recibida:** la app reenvía únicamente después de
  verificar con Coinflow y en la red que llegaron a la tesorería los USDC de
  **esa** compra (mismo hash y monto exacto).
- **Un solo reenvío por compra:** la base de datos impide un segundo reenvío,
  aunque el webhook llegue repetido o se consulte la compra en paralelo. Solo
  se vuelve a intentar si la red rechazó con certeza el anterior (nada se movió).
- **Monto del reenvío:** exactamente el subtotal (lo que eligió el usuario). El
  gas del reenvío lo paga la tesorería en POL.
- **Montos:** mínimo **5 USDC** por compra. Máximo **200 USDC por usuario en
  las últimas 24 h** (ventana móvil), contando lo que recibe el usuario.
  - Cuentan las compras `processing`, `in_review`, `paid`, `forwarding`,
    `deposited` y `delayed`. No cuentan `failed`, `created`, `refunded` ni `charged_back`.
  - Si el monto supera lo que le queda, se avisa cuánto puede comprar.
- **Fees:** los paga todos el usuario. Lo que elige es lo que recibe; el total
  a pagar lo informa Coinflow antes de pagar.
- **Montos sin decimales flotantes:** centavos (USD) y unidades de USDC
  (6 decimales) como enteros.
- **Nunca se adelanta plata:** si los USDC de Coinflow no llegaron a la
  tesorería, la app no le manda nada al usuario, aunque la tesorería tenga
  saldo.
- **Email:** se le pasa a Coinflow el email del usuario para completar la
  pantalla de pago (dato personal compartido con un tercero, aceptado).
- **Protección contra contracargos:** se instala el componente de Coinflow
  que identifica el dispositivo, en todas las páginas. Si la cuenta sandbox
  no la tiene habilitada, queda inactiva sin romper el pago.
- **El faucet sigue igual.**

## Casos borde
- **El usuario cierra la pantalla de pago a la mitad:**
  - La compra queda en `created`.
  - Si vuelve a tocar **Add funds**, empieza una compra nueva.
- **La tarjeta se rechaza:** pasa a `failed` con uno de los 4 mensajes.
- **Coinflow responde que el pago sigue procesando:** pasa a `processing` y no
  se ofrece reintentar.
- **El webhook de Coinflow llega repetido:** se procesa una sola vez (por id de
  pago y tipo de evento).
- **El webhook llega sin la clave de validación correcta:** se descarta y queda
  registrado.
- **El webhook menciona un pago que no conocemos:** se registra y se ignora.
- **Se pierde un webhook:** la compra se reconcilia consultando a Coinflow
  (ver Notas técnicas).
- **Llegan a la tesorería menos USDC que los esperados, o con otro hash:** no
  se reenvía. Queda `delayed` y se registra la diferencia.
- **La tesorería no tiene POL para el gas del reenvío:** queda `forwarding` y
  se reintenta al consultar la compra; a los 10 minutos se muestra `delayed`.
- **El reenvío se demora en la red:** no se marca como fallido por una demora;
  el hash se guarda antes de transmitir y se verifica contra la red (igual que
  el faucet).
- **Sin webhooks (desarrollo local):** la app consulta el estado del pago a
  Coinflow y mira la red cada vez que se consulta la compra.
- **Coinflow sin USDC de prueba en sandbox:** la compra queda `paid` y después
  `delayed`. Es un comportamiento esperado de este MVP.
- **Reembolso o contracargo después de depositar:** la compra pasa a
  `refunded` o `charged_back`. El saldo no se toca.

## Criterios de aceptación
1. Un usuario no admin ve **Add funds** a la izquierda de **Send** y
   **Receive** sigue visible. El admin no ve **Add funds**.
2. Puede escribir cualquier monto o usar los atajos 10, 25 y 50. El campo
   rechaza montos menores a 5, con más de 2 decimales o que superen lo que le
   queda en 24 h.
3. En la misma pantalla del monto, antes de pagar, ve cuánto recibe, una línea
   **Fees** con detalle desplegable y el total a pagar.
4. Paga con una tarjeta de prueba de Coinflow (por ejemplo `4242 4242 4242 4242`)
   sin salir de la app.
5. Con una tarjeta aprobada, ve *Payment approved* y, cuando llegan los USDC,
   el check verde con el recibo. El saldo de la home sube el monto comprado.
6. Con una tarjeta rechazada (código postal `99999` en sandbox), ve uno de los
   4 mensajes de error y la compra queda `failed`.
7. Una compra en `processing` o `in_review` muestra su mensaje y no ofrece
   reintentar.
8. La compra aparece en *Last transactions* como **Deposit · Card purchase**.
9. El recibo PDF se descarga solo para compras `deposited`.
10. Los USDC comprados se pueden usar en **Send** sin pasos extra.
11. Una llamada a la API de compras desde la cuenta admin responde `403`.
12. La API nunca acepta del navegador la wallet de destino.
13. Un webhook repetido no cambia el resultado. Un webhook sin la clave de
    validación correcta se descarta.
14. La app solo reenvía si el hash y el monto que llegaron a la tesorería
    coinciden con lo que informa Coinflow y con la red. Una compra solo pasa a
    `deposited` cuando el reenvío a la wallet del usuario se confirma.
15. Cada compra se reenvía una sola vez, aunque el webhook llegue repetido o se
    consulte en paralelo.
16. Si a los 10 minutos de `paid` no llegaron los USDC, la compra se muestra
    `delayed`. Si llegan después, pasa a `deposited`.
17. Si se pierde el webhook, la compra igual llega a su estado final al
    consultarla.
18. Cada llamada a Coinflow y cada webhook queda registrado en `logs/` sin
    secretos, datos de tarjeta ni datos personales.
19. Los tests simulan Coinflow (no dependen del sandbox real) y cubren los
    criterios 2, 5, 6, 7, 11, 12, 13, 14, 15, 16 y 17.

## Fuera de alcance
- **Send con pago por tarjeta** cuando no alcanza el saldo. Se define después
  como un flujo aparte.
- Guardar tarjetas para la próxima compra, y un formulario de tarjeta propio
  (se usa la pantalla alojada por Coinflow).
- Verificación 3DS (queda apagada).
- Vista de compras en `/admin`.
- Acciones sobre reembolsos y contracargos (solo se registran), y bloqueo de
  usuarios después de un contracargo.
- **Verificación de identidad (KYC) y datos AFT** (identidad del pagador que
  Visa y Mastercard exigen para cargar wallets). Hacen falta antes de
  producción y dependen de qué países y usuarios se apunte.
- Sacar el botón **Receive** (se hará más adelante).
- Producción con plata real.

## Notas técnicas (para el build)
- **Integración:** link de pago alojado por Coinflow (`POST /api/checkout/link`),
  embebido en un iframe.
  - Parámetros: `blockchain: "polygon"` y `settlementType: "USDC"`, sin
    `destinationAuthKey` (deshabilitado en la cuenta: la API responde
    *"destinationAuthKey is disabled for this merchant"*). Coinflow liquida en
    la dirección de la cuenta, `settlementAddresses.polygon` = tesorería.
  - El total con fees sale de `POST /api/checkout/totals/{merchantId}`.
  - Identidad del usuario en Coinflow: `x-coinflow-auth-user-id` = id de Privy.
    Coinflow lo devuelve en los webhooks como `rawCustomerId`.
  - Cada compra lleva su id en `webhookInfo`, para identificarla en los
    webhooks.
- **Token:** el USDC de sandbox de Coinflow en Polygon es
  `0x41e94eb019c0762f9bfcf9fb1e58725bfb0e7582`, el mismo que usa la app.
- **Webhooks:**
  - Versión 3, configurada en el panel de Coinflow.
  - Autenticación: header `Authorization` igual a la clave de validación,
    comparado en tiempo constante.
  - Responder `200` en menos de 5 segundos y procesar después. Coinflow
    reintenta hasta 36 horas y puede repetir eventos.
  - Eventos: `Settled`, `Card Payment Authorized`, `Card Payment Declined`,
    `Card Payment Suspected Fraud`, `Payment Pending Review`, `Refund` y
    `Card Payment Chargeback Opened`/`Won`/`Lost`.
  - El evento `Refund` trae el id del reembolso en `data.id` y el del pago en
    `data.paymentId`.
- **Reconciliación:** al consultar una compra abierta se pide su estado a
  Coinflow (`GET /api/merchant/payments/{paymentId}`). Una tarea periódica
  repasa los pagos de las últimas 24 h para recuperar webhooks perdidos.
  - Estados de Coinflow: `SETTLED`, `DEPOSITED` y `CHARGEBACK_WON` cuentan como
    cobrado; `FAILED`, `VOIDED`, `EXPIRED`, `REFUNDED`, `CHARGEBACK` y
    `CHARGEBACK_LOST` como terminales; `AUTHORIZED` como pendiente.
- **Validación antes de reenviar:** el hash (`signature`) y el monto
  (`subtotal`) coinciden con Coinflow, y en la red hay una transferencia de USDC
  a la tesorería por ese monto, con al menos 2 confirmaciones.
- **Reenvío:** usa el mismo envío de la tesorería que el faucet (`sendUsdc`:
  serializado, hash guardado antes de transmitir, reconciliado contra la red).
  Una restricción única en la base (una fila de reenvío por compra) garantiza un
  solo envío.
- **Sandbox, fees de ejemplo:** para 10 USDC, Coinflow informó USD 11.27 de
  total (tarjeta 0.75, protección contra contracargos 0.48, gas 0.04).
- **Protección contra contracargos:** componente `CoinflowPurchaseProtection`
  (`@coinflowlabs/react`) en el layout.
- **Logs:** los errores de Coinflow pueden incluir datos de facturación. Se
  registra el código y las claves de la respuesta, nunca la respuesta completa.
- **Contrato primero:** los endpoints nuevos se documentan en `openapi.yaml`
  antes de implementarlos.
- **Estructura:** nombres y formatos de Coinflow solo dentro de un adaptador
  propio (como `offramp/mural/`). Todas las llamadas HTTP pasan por un wrapper
  con timeout, reintentos y registro.
- **Variables nuevas:** `COINFLOW_API_KEY` (secreta), `COINFLOW_MERCHANT_ID`,
  `COINFLOW_WEBHOOK_KEY` (secreta), `COINFLOW_ENV=sandbox`.

## Pendiente de confirmar con Coinflow (en la primera prueba)
- Que Coinflow realmente liquide USDC de prueba en la tesorería, en Amoy.
- Por qué cobra fee de protección contra contracargos si el panel la muestra
  "not enabled".
- Si el link de pago acepta el email completado y un monto fijo no editable.
- Si su reserva de USDC de prueba en Amoy tiene fondos.

## Lo que necesitamos del PM antes del build
1. **API key de sandbox** de Coinflow, en `.env.local` y en Railway. **Hecho.**
2. **Merchant ID.** **Hecho.**
3. En el panel de Coinflow: liquidación en la wallet propia (tesorería, Polygon).
   **Hecho.** La opción de dominios permitidos no aparece en el panel.
4. **Webhook** (versión 3) apuntando a la URL de Railway que se defina en el
   build, y su clave de validación (en `.env.local` y Railway).
