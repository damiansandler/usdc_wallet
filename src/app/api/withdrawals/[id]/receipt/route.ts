import { isSharedAccount } from '@/server/shared-account';
import { withdrawalDeps } from '@/server/co-withdrawals/deps';
import { getUserWithdrawal, WithdrawalError } from '@/server/co-withdrawals/flow';
import { handleError, requireWithdrawalUser } from '@/server/co-withdrawals/http';
import { buildReceiptPdf } from '@/server/co-withdrawals/receipt';

/** PDF receipt for a completed withdrawal (owner only). */
export async function GET(request: Request, ctx: RouteContext<'/api/withdrawals/[id]/receipt'>) {
  try {
    const user = await requireWithdrawalUser(request);
    const { id } = await ctx.params;
    const w = await getUserWithdrawal(user, id, await withdrawalDeps());
    if (w.status !== 'completed') {
      throw new WithdrawalError('invalid_state', 'The receipt is available once the transfer is completed', 409);
    }
    const pdf = await buildReceiptPdf(w, { hideCounterparty: isSharedAccount(user) });
    return new Response(Buffer.from(pdf), {
      headers: {
        'content-type': 'application/pdf',
        'content-disposition': `attachment; filename="transfer-receipt-${w.id.slice(0, 8)}.pdf"`,
        'cache-control': 'private, no-store',
      },
    });
  } catch (e) {
    return handleError(e);
  }
}
