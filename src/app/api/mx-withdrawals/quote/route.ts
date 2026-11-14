import { fmt, quoteWithdrawal } from '@/server/mx-withdrawals/flow';
import { mxWithdrawalDeps } from '@/server/mx-withdrawals/deps';
import { handleError, quoteToPublic, requireMxUser } from '@/server/mx-withdrawals/http';

/** Valida un monto y lo cotiza con Transak. Query: ?amountUsdc=20 */
export async function GET(request: Request) {
  try {
    const user = await requireMxUser(request);
    const amountUsdc = new URL(request.url).searchParams.get('amountUsdc') ?? '';
    const { quote, remaining } = await quoteWithdrawal(user, amountUsdc, mxWithdrawalDeps());
    return Response.json({ quote: quoteToPublic(quote), remainingUsdc: fmt(remaining) });
  } catch (e) {
    return handleError(e);
  }
}
