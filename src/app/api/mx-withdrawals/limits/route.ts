import { fmt, mxLimits } from '@/server/mx-withdrawals/flow';
import { mxWithdrawalDeps } from '@/server/mx-withdrawals/deps';
import { handleError, requireMxUser, toPublic } from '@/server/mx-withdrawals/http';

/** Límites de Withdraw → México, si hacen falta los datos y el retiro en curso. */
export async function GET(request: Request) {
  try {
    const user = await requireMxUser(request);
    const l = await mxLimits(user, mxWithdrawalDeps());
    return Response.json({
      minUsdc: fmt(l.min),
      maxPerDayUsdc: fmt(l.maxPerDay),
      usedUsdc: fmt(l.usedUsdc),
      remainingUsdc: fmt(l.remainingUsdc),
      needsDetails: l.needsDetails,
      active: l.active ? toPublic(l.active) : null,
    });
  } catch (e) {
    return handleError(e);
  }
}
