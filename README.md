# Wallet USDC · Polygon Amoy

Prototipo de wallet USDC en **Polygon Amoy (testnet)**. Cada usuario se registra con su email, obtiene una wallet propia y puede pedir USDC de prueba a una **tesorería** que administra la cuenta admin.

> Todo funciona en **testnet**: los USDC y POL no tienen valor real.

---

## Definiciones

| Término | Qué es |
|---|---|
| **Usuario** | Cualquier persona que se registra con su email. Privy le crea automáticamente una wallet embebida en Polygon Amoy. |
| **Admin** | Usuario cuyo email está en `ADMIN_EMAILS`. Tiene acceso a `/admin`. |
| **Tesorería** | Wallet desde la que salen los USDC del faucet. **Es la misma wallet de Privy de la cuenta admin** (`damian@sandler.com.uy` → `0x64Aa32E78CaAa86B6154dB5895C6465c38CFeDD5`). Se recarga manualmente. |
| **Faucet interno** | Botón *Request* que envía USDC de prueba desde la tesorería a la wallet de un usuario. |
| **Drip** | Cada envío individual del faucet. |
| **USDC** | USDC de Circle en Amoy: `0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582` (6 decimales). |
| **POL** | Moneda nativa de Polygon. La tesorería la necesita para pagar el gas de cada envío. |

### La cuenta admin es la tesorería
- La wallet que el admin ve en su pantalla principal **es** la tesorería. Hay una sola wallet, así que el saldo es el mismo en la vista de usuario y en `/admin`.
- El servidor firma los envíos con la clave privada de esa wallet, guardada en `TREASURY_PRIVATE_KEY`. La clave se obtuvo con **Export admin wallet key** en `/admin`, que abre una ventana segura de Privy.
- `/admin` confirma esta relación: muestra *"The treasury is your admin wallet"* cuando la clave configurada coincide con la wallet del admin logueado.

---

## Vista de usuario (`/`)

**Login**
- Registro y login por **email con código OTP** (Privy). Es el único método habilitado.
- Al primer login, Privy crea la wallet embebida del usuario en Polygon Amoy.

