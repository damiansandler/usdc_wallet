import type { Hex } from 'viem';
import { submitWithdrawal } from '@/server/mx-withdrawals/flow';
import { mxWithdrawalDeps } from '@/server/mx-withdrawals/deps';
import { handleError, requireMxUser, toPublic } from '@/server/mx-withdrawals/http';
import { jsonBody } from '@/server/http';

/** Receives the EIP-3009 signature; the treasury broadcasts the send and pays the gas. Body: { signature } */
export async function POST(request: Request, ctx: RouteContext<'/api/mx-withdrawals/[id]/submit'>) {
  try {
    const user = await requireMxUser(request);
    const { id } = await ctx.params;
    const { signature } = await jsonBody(request);
    if (typeof signature !== 'string' || !/^0x[0-9a-fA-F]+$/.test(signature)) {
      return Response.json({ error: 'signature is required', code: 'invalid_request' }, { status: 400 });
    }
    return Response.json({ withdrawal: toPublic(await submitWithdrawal(user, id, signature as Hex, mxWithdrawalDeps())) });
  } catch (e) {
    return handleError(e);
  }
}
