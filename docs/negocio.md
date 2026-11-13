# Negocio

Última actualización: 2026-11-13.

## Qué es el producto
Una **wallet de USDC** que permite **cargar fondos pagando con tarjeta** y **enviar** esos
dólares digitales:
- a **otro usuario de la app**, por email (USDC);
- a **Colombia** (pesos por Bre-B, hecho con el proveedor simulado);
- a **México** (pendiente).

Hoy funciona en testnet (Polygon Amoy): sin plata real.

## Para quién es
- **Ahora:** personas en **Estados Unidos**.
- **Después:** cualquier persona de un **país no sancionado**.

## Modelo de negocio
Por ahora **no se busca ganar plata**: la app no cobra fees propios. El usuario paga solo los
costos de los proveedores (por ejemplo, los fees de la tarjeta de Coinflow), que se le
muestran antes de pagar.

## Actores
| Actor | Qué hace |
|---|---|
| **Usuario** | Se registra con su email, carga fondos con tarjeta y envía USDC o pesos |
| **Destinatario** | Recibe pesos colombianos por Bre-B (después: mexicanos, o USDC en otra wallet) |
| **Tesorería** | Wallet de la app (la cuenta admin). Hoy recibe el USDC que liquida Coinflow y se lo reenvía al usuario; también da el USDC de prueba del faucet |
| **Privy** | Login por email y wallet embebida de cada usuario |
| **Coinflow** | Cobra la tarjeta y liquida USDC (onramp) |
| **Mural Pay** | Convierte USDC a pesos y paga por Bre-B (offramp). Hoy simulado |
| **Bre-B** | Sistema de pagos inmediatos de Colombia; la llave identifica al destinatario |
| **Polygon** | La red donde viven el USDC y las wallets |

## Flujos de punta a punta

### Cargar fondos con tarjeta (Add funds / Deposit)
1. El usuario elige cuánto USDC quiere recibir y ve los fees y el total a pagar.
2. Paga con tarjeta en la pantalla segura de Coinflow, dentro de la app.
3. Coinflow cobra la tarjeta y liquida el USDC en la tesorería.
4. La app verifica en Coinflow y en la red que llegó el monto exacto de esa compra.
5. La tesorería le reenvía el USDC al usuario (una sola vez) y la compra queda depositada, con recibo.

### Enviar a Colombia (Send)
1. El usuario ingresa el monto en USDC y la llave Bre-B del destinatario; la app muestra el titular.
2. Ve la cotización: pesos estimados, tasa y fees.
3. Confirma con una firma (sin gas: la app paga el gas).
4. El USDC sale de su wallet hacia el proveedor de pagos; el proveedor convierte a pesos y paga por Bre-B.
5. El usuario ve el avance y, al terminar, el recibo.

### Enviar USDC a otro usuario (Send → USDC)
1. El usuario toca Send → USDC y escribe el email del destinatario; la app confirma que tiene cuenta.
2. Elige el monto (mínimo 1 USDC, máximo 500 USDC por usuario en 24 h) y revisa: sin comisión, el gas lo paga la app.
3. Confirma con una firma; la tesorería envía la transacción y los USDC van directo a la wallet del destinatario.
4. El destinatario lo ve en sus movimientos como *Received from …* (sin aviso por email).

Solo entre usuarios registrados: no se aceptan direcciones de wallet ni personas sin cuenta.

### Enviar a México (pendiente)
Por definir con `/spec` (proveedor y método de pago local a confirmar).

## Reglas de negocio
- **Carga con tarjeta:** mínimo 5 USDC por compra; máximo 200 USDC por usuario en 24 h.
- **Envío de USDC a otro usuario:** mínimo 1 USDC; máximo 500 USDC por usuario en 24 h (configurables); sin comisión, el gas lo paga la tesorería.
- **Fees:** los paga el usuario y se muestran antes de pagar. La app no agrega comisión propia.
- **Destino:** la wallet del usuario la decide siempre el servidor (la de Privy), nunca el navegador.
- **Cuenta admin (tesorería):** no puede cargar fondos, enviar, recibir envíos de usuarios ni usar el faucet.
- **Faucet de prueba:** 0.01 USDC por pedido, máximo 1 USDC por usuario en 24 h (solo testnet).
- **Montos:** USDC con 6 decimales y pesos en centavos; nunca números con decimales flotantes.
- **Idioma:** la app está solo en inglés.

## Glosario
| Término | Qué significa |
|---|---|
| **USDC** | Dólar digital (stablecoin) emitido por Circle; 1 USDC ≈ 1 USD |
| **Wallet** | Cuenta en la red donde el usuario guarda su USDC |
| **Onramp** | Pasar de dinero tradicional (tarjeta) a USDC |
| **Offramp** | Pasar de USDC a dinero tradicional (pesos) |
| **Liquidación** | Cuando el proveedor entrega el USDC después de cobrar la tarjeta |
| **Payout** | El pago en moneda local al destinatario |
| **Bre-B** | Sistema de pagos inmediatos de Colombia que usa "llaves" (alias, teléfono, email, documento) |
| **Llave Bre-B** | Identificador del destinatario en Bre-B |
| **Testnet / Amoy** | Red de prueba de Polygon: el USDC no tiene valor real |
| **Gas** | Costo de procesar una transacción en la red (se paga en POL) |
| **Contracargo** | Cuando el titular de la tarjeta desconoce un pago ante su banco |
| **KYC / KYB** | Verificación de identidad de una persona / de una empresa |
| **IC++** | Modelo de precio de tarjetas: costo real del banco y la red más un margen del procesador |

## Lo que todavía no está claro
- **México:** qué proveedor y qué método (por ejemplo, SPEI) y qué datos pide del destinatario.
- **Expansión a otros países:** qué países concretos y qué verificación de identidad hace falta.
- **Coinflow en producción:** si habilita el envío directo a la wallet del usuario, si acepta la empresa según dónde esté constituida, y precio final.
- **Mural real:** si acepta los datos del destinatario que mandamos para Bre-B y cómo detecta los depósitos (ver README).
- **Regulación:** qué licencias o registros hacen falta según el modelo (consultar con abogado).
- **Monetización futura:** si más adelante se cobra un fee propio, cuánto y cómo se muestra.
