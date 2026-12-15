import { cardDeps } from '@/server/cards/deps';
import { bad, handleError, requireCardUser, toPublicPayment } from '@/server/cards/http';
import { jsonBody } from '@/server/http';
import { listCardPayments, startPayment } from '@/server/cards/payments';

/** Card activity (test payments and refunds). */
export async function GET(request: Request) {
  try {
    const user = await requireCardUser(request);
    return Response.json({ payments: (await listCardPayments(user, cardDeps())).map(toPublicPayment) });
  } catch (e) {
    return handleError(e);
  }
}

/**
 * Starts a test payment (testnet only) and returns the authorization to sign. The destination (the treasury)
 * is decided by the server. Body: { merchant, amountUsdc, idempotencyKey }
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
