Estado: aprobado

# SPEC: Send con opciones (Cash o USDC) y envío de USDC a otro usuario por email

> La spec anterior (Add funds, aprobada y construida) está en `docs/specs/add-funds.md`.

## Objetivo
Que un usuario pueda **enviarle USDC a otro usuario de la app** escribiendo su
**email**, sin conocer ni pegar direcciones de wallet. Solo se puede enviar a
personas **registradas** en la app.

Para eso, **Send** deja de abrir directo el retiro a Colombia y pasa a ser una
pantalla donde el usuario elige **qué** enviar:
- **Cash**: pesos a una cuenta bancaria. Hoy solo Colombia (Bre-B), con el flujo actual sin cambios.
- **USDC**: a otro usuario de la app, por email. Gratis para el usuario e instantáneo.

Ejemplo: Carlos (en EE.UU.) tiene 42.50 USDC y le quiere pasar 10 USDC a María,
que también usa la app. Toca Send → USDC, escribe `maria.gomez@example.com`, la
app confirma que existe, elige 10, revisa y confirma. María los ve en su
*Last transactions* como *"Received from carlos@…"*.

Todo en **testnet** (Polygon Amoy): sin plata real.

## Cómo se mueve la plata (decisión del PM: opción A)
**El usuario firma y la tesorería envía y paga el gas**, igual que el depósito
del retiro a Colombia (EIP-3009, `transferWithAuthorization` de USDC):
1. El servidor arma la autorización: **desde** la wallet de Privy de quien envía,
   **hacia** la wallet de Privy de quien recibe (buscada por email en el
   servidor), por el **monto exacto**, válida 15 minutos y con un nonce único.
2. El usuario la firma en la ventana de Privy (*Confirm transfer*), sin gas ni POL.
3. El servidor verifica la firma y la tesorería la manda a la red pagando el gas.
   El contrato de USDC vuelve a verificar la firma: nadie puede cambiar destino
   ni monto, y la misma firma no se puede usar dos veces.

Los USDC van **directo** de wallet a wallet; la tesorería nunca los tiene.

Alternativas descartadas:
- **B. Transferencia directa desde la wallet del usuario:** necesita POL para el
  gas, y los usuarios no tienen.
- **C. Libro interno en la base sin pasar por la red:** rompe el modelo actual
  (el saldo se lee de la red) y convierte a la app en custodio.

## Flujo
1. En la home, el usuario toca **Send**. Se abre la pantalla **Send** (pantalla
   completa, ancha en escritorio con el menú lateral visible, como hoy):
   - **Buscador** arriba: *"Search a contact or enter an email"*. Filtra los
     recientes; si lo escrito contiene `@`, aparece la opción *"Send USDC to <email>"*,
     que lleva al paso 3 con el email ya cargado y buscado.
   - **What do you want to send?** con dos tarjetas: **Cash** y **USDC**.
   - **Recent**: últimos destinatarios del usuario (envíos USDC y retiros Bre-B),
     sin repetir. Tocar uno de USDC lleva al paso 4 con ese destinatario; uno de
     Bre-B, al flujo de Colombia. Si no hay, *"No recent recipients yet"*.
2. **Cash** → pantalla **Send cash** con la lista de países: **Colombia** (activo)
   y **Mexico** (deshabilitado, *Soon*). Colombia abre el **flujo actual de retiro
   a COP sin cambios**; la flecha atrás vuelve a esta lista.
3. **USDC** → **Recipient's email**:
   - Campo de email y botón **Find**. Texto de ayuda: *"They must already have a
     USDC Wallet account. Wallet addresses aren't accepted."*
   - Mientras busca: *"Looking up <email>…"* con spinner.
   - Encontrado: tarjeta verde *"USDC Wallet user"* con iniciales y el email.
     Se habilita **Continue**.
   - No encontrado: *"No USDC Wallet account with this email"* y que la persona
     tiene que registrarse primero.
   - Es el propio email: *"That's your own email. Enter someone else's."*
   - Es una cuenta admin (tesorería): *"This account can't receive transfers."*
4. **Monto**: arriba el destinatario con **Change**; monto grande en USDC con
   saldo y **Max**; aviso *"More than your balance"*; mínimo y máximo diario (ver
   reglas). **Continue**.
5. **Revisión**: *"<email> gets 10.00 USDC"*; detalle **To**, **You send**,
   **Fee 0.00 USDC**, **Network fee: Covered by the app**, **Arrives: In seconds**,
   y el aviso *"Transfers between USDC Wallet users can't be reversed. Check the
   email before you confirm."* Botón **Confirm & send**.
6. **Confirmación de Privy**: *Confirm transfer* · *"Send 10.00 USDC to <email>"* ·
   botón *Confirm & send*. Si el usuario la cierra, vuelve a la revisión sin que
   se haya movido nada.
7. **Processing…** a pantalla completa mientras el servidor prepara, envía y
   espera la confirmación en Polygon (no se muestra con la ventana de Privy abierta).
