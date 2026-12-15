import { isSharedAccount } from '@/server/shared-account';
import { transferDeps } from '@/server/transfers/deps';
import { getSenderTransfer, TransferError } from '@/server/transfers/flow';
import { handleError, requireTransferUser } from '@/server/transfers/http';
import { buildTransferReceiptPdf } from '@/server/transfers/receipt';

/** PDF receipt for a confirmed USDC send (only the sender can get it). Spec 006, criterion 6. */
export async function GET(request: Request, ctx: RouteContext<'/api/transfers/[id]/receipt'>) {
  try {
    const user = await requireTransferUser(request);
    const { id } = await ctx.params;
    // Refreshed against the chain before deciding: the receipt exists only if the send is confirmed.
    const t = await getSenderTransfer(user, id, transferDeps());
    if (t.status !== 'confirmed') throw new TransferError('invalid_request', 'The receipt is available once the transfer is confirmed', 409);
    const pdf = await buildTransferReceiptPdf(t, { hideCounterparty: isSharedAccount(user) });
    return new Response(Buffer.from(pdf), {
      headers: {
        'content-type': 'application/pdf',
        'content-disposition': `attachment; filename="usdc-receipt-${t.id.slice(0, 8)}.pdf"`,
        'cache-control': 'private, no-store',
      },
    });
  } catch (e) {
    return handleError(e);
  }
}
