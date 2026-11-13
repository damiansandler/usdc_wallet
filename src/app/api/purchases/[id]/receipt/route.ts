import { purchaseDeps } from '@/server/purchases/deps';
import { getUserPurchase, PurchaseError } from '@/server/purchases/flow';
import { handleError, requirePurchaseUser } from '@/server/purchases/http';
import { buildPurchaseReceiptPdf } from '@/server/purchases/receipt';

/** Recibo PDF de una compra depositada (solo su dueño). */
export async function GET(request: Request, ctx: RouteContext<'/api/purchases/[id]/receipt'>) {
  try {
    const user = await requirePurchaseUser(request);
    const { id } = await ctx.params;
    const p = await getUserPurchase(user, id, purchaseDeps());
    if (p.status !== 'deposited') {
      throw new PurchaseError('invalid_state', 'The receipt is available once the funds are deposited', 409);
    }
    const pdf = await buildPurchaseReceiptPdf(p);
    return new Response(Buffer.from(pdf), {
      headers: {
        'content-type': 'application/pdf',
        'content-disposition': `attachment; filename="purchase-receipt-${p.id.slice(0, 8)}.pdf"`,
        'cache-control': 'private, no-store',
      },
    });
  } catch (e) {
    return handleError(e);
  }
}