8. **Éxito**: check verde animado, *"Sent 10.00 USDC to <email>"*, recibo con
   monto, destinatario, fee (0, gas cubierto), transacción (link a Polygonscan y
   **Copy**) y fecha. Botón **Done**.
9. **Falla**: ícono rojo, *"Transfer failed"*, motivo y *"No funds left your
   wallet"* cuando corresponde. Botones **Try again** y **Back to home**.
10. Si la confirmación tarda más de 2 minutos: se avisa que va a llegar y se deja
    el link a Polygonscan; nunca se muestra como fallida por demora (como el faucet).

### Del lado de quien recibe
- Solo dentro de la app (decisión del PM): en *Last transactions* y en
  *Transactions* aparece **Deposit** · *"Received from <email de quien envía>"* ·
  monto en verde · estado. El saldo se actualiza al leer la red.
- **No** se manda email ni notificación.

### En *Last transactions* de quien envía
**Transfer** · *"Sent to <email>"* · monto con signo menos · estado
(*Processing*, *Confirmed*, *Failed*).

## Pantallas confirmadas
Prototipo aprobado por el PM: `prototype/index.html` (se abre con
`python3 -m http.server 4100 --directory prototype` y http://localhost:4100).
Pantallas: Send (elegir Cash/USDC, buscador, recientes con y sin datos), Send
cash (países), Colombia (flujo actual), USDC · email (buscando, encontrado, no
encontrado, propio, admin), USDC · monto (saldo, Max, excede saldo), USDC ·
revisión, ventana de Privy, Processing, éxito, falla y lo que ve quien recibe.

Estilo: el de la app (claro, slate, azul USDC `#2775ca`, Geist, cards
`rounded-2xl`/`rounded-3xl`); de la referencia se tomó la estructura, no los colores.

## Reglas de negocio
| Regla | Valor | Variable |
|---|---|---|
| Monto mínimo por envío | 1 USDC | `TRANSFER_MIN_USDC` |
| Máximo por usuario | 500 USDC en las **últimas 24 h** (ventana móvil) | `TRANSFER_MAX_USDC_PER_DAY` |
| Decimales | hasta 2 | — |
| Fee para el usuario | 0 (el gas lo paga la tesorería) | — |

- Los límites se cambian por variable de configuración. **/admin los muestra**
  (solo lectura) en una tarjeta *USDC transfers*.
- Los envíos en curso cuentan para el máximo diario; los fallidos no. El chequeo
  del límite y la reserva del envío van juntos (una transacción con lock por
  usuario, como el faucet), para que dos pedidos simultáneos no lo superen.
- Solo a usuarios **registrados**: el destinatario se busca por email en Privy
  **desde el servidor**. El destino es siempre la wallet de Privy de ese usuario;
  el cliente nunca manda una dirección.
- La cuenta **admin (tesorería)** no puede enviar USDC (`403`) ni recibirlos
  (mensaje *"This account can't receive transfers"*).
- No se puede enviar a uno mismo.
- El monto y el destino los fija el servidor en la autorización; el cliente solo firma.
- Antes de enviar, el servidor vuelve a chequear el saldo on-chain de quien envía.

## Estados de un envío
`created` (autorización armada, esperando firma) → `pending` (firmado, hash
calculado y guardado, transmitido) → `confirmed` | `failed`.

- El hash se calcula y se guarda **antes** de transmitir (como el faucet y el retiro).
- `failed` solo si la red lo rechazó con certeza, se revirtió o no apareció en 10
  minutos; nunca por timeout del RPC.
- Un envío `created` sin firma vence con la autorización (15 min) y no cuenta
  para el límite diario después de vencer.
- Si la transmisión falla de forma segura (nada salió), **Try again** reusa la
  misma firma mientras siga vigente o pide una nueva; nunca se envía dos veces.

## Casos borde
- **Doble toque en Confirm & send o red lenta:** un solo envío por clave de
  idempotencia; los pedidos repetidos devuelven el mismo envío.
- **El usuario cierra Privy o abandona antes de firmar:** no se mueve nada; el
  envío queda `created` y vence solo.
- **El saldo cambió entre la revisión y la firma** (por ejemplo, otro envío en
  otra pestaña): el servidor lo detecta antes de transmitir y responde *"Not
  enough balance"*, sin mover fondos.
- **El destinatario no tiene wallet en Privy** (caso raro): se trata como *"No
  USDC Wallet account with this email"*.
- **Mayúsculas o espacios en el email:** se normaliza (minúsculas, sin espacios)
  antes de buscar.
- **La tesorería no tiene POL para el gas:** el envío no sale y se muestra
  *"Transfers are temporarily unavailable"*; no se mueve nada.
- **Se superó el máximo diario:** se avisa cuánto queda disponible y cuándo se libera.
- **El monto es menor al mínimo:** *"The minimum is 1 USDC"*; Continue deshabilitado.
- **Webhooks:** este flujo no tiene; el estado se decide consultando la red.

## Criterios de aceptación
**Pantalla Send**
1. Tocar **Send** abre la pantalla de opciones con buscador, tarjetas **Cash** y
   **USDC** y la sección **Recent**.
2. **Cash** muestra Colombia (activo) y Mexico (deshabilitado, *Soon*); Colombia
   abre el retiro a COP actual y funciona igual que antes.
3. Escribir un email en el buscador muestra *"Send USDC to <email>"* y lleva a la
   pantalla de email con el email buscado.
4. **Recent** muestra los últimos destinatarios del usuario (USDC y Bre-B) sin
   repetir; si no hay, muestra *"No recent recipients yet"*.

**Buscar destinatario**
5. Un email de un usuario registrado muestra la tarjeta *"USDC Wallet user"* y
   habilita Continue.
6. Un email no registrado muestra *"No USDC Wallet account with this email"* y no
   permite continuar.
7. El propio email y el de una cuenta admin muestran su mensaje y no permiten continuar.
8. Una dirección de wallet (`0x…`) no se acepta como destinatario.
9. El email se busca sin importar mayúsculas ni espacios.

**Monto y límites**
10. Un monto mayor al saldo muestra *"More than your balance"* y no permite continuar.
11. Un monto menor a 1 USDC no permite continuar.
12. Si con el monto se superan los 500 USDC en 24 h, se avisa cuánto queda y no se envía.
13. Dos envíos simultáneos del mismo usuario no pueden superar el máximo diario.
14. Cambiar `TRANSFER_MIN_USDC` o `TRANSFER_MAX_USDC_PER_DAY` cambia los límites
    sin tocar código, y /admin muestra los valores vigentes.

**Envío**
15. Al confirmar, los USDC salen de la wallet de quien envía y llegan a la wallet
    de quien recibe por el monto exacto, sin que el usuario tenga POL.
16. Aunque el navegador mande otro destino u otro monto, el envío va a la wallet
    del destinatario buscado en el servidor y por el monto revisado.
17. Tocar Confirm & send dos veces, o reintentar el pedido, genera un solo envío.
18. Cerrar la ventana de Privy no mueve fondos y vuelve a la revisión.
19. Si el saldo bajó antes de transmitir, el envío no sale y se muestra *"Not enough balance"*.
20. Un envío lento queda *Processing* y nunca se marca fallido por demora; pasa a
    *Confirmed* cuando la red lo confirma.
21. Un envío que la red rechaza muestra la pantalla de falla con *"No funds left
    your wallet"* y no cuenta para el límite diario.
22. La cuenta admin no puede enviar USDC: la API responde `403`.

**Después del envío**
23. La pantalla de éxito muestra monto, destinatario, fee 0, link a la
    transacción con Copy y fecha.
24. Quien envía ve **Transfer** · *"Sent to <email>"* en *Last transactions* y en
    *Transactions*.
25. Quien recibe ve **Deposit** · *"Received from <email>"* en *Last transactions*
    y en *Transactions*, y su saldo refleja el monto.

## Fuera de alcance
- Enviar a direcciones de wallet o a personas no registradas (invitaciones).
- Avisos por email o notificaciones a quien recibe.
- Editar los límites desde /admin (queda como pendiente; ahora solo se muestran).
- *Send paga con tarjeta* (pagar con tarjeta la diferencia si no alcanza el saldo).
- México (aparece como *Soon*, sin funcionalidad).
- Contactos guardados o agenda; *Recent* sale solo de envíos anteriores.
- Comprobante PDF del envío de USDC.
- Mostrar los envíos de USDC en /admin.
- Cancelar o revertir un envío ya confirmado.

## Notas técnicas (para el build)
- **Reusar** `src/server/withdrawals/deposit.ts` (`newAuthorization`,
  `typedDataFor`, `isValidAuthorizationSignature`, `transferWithAuthorizationArgs`)
  y el envío serializado de la tesorería (`treasury.ts`, `onSigned` antes de transmitir).
- **Búsqueda por email:** `@privy-io/node` tiene búsqueda de usuario por email.
  Va en `src/server/` y devuelve solo si existe y si puede recibir; **nunca** la
  dirección de la wallet al cliente.
- Tabla nueva `transfers` en una migración nueva (`db/migrations/00N_transfers.sql`).
- **Contrato primero:** documentar los endpoints nuevos en `openapi.yaml` antes de
  implementarlos (buscar destinatario, crear envío, enviar firma, consultar envío).
- Toda ruta valida la sesión con `requireUser`; el rol admin se decide en el servidor.
- `reconcilePending` (o su equivalente) también reconcilia los envíos `pending`.
- `activity.ts` agrega los envíos (Transfer / Deposit según el punto de vista).
- Montos en `bigint` con 6 decimales; límites leídos por `src/server/config.ts`
  y documentados en `.env.example`.