**Pantalla de la wallet**
- **Header**: título *Wallet* y avatar con iniciales. El avatar abre un menú con el email, la red y **Sign Out**.
- **Wallet Address**: dirección abreviada, con el badge *Polygon Amoy* y el botón **Copy**.
- **Balance**: saldo de USDC leído directamente de la red.
  - **Send** abre una pantalla para elegir **Cash** (pesos por Bre-B, ver [Retiro a COP](#retiro-a-cop-vista-de-usuario)) o **USDC** (a otro usuario por email, ver [Enviar USDC](#enviar-usdc-a-otro-usuario-vista-de-usuario)). Deshabilitado para la cuenta admin.
  - **Receive** copia la dirección al portapapeles.
  - **Sync Live Balance** vuelve a leer el saldo.
- **Test Faucet** (solo para usuarios que **no** son admin):
  - **Request** envía un drip de USDC desde la tesorería.
  - Muestra cuánto le queda al usuario en las últimas 24 h, por ejemplo *0.97 of 1 USDC left today*.
  - Muestra el progreso con spinner y barra: *Sending transaction…* → *Confirming on Polygon… Ns* (con link a la transacción) → *Received 0.01 USDC*.
  - Si la confirmación tarda más de 2 minutos, avisa que va a llegar y deja el link a Polygonscan. Nunca la muestra como fallida por una demora.
  - Al confirmarse, actualiza el saldo.
  - Si se alcanzó el límite, el botón se deshabilita e indica cuándo vuelve a estar disponible.
- **View on Polygonscan**: abre la wallet en `amoy.polygonscan.com`.
- **Last transactions**: los últimos 3 movimientos, con tipo, descripción, estado, monto, antigüedad y link a la transacción. Se actualiza solo mientras haya algo en curso.
  - **Deposit** (+): entra USDC a la wallet. Para un usuario: lo recibido del faucet, las compras con tarjeta y los envíos de otro usuario (*Received from …*).
  - **Transfer** (−): sale USDC de la wallet. Para un usuario: cada retiro a COP (*Sent (sandbox)*, *Processing*, *Failed*…) y cada envío de USDC a otro usuario (*Sent to …*).
  - Para la cuenta admin (tesorería) es al revés: lo que manda el faucet es Transfer, y lo que llega de los retiros es Deposit.
  - Solo muestra movimientos hechos por la app. No incluye transferencias externas, como el faucet de Circle.

**Si el usuario es admin**
- Junto a *Wallet* aparece el label **Admin**, que lleva a `/admin`. El menú del avatar incluye *Admin · Treasury*.
- La tarjeta **Test Faucet** no se muestra y **Send** queda deshabilitado. La tesorería no se fondea a sí misma ni retira; la API también lo rechaza (`403`).

---

## Add funds: compra con tarjeta (vista de usuario)

El usuario toca **Add funds** (a la izquierda de Send), paga con una tarjeta en la pantalla segura de **Coinflow** y recibe USDC en su wallet. Todo en sandbox: tarjetas de prueba (por ejemplo `4242 4242 4242 4242`) y USDC de testnet. Detalle completo en [docs/specs/add-funds.md](docs/specs/add-funds.md).

**Pasos**: monto (10, 25, 50 u otro, mínimo 5) → resumen (*Recibís · Fees · Pagás*, con detalle de fees) → pantalla de pago de Coinflow dentro de la app → estado → recibo PDF.

**La tesorería es intermediaria.** La cuenta sandbox de Coinflow no permite liquidar en la wallet de un tercero (`destinationAuthKey is disabled for this merchant`), así que Coinflow liquida en la tesorería y la app reenvía al usuario:
- Solo reenvía cuando verificó en Coinflow y en la red (2 confirmaciones) que llegó a la tesorería el monto exacto de **esa** compra.
- Un solo reenvío por compra: se reserva con un `UPDATE` condicional en la base, aunque el webhook llegue repetido o se consulte en paralelo.
- El gas del reenvío lo paga la tesorería (POL).

**Estados**: `created` → `processing` | `in_review` → `paid` → `forwarding` → `deposited`; también `failed`, `delayed` (10 min sin depósito), `refunded` y `charged_back`.

**Reglas**: solo usuarios (admin = `403`); máximo 200 USDC por usuario en 24 h; los fees los paga el usuario; la wallet destino la decide el servidor.

**Coinflow**: adaptador en `src/server/onramp/coinflow/` (wrapper HTTP con timeout, reintentos y registro en `logs/coinflow.jsonl`). Flujo en `src/server/purchases/`. Webhook en `/api/webhooks/coinflow` (versión 3, header `Authorization` = `COINFLOW_WEBHOOK_KEY`); si se pierde, la compra se reconcilia consultando a Coinflow. Contrato de la API en [openapi.yaml](openapi.yaml).

---

## Enviar USDC a otro usuario (vista de usuario)

El usuario toca **Send → USDC** y le envía USDC a otra persona **registrada en la app**, escribiendo su **email**. No se aceptan direcciones de wallet ni personas sin cuenta. Detalle completo en [SPEC.md](SPEC.md).

**Pantalla Send**: buscador (*Search a contact or enter an email*; si tiene `@` ofrece *Send USDC to …*), tarjetas **Cash** y **USDC**, y **Recent** con los últimos destinatarios (USDC y Bre-B). **Cash** muestra Colombia (activo) y Mexico (*Soon*).

**Pasos**: email (*Find* → *USDC Wallet user* / no registrado / propio / cuenta admin) → monto (saldo, *Max*, mínimo y cupo diario) → revisión (fee 0, gas a cargo de la app) → *Confirm transfer* de Privy → *Processing…* → éxito con recibo, o falla con *"No funds left your wallet"*. Si tarda más de 2 minutos, avisa que va a llegar; nunca se marca fallido por demora.

**Cómo se mueve el dinero**: igual que el depósito del retiro (EIP-3009). El servidor busca la wallet de Privy del destinatario por email y arma la autorización (desde la wallet del emisor, hacia la del destinatario, monto exacto, 15 minutos). El usuario firma y la **tesorería la envía pagando el gas**. Los USDC van directo de wallet a wallet.

**Reglas**:
- Mínimo **1 USDC** y máximo **500 USDC por usuario en 24 h** (`TRANSFER_MIN_USDC`, `TRANSFER_MAX_USDC_PER_DAY`; `/admin` los muestra). El chequeo y la reserva van en una transacción con lock por usuario.
- La cuenta admin no envía (`403`) ni recibe. No se puede enviar a uno mismo.
- Un doble toque o un reintento devuelve el mismo envío (clave de idempotencia). El hash se guarda antes de transmitir.
- Un envío que no aparece en la red se marca fallido recién cuando su autorización venció y el contrato confirma que no se usó (`authorizationState`): así nunca se habilita un pago doble.
- Quien recibe lo ve solo dentro de la app (*Received from …*); no hay avisos por email.

**Estados**: `created` (esperando firma) → `pending` (transmitido) → `confirmed` | `failed`.

Código en `src/server/transfers/` y `src/components/send*.tsx`. Contrato en [openapi.yaml](openapi.yaml).

---

## Retiro a COP (vista de usuario)

El usuario toca **Send → Cash → Colombia**, convierte USDC en pesos colombianos y los envía a una llave **Bre-B**. Hoy funciona con el **simulador de Mural**: no se entregan pesos reales.

**Pasos en la pantalla** (pantalla completa, con la acción principal siempre abajo)
1. **Monto y destinatario**:
   - Monto grande en USDC, con botón *Max*.
   - Llave Bre-B. Al verificarla muestra el **titular** como destinatario.
   - **No pide datos del destinatario** (ni nombre ni dirección): con Bre-B la llave identifica a quién se le paga.
   - Botón **Continue**.
2. **Revisión**: COP estimados, comisiones, tasa y aviso de que la tasa final se fija al ejecutar. El gas lo cubre la app. Botón **Confirm & send**.
3. **Confirmación**: Privy muestra *Confirm transfer* con el monto y el destinatario, y el botón *Confirm & send*. Por debajo, el usuario firma una **autorización de transferencia**, sin gas ni POL.
4. **En curso**: solo el estado arriba (anillo animado, monto en COP, destinatario y barra con el paso actual) y la **línea de tiempo**: *Payout created* → *USDC sent* → *Deposit confirmed on Polygon* → *Converted to COP* → *Sent via Bre-B*.
5. **Éxito**: check verde animado, el **recibo** (monto, lo que recibe el destinatario, tasa, comisiones, gas, llave, transacción con *Copy* y fecha) y **Download receipt**, que descarga un **comprobante PDF**.
6. **Falla**: ícono rojo, motivo (y *"No funds left your wallet"* si corresponde) y la línea de tiempo marcando el paso donde se cortó.

Mientras el servidor trabaja (cotizar, preparar o enviar la transferencia), se muestra una pantalla completa **Processing…** con el detalle del paso. No aparece mientras está abierta la ventana de confirmación de Privy.

**Cómo se mueve el dinero**
- USDC de Circle implementa **EIP-3009** (`transferWithAuthorization`). El servidor arma la autorización (desde la wallet del usuario, hacia la dirección de depósito del proveedor, por el monto exacto, válida 15 minutos y con un nonce único).
- El usuario la firma. El servidor verifica la firma y la **tesorería la envía a la red pagando el gas**. El contrato vuelve a verificar la firma, así que nadie puede cambiar el destino ni el monto, y la misma firma no se puede usar dos veces.
- En el simulador, la dirección de depósito es la **tesorería**: los USDC de prueba vuelven a ella. Cuando el depósito se confirma on-chain, se acredita en la cuenta simulada.

**Estados de un retiro**

`quoted` → `payout_created` → `awaiting_deposit` → `deposit_confirmed` → `executed_pending` → `completed` | `failed`

- **El payout se crea antes del depósito.** Si el proveedor lo rechaza (términos, documentación, monto mínimo o datos del destinatario), el usuario todavía no movió fondos.
- El depósito se rastrea por hash, igual que el faucet. Se da por acreditado cuando el saldo del proveedor **subió** al menos el monto respecto de antes del envío (no "saldo ≥ monto", porque el sandbox regala 100 USDC).
- El payout se ejecuta en modo flexible: se ejecuta aunque la tasa haya cambiado.
- Con `PENDING_IS_SUCCESS=true` (default, solo testnet), un pago fiat `pending` se muestra como **Sent (sandbox)**.
- `on_hold` y *refund in progress* siguen en `executed_pending` con un aviso. `refunded`, `failed` y `canceled` pasan a `failed` con el motivo.
- Si algo falla **después** del depósito, el motivo indica que el depósito se recibió y requiere reembolso manual.
- Los estados avanzan cada vez que se consulta el retiro. Las consultas simultáneas no ejecutan el payout dos veces.

**Datos del destinatario**: la API de Mural exige nombre, apellido y `physicalAddress` en todo destinatario individual, también en Bre-B. Como la app no los pide:
- **Nombre y apellido** salen del **titular registrado** que devuelve la validación de la llave Bre-B (`recipientFromHolder` en `withdrawals/flow.ts`). La primera palabra es el nombre y el resto el apellido. Nunca se toman del cliente.
- **Dirección**: el adaptador manda una genérica en Colombia (`DEFAULT_RECIPIENT_ADDRESS` en `mural/mapping.ts`).
- Falta confirmar con Mural si acepta ambos.

**Validaciones antes de mover fondos**: monto positivo con 2 decimales como máximo, llave existente, cotización disponible, monto mínimo del proveedor y saldo on-chain suficiente.

---

## Vista admin de tesorería (`/admin`)

Accesible solo para emails en `ADMIN_EMAILS`. Cualquier otro usuario ve *"Your account is not in ADMIN_EMAILS"*, y la API responde `403`.

- **Estado de la tesorería**: indica si la clave configurada corresponde a la wallet del admin. Si no corresponde, muestra los pasos y el botón **Export admin wallet key**.
- **Treasury wallet**:
  - Dirección completa, con **Copy** y link a Polygonscan.
  - Saldo de **USDC**, con una estimación de cuántos envíos alcanzan.
  - Saldo de **POL**, con un aviso *Low gas* por debajo de 0.05 POL.
  - Botones para recargar: [Circle faucet](https://faucet.circle.com) para USDC y [Polygon faucet](https://faucet.polygon.technology) para POL (este último pide login con GitHub).
  - **Refresh** para volver a leer los datos.
- **Faucet**: configuración vigente (monto por envío, máximo por usuario cada 24 h y segundos mínimos entre pedidos) y botón **Pause / Resume faucet**.
- **USDC transfers**: límites vigentes de envío entre usuarios (mínimo y máximo cada 24 h), solo lectura. Se cambian con variables de entorno.
- **Activity**: USDC enviados en las últimas 24 h y en total, cantidad de transferencias y de usuarios.
- **Recent transfers**: las últimas 50, con fecha, email y wallet, monto, estado y link a la transacción. Los estados son:
  - `pending`: transmitida, esperando confirmación.
  - `confirmed`: confirmada en la red.
  - `failed`: rechazada, revertida o no apareció en la red en 10 minutos.

---

## Reglas del faucet

| Regla | Valor actual | Variable |
|---|---|---|
| Monto por envío | 0.01 USDC | `FAUCET_DRIP_USDC` |
| Máximo por usuario | 1 USDC en las **últimas 24 h** (ventana móvil) | `FAUCET_MAX_USDC_PER_DAY` |
| Tiempo mínimo entre pedidos | 10 s | `FAUCET_MIN_SECONDS_BETWEEN` |

- Los admins no pueden usar el faucet: la API responde `403`.
- Si el faucet está pausado, responde `503`.
- Si la tesorería no tiene USDC suficiente o no tiene POL, responde `503` (*The faucet is out of funds*).
- Los envíos `pending` cuentan para el límite; los `failed` no.
- **Cada envío se rastrea por su hash.** El servidor firma la transacción, calcula el hash y lo guarda **antes** de transmitirla. Si el RPC tarda o se corta, el envío queda `pending` (no `failed`) y se verifica contra la red cada vez que se consulta `/api/faucet` o `/api/admin`.
- Solo se marca `failed` si la red la rechazó con certeza, si se revirtió o si no apareció en 10 minutos.
- Los envíos de la tesorería salen de a uno, para que cada uno use el nonce siguiente.
- La conexión a Amoy usa varios RPC públicos con *fallback* (publicnode, drpc, tenderly). Si `NEXT_PUBLIC_AMOY_RPC_URL` está definida, va primero.
- El límite se chequea y el envío se reserva en una misma transacción de base de datos. Así, dos pedidos simultáneos no pueden superar el máximo.

---

## Seguridad

- **Cada llamada a la API valida el access token de Privy** en el servidor.
- El destino de cada envío es la wallet que **Privy tiene registrada** para el usuario, nunca una dirección enviada por el navegador.
- El rol admin se decide en el servidor comparando el email del usuario con `ADMIN_EMAILS`. Ocultar botones en la interfaz no es la protección.
- La clave de la tesorería y el App Secret de Privy solo existen en el servidor (`.env.local`). Las variables con prefijo `NEXT_PUBLIC_` llegan al navegador; por eso **ningún secreto lleva ese prefijo**.
- `.env.local` y `data/` están en `.gitignore`.

---

## Arquitectura

**Stack**: Next.js 16 (App Router) · React 19 · Tailwind CSS 4 · Privy (`@privy-io/react-auth` en el cliente, `@privy-io/node` en el servidor) · viem · **Postgres** (`pg`, migraciones SQL propias) · Vitest.

```
src/
├── app/
│   ├── page.tsx              Vista de usuario (renderiza WalletApp)
│   ├── admin/page.tsx        Vista admin (renderiza AdminApp)
│   ├── providers.tsx         PrivyProvider: login email, wallet embebida, Polygon Amoy
│   ├── layout.tsx            Fuentes (Geist, JetBrains Mono) y layout base
│   └── api/
│       ├── faucet/route.ts   GET estado del faucet · POST pedir un drip
│       └── admin/route.ts    GET datos de tesorería · PATCH pausar/reanudar
├── components/
│   ├── wallet-app.tsx        UI de usuario (login, wallet, faucet)
│   ├── send.tsx              Pantalla Send: elegir Cash o USDC, buscador y recientes
│   ├── send-usdc.tsx         Envío de USDC a otro usuario por email (email, monto, revisión, estado)
│   ├── sheet.tsx             Marco común de las pantallas completas de los flujos
│   ├── cash-out.tsx          UI de retiro a COP (Send → Cash → Colombia: formulario, revisión, progreso)
│   └── admin-app.tsx         UI de admin (tesorería, faucet, historial)
├── lib/
│   ├── usdc.ts               Lectura de saldo USDC y espera de transacciones (cliente)
│   ├── rpc.ts                Transporte con fallback entre RPC públicos de Amoy
│   └── api.ts                fetch autenticado con el token de Privy
└── server/                   Solo servidor (`server-only`)
    ├── auth.ts               Verifica el token, obtiene email y wallet, rol admin
    ├── config.ts             Variables de entorno y reglas del faucet
    ├── db.ts                 Postgres: pool, transacciones, locks entre instancias, faucet y pausa
    ├── treasury.ts           Saldos de la tesorería y envío de USDC (firma, hash, transmisión)
    ├── reconcile.ts          Verifica en la red los envíos `pending` y actualiza su estado
    ├── activity.ts           Arma "Last transactions" a partir del faucet, las compras, los retiros y los envíos
    ├── transfers/            Envíos de USDC entre usuarios: búsqueda por email, límites, EIP-3009, reconciliación
    ├── offramp/              Adaptador de Mural Pay (ver sección Offramp)
    └── withdrawals/          Retiros a COP: estados, depósito EIP-3009, orquestación, tabla y comprobante PDF (receipt.ts)
    └── http.ts               Respuestas de error
scripts/create-treasury.mjs   Genera una wallet de tesorería nueva (no se usa: la tesorería es la wallet admin)
design/stitch/                Diseño original exportado de Stitch (HTML, captura y design system)
db/migrations/                Esquema SQL (se aplica en orden con scripts/migrate.mjs)
scripts/migrate.mjs           Aplica migraciones pendientes (corre solo en `npm run dev` y `npm start`)
```

### API

Todas las rutas requieren el header `Authorization: Bearer <access token de Privy>`.

| Método | Ruta | Quién | Qué hace |
|---|---|---|---|
| `GET` | `/api/faucet` | Usuario | Estado: `isAdmin`, `paused`, monto, máximo, usado y restante en 24 h, próximo horario disponible |
| `POST` | `/api/faucet` | Usuario no admin | Envía un drip. Devuelve `txHash`, `amount` y `state` (`broadcast` o `unknown`; en ambos casos hay que esperar la confirmación por hash), o un error (`403`, `409`, `429`, `502`, `503`) |
| `GET` | `/api/admin` | Admin | Tesorería (dirección, saldos, si coincide con la wallet admin), configuración, estadísticas y últimos 50 envíos |
| `PATCH` | `/api/admin` | Admin | Body `{ "paused": boolean }` |
| `GET` | `/api/activity?limit=3` | Usuario | Últimos movimientos (Deposit / Transfer) desde el punto de vista de la wallet |
| `POST` | `/api/withdrawals/validate-key` | Usuario no admin | Body `{ keyValue }`. Devuelve si existe y el titular |
| `POST` | `/api/withdrawals/quote` | Usuario no admin | Body `{ amountUsdc }`. Cotización estimada Bre-B |
| `POST` | `/api/withdrawals` | Usuario no admin | Body `{ amountUsdc, keyValue }`. Inicia un retiro: valida, cotiza y crea el payout. Devuelve el retiro y la autorización a firmar (`typedData`) |
| `GET` | `/api/withdrawals` | Usuario no admin | Últimos 20 retiros del usuario (los activos se actualizan) |
| `GET` | `/api/withdrawals/[id]` | Dueño del retiro | Estado del retiro (se actualiza contra la red y el proveedor) |
| `GET` | `/api/withdrawals/[id]/receipt` | Dueño del retiro | Comprobante PDF. Solo para retiros completados (`409` si no) |
| `POST` | `/api/withdrawals/[id]/deposit` | Dueño del retiro | Body `{ signature }`. Verifica la firma y envía el depósito |
| `GET` | `/api/send/recents` | Usuario no admin | Últimos destinatarios (USDC y Bre-B), sin repetir |
| `POST` | `/api/transfers/lookup` | Usuario no admin | Body `{ email }`. Si es un usuario registrado (`found`, `not_found`, `self`, `cannot_receive`). No devuelve su wallet |
| `GET` | `/api/transfers/limits` | Usuario no admin | Mínimo, máximo de 24 h, usado y restante |
| `POST` | `/api/transfers` | Usuario no admin | Body `{ email, amountUsdc, idempotencyKey }`. Inicia un envío y devuelve la autorización a firmar |
| `GET` | `/api/transfers/[id]` | Emisor | Estado del envío (se actualiza contra la red) |
| `POST` | `/api/transfers/[id]/submit` | Emisor | Body `{ signature }`. Verifica la firma y la tesorería transmite el envío |

---

## Configuración (`.env.local`)

Ver [`.env.example`](.env.example).

| Variable | Pública | Descripción |
|---|---|---|
| `NEXT_PUBLIC_PRIVY_APP_ID` | Sí | App ID de Privy |
| `NEXT_PUBLIC_AMOY_RPC_URL` | Sí | Opcional. RPC de Amoy; si está vacío usa el público |
| `PRIVY_APP_SECRET` | **No** | App Secret de Privy, para verificar tokens y consultar usuarios |
| `ADMIN_EMAILS` | No | Emails admin, separados por coma |
| `TREASURY_PRIVATE_KEY` | **No** | Clave de la wallet admin/tesorería. Acepta el formato con o sin `0x` |
| `FAUCET_DRIP_USDC` | No | Monto por envío (default `0.01`) |
| `FAUCET_MAX_USDC_PER_DAY` | No | Máximo por usuario cada 24 h (default `1`) |
| `FAUCET_MIN_SECONDS_BETWEEN` | No | Segundos mínimos entre pedidos (default `10`) |
| `TRANSFER_MIN_USDC` | No | Envío de USDC entre usuarios: mínimo por envío, hasta 2 decimales (default `1`) |
| `TRANSFER_MAX_USDC_PER_DAY` | No | Envío de USDC entre usuarios: máximo por usuario en las últimas 24 h (default `500`) |
| `OFFRAMP_PROVIDER` | No | `simulated` (default). `mural` todavía no está implementado |
| `PENDING_IS_SUCCESS` | No | Solo testnet. Muestra el pago fiat `pending` como *Sent (sandbox)* (default `true`) |
| `SIM_DEPOSIT_ADDRESS` | No | Dirección de depósito simulada. Vacía = la tesorería |
| `SIM_*`, `MURAL_BLOCKCHAIN` | No | Configuración del simulador (ver `.env.example`) |
| `COINFLOW_ENV` | No | `sandbox` (default) o `production` |
| `COINFLOW_MERCHANT_ID` | No | Merchant ID de Coinflow |
| `COINFLOW_API_KEY` | **No** | API key de Coinflow |
| `COINFLOW_WEBHOOK_KEY` | **No** | Clave de validación de webhooks de Coinflow |

En Privy (dashboard.privy.io): el método de login **Email** está activado.

---

## Cómo levantarlo

Requiere **Node 20 o superior** (el proyecto se usa con Node 26) y **Postgres**.

```bash
brew install postgresql@17 && brew services start postgresql@17   # Postgres local (una vez)
/opt/homebrew/opt/postgresql@17/bin/createdb offramp_dev            # base de desarrollo
/opt/homebrew/opt/postgresql@17/bin/createdb offramp_test           # base de tests
npm install
cp .env.example .env.local   # completar; DATABASE_URL=postgres://localhost:5432/offramp_dev
npm run dev                  # aplica migraciones y levanta http://localhost:3000
```

Otros comandos: `npm run build`, `npm run lint`, `npm test` y `npm run db:migrate`.

### Base de datos
- **Postgres** en todos los entornos: local en desarrollo y tests, administrado (Railway) al publicar. Solo cambia `DATABASE_URL`.
- **Migraciones**: archivos SQL en `db/migrations/`, aplicados en orden y una sola vez cada uno (tabla `schema_migrations`). `npm run dev` y `npm start` las aplican antes de arrancar. Para cambiar el esquema se agrega un archivo nuevo (`002_...sql`); nunca se edita uno ya aplicado.
- **Tablas**: `drips` (faucet), `settings` (pausa), `withdrawals` (retiros; el detalle en JSONB), `purchases` y `coinflow_webhook_events` (Add funds), `transfers` (envíos de USDC entre usuarios) y `sim_mural_kv` (simulador).
- **Varias instancias**: lo que antes vivía en memoria ahora usa **advisory locks de Postgres**, así funciona con más de una instancia. Eso incluye el límite del faucet por usuario, la cola de envíos de la tesorería (nonce) y el avance de cada retiro.
- **Tests**: usan una base aparte (`offramp_test`, o `TEST_DATABASE_URL`) que se migra y se vacía antes de cada corrida. Nunca tocan la de desarrollo.

### Recargar la tesorería
1. Entrar a `/admin` con la cuenta admin y copiar la dirección de la tesorería.
2. Pedir **USDC** en [faucet.circle.com](https://faucet.circle.com) (red Polygon Amoy; 20 USDC cada 2 h por dirección).
3. Pedir **POL** en [faucet.polygon.technology](https://faucet.polygon.technology) (red Amoy).

---

## Offramp USDC → COP (adaptador simulado de Mural Pay)

Capa de servidor para vender USDC y pagar en pesos colombianos por **Bre-B** (llave) o **ACH** (cuenta bancaria) usando Mural Pay. Mientras no hay acceso al sandbox de Mural, funciona con un **simulador**. La pantalla de retiro usa esta capa, por ahora solo con Bre-B.

### Cómo está armado
```
src/server/offramp/
├── types.ts           Tipos de la app (OffRampProvider, Quote, PayoutRequest, estados propios)
├── errors.ts          Errores de la app (QuoteExpiredError, AgreementRequiredError, …)
├── amounts.ts         Montos sin floats: centavos (2 dec.) y unidades on-chain (6 dec.)
├── factory.ts         Elige el proveedor según OFFRAMP_PROVIDER
├── index.ts           getOffRampProvider() para usar desde la app
└── mural/             Lo ÚNICO que conoce nombres y formatos de Mural
    ├── wire.ts        Formatos de la API de Mural (según su OpenAPI público)
    ├── api.ts         Interfaz de los endpoints usados + nombres de errores
    ├── mapping.ts     Traducción Mural ↔ tipos de la app
    ├── provider.ts    MuralOffRampProvider (sirve igual para el simulador y para HTTP real)
    └── simulated/     SimulatedMuralApi: imita el sandbox de Mural
```

`OffRampProvider` ofrece: `validateRecipientKey` (Bre-B, devuelve el titular), `listBanks` (ACH), `getQuote`, `getAccount`, `createPayout`, `executePayout` y `getPayout`. El simulador agrega `simulateDeposit`.

### Comportamiento del simulador
Replica el sandbox de Mural y no "mejora" su comportamiento:
- La cuenta arranca con **100 USDC**.
- `createPayout` deja el pedido en *esperando ejecución* y el pago fiat en *creado*.
- `executePayout` descuenta el monto y pasa el pedido a *pendiente*. Después de `SIM_PENDING_DELAY_MS`, el pedido queda *ejecutado* y el pago fiat **pendiente para siempre**, porque el sandbox real no entrega fondos.
- Los estados avanzan calculándolos con timestamps al consultar, sin timers.
- **Idempotencia**: la misma clave con el mismo pedido devuelve el mismo payout; con otro pedido, da error.
- El id de la transferencia de la app se guarda en el `memo`.
- El estado se guarda en Postgres (tabla `sim_mural_kv`). En los tests se guarda en memoria.

**Llaves Bre-B para forzar resultados**

| Llave | Resultado |
|---|---|
| `@sim-invalid` | La llave no es válida |
| `@sim-fail` | El pago fiat termina `failed` |
| `@sim-refund` | Pasa a reembolso en curso, luego reembolsado, y los USDC vuelven a la cuenta |
| `@sim-hold` | El pago fiat queda retenido (`on_hold`) |
| `@sim-complete` | El pago fiat se completa. **No es real**: solo sirve para probar pantallas |

**Escenarios con `SIM_SCENARIO`**

| Valor | Resultado |
|---|---|
| `quote_error` | La cotización devuelve un error (*temporarily unavailable*) |
| `quote_expired` | Ejecutar en modo estricto lanza `QuoteExpiredError`; en modo flexible ejecuta con la tasa nueva |
| `tos_required` | Crear el payout lanza `AgreementRequiredError` |
| `supporting_details` | Crear el payout exige propósito y documento; reenviado con ellos, funciona |

Los valores inventados (tasa, comisiones, mínimo, vencimiento de la cotización y nombres de algunos errores) están marcados `// UNVERIFIED` en el código y se configuran con las variables `SIM_*` (ver `.env.example`).

### Tests
```bash
npm test
```
- `tests/amounts.test.ts`: conversiones de montos.
- `tests/offramp.contract.test.ts`: contrato que debe cumplir **cualquier** proveedor. Corre contra el simulador y está pensado para correr contra Mural real con `OFFRAMP_PROVIDER=mural`.
- `tests/simulated.scenarios.test.ts`: escenarios y llaves del simulador.
- `tests/mural.mapping.test.ts`: forma del pedido enviado a Mural, y que ningún nombre de Mural aparezca fuera de `src/server/offramp/mural/`.
- `tests/withdrawals.flow.test.ts`: flujo de retiro completo con el simulador, una base en memoria y una red falsa, con firmas EIP-3009 reales.
- `tests/withdrawals.status.test.ts`: traducción de estados del payout a estados del retiro.
- `tests/transfers.flow.test.ts`, `tests/transfers.http.test.ts`, `tests/transfers.config.test.ts` y `tests/admin.transfers.test.ts`: envío de USDC entre usuarios (búsqueda, límites, idempotencia, firmas EIP-3009 reales, reconciliación, movimientos y rutas).
- `tests/receipt.test.ts`: el comprobante PDF es válido, tiene una página y conserva acentos y ñ. Con `RECEIPT_OUT=/ruta/archivo.pdf` guarda una muestra.
- `tests/live/eip3009.live.test.ts`: **en vivo contra Amoy**, solo con `LIVE=1 npx vitest run tests/live`. Fondea una wallet descartable con 0.01 USDC, deposita con una autorización firmada y verifica que reusarla falla. Gasta gas de la tesorería.

---

## Limitaciones actuales

- *Last transactions* solo muestra movimientos hechos por la app: el RPC público de Amoy no permite consultar eventos de transferencia.
- La clave de la tesorería vive en `.env.local`. Es aceptable solo porque es testnet.
- El retiro a COP solo funciona con el simulador: `OFFRAMP_PROVIDER=mural` todavía no está implementado y no se entregan pesos reales.
- El retiro solo ofrece Bre-B en la pantalla. ACH está en el adaptador pero no en la UI.
- Si un retiro falla después del depósito, el reembolso al usuario es manual.
- `/admin` no muestra los retiros ni los envíos de USDC entre usuarios; los límites de envío se ven pero no se editan ahí.
- Enviar USDC solo funciona entre usuarios registrados (por email): no hay envío a direcciones externas ni invitaciones.

## Preguntas pendientes para Mural

Se responden cuando haya acceso al sandbox. Todo lo inventado está marcado `// UNVERIFIED` en el código.

- ¿Exige nombre, apellido y dirección del destinatario en payouts Bre-B? ¿Acepta el nombre separado a partir del titular y la dirección genérica?
- ¿Detecta depósitos USDC reales enviados en Amoy a la dirección de la Account, o solo funcionan los fondos simulados?
- Valor de `blockchain` para Amoy (el enum solo tiene `POLYGON`).
- Monto mínimo, comisiones reales y si la cotización tiene vencimiento.
- Nombres y forma de los errores de fondos insuficientes, monto mínimo, documentación de respaldo e idempotencia.
- Cuándo pasa el pedido de `PENDING` a `EXECUTED`.
