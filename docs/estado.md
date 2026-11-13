# Estado del proyecto y pendientes

Última actualización: 2026-11-13. Leer esto al empezar una sesión nueva.

## Qué hay hoy (online)
- **URL:** https://usdcwallet-testnet.up.railway.app (Railway, rama `main`; cada push a `main` se publica solo y aplica las migraciones de `db/migrations/` al arrancar).
- **Repo:** https://github.com/damiansandler/usdc_wallet (privado).
- **Red:** Polygon Amoy (testnet), USDC de Circle `0x41E94Eb019C0762f9Bfcf9Fb1E58725BfB0e7582`.
- **App solo en inglés** (UI, errores, recibos). Comentarios y docs en español.

| Funcionalidad | Estado |
|---|---|
| Ingreso con email + código (Privy, sin su ventana), pantalla dividida | ✅ |
| Home de escritorio: menú lateral (Home, Transactions), saldo con Deposit / Send / Receive, Last transactions + View all | ✅ |
| Manage wallet (dirección, Copy, Polygonscan, test faucet) desde el menú de cuenta o Receive | ✅ |
| Transactions (`/transactions`, hasta 50 movimientos) | ✅ |
| **Add funds / Deposit**: compra de USDC con tarjeta vía Coinflow (ver `docs/specs/add-funds.md`) | ✅ probado en sandbox de punta a punta |
| **Send**: pantalla para elegir **Cash** o **USDC** (ver `SPEC.md`) | ✅ en la rama `build/send-usdc`; falta probar con login real |
| **Send → Cash → Colombia**: retiro a COP por Bre-B con Mural **simulado** | ✅ (Mural real nunca probado) |
| **Send → USDC**: envío a otro usuario registrado por email (gas a cargo de la tesorería, mín. 1 / máx. 500 USDC en 24 h) | ✅ en la rama `build/send-usdc`; falta probar con login real en Amoy |
| Faucet de prueba (0.01 USDC, máx. 1/día) y `/admin` de tesorería | ✅ |
| Flujos Send y Add funds anchos en escritorio (columna de 600px, menú lateral visible) | ✅ |

## Cómo se trabaja
- Abrir Claude Code **desde esta carpeta** (`offramp-usdc`), no desde `Applications`: así cargan `CLAUDE.md` y los comandos.
- Ciclo: `/spec` → "aprobado" → `/build` → probar → `/debug` si falla → `/deploy`.
- `SPEC.md` hoy es la spec de **Send con opciones y envío de USDC por email**. Las specs anteriores (y sus tareas y decisiones) están en `docs/specs/`. Al empezar una spec nueva, mover la actual a `docs/specs/send-usdc.md`.
- El PM (Damian) no es programador: explicar en lenguaje llano y en español.

## Cuentas y configuración (los valores secretos NO van acá)
- **Privy:** app `usdcwallet` en modo desarrollo. *Allowed origins*: la URL de Railway y `http://localhost:3010` (si falta uno, el login falla con "Origin not allowed").
- **Railway:** proyecto con dos servicios, `usdc_wallet` y `Postgres`. `DATABASE_URL=${{Postgres.DATABASE_URL}}`. Las demás variables son las de `.env.example`.
- **Coinflow sandbox:** API key, merchant ID y clave del webhook cargados en `.env.local` y en Railway. Detalles y aprendizajes en `docs/proveedores/coinflow.md`.
- **Tesorería / admin:** la wallet de Privy de la cuenta admin (`0x64Aa32E78CaAa86B6154dB5895C6465c38CFeDD5`). Necesita POL para gas.
- Dev local: `npm run dev -- -p 3010` (Postgres local, bases `offramp_dev` y `offramp_test`).

## Pendientes

### Próximo (definido por el PM)
- **"Send paga con tarjeta":** si al hacer Send no alcanza el saldo, pagar la diferencia con tarjeta. Quedó fuera de alcance de Add funds; arrancar con `/spec`.
- **Enviar a México**: no existe todavía (aparece como *Soon* en Send → Cash); falta definir proveedor y método.
- **Send → USDC, pendientes:** editar los límites desde `/admin` (hoy solo se ven), avisos por email a quien recibe, invitar a quien no tiene cuenta, enviar a direcciones externas (decidido: no por ahora).

Visión de producto, actores, reglas y preguntas abiertas: `docs/negocio.md`.

### Producto / UX
- Mínimo de compra: hoy 5 USDC. A $10 los fees son ~8–13%; evaluar subir el mínimo o el primer atajo a 25.
- `/admin` no muestra las compras, los retiros ni los envíos de USDC entre usuarios.
- `.env.example` no tiene `TRANSFER_MIN_USDC` ni `TRANSFER_MAX_USDC_PER_DAY` (los permisos del proyecto no dejan que Claude edite archivos `.env*`): agregarlas a mano (defaults 1 y 500).
- El webhook no reconoce *Card Payment Voided* (la app igual se entera consultando a Coinflow).

### Antes de producción (plata real)
- **Tesorería:** hoy es una clave exportada en una variable de entorno. Pasar a wallet de servidor con reglas o custodia.
- **Coinflow:** pedir el envío directo a la wallet del usuario (`destinationAuthKey`) para que la tesorería no intermedie (riesgo regulatorio de custodia / transmisión de dinero); instalar el componente antifraude (`CoinflowPurchaseProtection`, ver `DECISIONS.md`); KYC del usuario y datos AFT; 3DS.
- **Empresa y regulación:** KYB en Coinflow (¿aceptan empresa uruguaya o hace falta LLC en EE.UU.?), registro MSB / licencias MTL según el modelo, términos y política de privacidad. Consultar con abogado fintech.
- **Precio de Coinflow:** negociar contrato propio (IC++ con markup, protección contra contracargos, sin o con bajo mínimo mensual al arrancar).
- **Privy:** pasar a producción, MFA en la cuenta, dominio propio.
- **Red:** migrar de Amoy a Polygon mainnet (USDC `0x3c499c542cef5e3811e1192ce70d8cc03d5c3359`).
- **Mural real:** probar el sandbox; responder las preguntas abiertas del README.

### Deuda con las reglas del template
- `openapi.yaml` documenta Add funds y Send → USDC; faltan faucet, admin (salvo los límites de envío), actividad y retiros.
- Registro en `logs/` solo existe para Coinflow; falta para Mural cuando sea real.
- Nombre de la app: provisorio ("USDC Wallet"), se cambia en `src/lib/brand.ts`.
