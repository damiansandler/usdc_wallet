import { purchaseDeps } from '@/server/purchases/deps';
import { listUserPurchases, startPurchase } from '@/server/purchases/flow';
import { handleError, requirePurchaseUser, toPublic } from '@/server/purchases/http';

/** The user's purchases. Open ones are reconciled before responding. */
export async function GET(request: Request) {
  try {
    const user = await requirePurchaseUser(request);
    const list = await listUserPurchases(user, purchaseDeps());
    return Response.json({ purchases: list.map(toPublic) });
  } catch (e) {
    return handleError(e);
  }
}

/**
 * Starts a purchase and returns the Coinflow payment link. Body: { amountUsdc }
 * The server decides the destination wallet: the body does not accept it.
 */
export async function POST(request: Request) {
  try {
    const user = await requirePurchaseUser(request);
    const body = ((await request.json().catch(() => null)) ?? {}) as { amountUsdc?: unknown };
    if (typeof body.amountUsdc !== 'string') return Response.json({ error: 'amountUsdc is required' }, { status: 400 });
    const { purchase, checkoutUrl } = await startPurchase(user, body.amountUsdc, purchaseDeps());
    return Response.json({ purchase: toPublic(purchase), checkoutUrl }, { status: 201 });
  } catch (e) {
    return handleError(e);
  }
}
