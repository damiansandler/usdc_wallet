import { getUserMxWithdrawal, MxError } from '@/server/mx-withdrawals/flow';
import { mxWithdrawalDeps } from '@/server/mx-withdrawals/deps';
import { handleError, requireMxUser } from '@/server/mx-withdrawals/http';
import { buildMxReceiptPdf } from '@/server/mx-withdrawals/receipt';

/** Comprobante PDF de un retiro a México completado (solo su dueño). */
export async function GET(request: Request, ctx: RouteContext<'/api/mx-withdrawals/[id]/receipt'>) {
  try {
    const user = await requireMxUser(request);
    const { id } = await ctx.params;
    const w = await getUserMxWithdrawal(user, id, mxWithdrawalDeps());
    if (w.status !== 'completed') throw new MxError('invalid_state', 'The receipt is available once the withdrawal is completed', 409);
    const pdf = await buildMxReceiptPdf(w);
    return new Response(Buffer.from(pdf), {
      headers: {
        'content-type': 'application/pdf',
        'content-disposition': `attachment; filename="withdrawal-receipt-${w.id.slice(0, 8)}.pdf"`,
        'cache-control': 'private, no-store',
      },
    });
  } catch (e) {
    return handleError(e);
  }
}
