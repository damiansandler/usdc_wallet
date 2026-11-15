import { cardDeps } from '@/server/cards/deps';
import { bad, handleError, jsonBody, requireCardUser, toPublicPayment } from '@/server/cards/http';
import { listCardPayments, startPayment } from '@/server/cards/payments';

/** Movimientos de la tarjeta (pagos de prueba y devoluciones). */
export async function GET(request: Request) {
  try {
    const user = await requireCardUser(request);
    return Response.json({ payments: (await listCardPayments(user, cardDeps())).map(toPublicPayment) });
  } catch (e) {
    return handleError(e);
  }
}

/**
 * Inicia un pago de prueba (solo testnet) y devuelve la autorización a firmar. El destino (la tesorería)
 * lo decide el servidor. Body: { merchant, amountUsdc, idempotencyKey }
 */
export async function POST(request: Request) {
  try {
    const user = await requireCardUser(request);
    const { merchant, amountUsdc, idempotencyKey } = await jsonBody(request);
    if (typeof merchant !== 'string' || typeof amountUsdc !== 'string' || typeof idempotencyKey !== 'string') {
      return bad('merchant, amountUsdc and idempotencyKey are required');
    }
    const { payment, typedData } = await startPayment(user, { merchant, amountUsdc, idempotencyKey }, cardDeps());
    return Response.json({ payment: toPublicPayment(payment), typedData }, { status: 201 });
  } catch (e) {
    return handleError(e);
  }
}
