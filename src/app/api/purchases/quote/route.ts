import { purchaseDeps } from '@/server/purchases/deps';
import { quotePurchase } from '@/server/purchases/flow';
import { handleError, requirePurchaseUser } from '@/server/purchases/http';

/** Cotiza una compra: fees de Coinflow, total a pagar y cupo restante. Body: { amountUsdc } */
export async function POST(request: Request) {
  try {
    const user = await requirePurchaseUser(request);
    const body = ((await request.json().catch(() => null)) ?? {}) as { amountUsdc?: unknown };
    if (typeof body.amountUsdc !== 'string') return Response.json({ error: 'amountUsdc is required' }, { status: 400 });
    return Response.json(await quotePurchase(user, body.amountUsdc, purchaseDeps()));
  } catch (e) {
    return handleError(e);
  }
}
