import type { Hex } from 'viem';
import { withdrawalDeps } from '@/server/co-withdrawals/deps';
import { submitDeposit } from '@/server/co-withdrawals/flow';
import { handleError, requireWithdrawalUser, toPublic } from '@/server/co-withdrawals/http';

/** Receives the user's EIP-3009 signature and sends the deposit. Body: { signature } */
export async function POST(request: Request, ctx: RouteContext<'/api/withdrawals/[id]/deposit'>) {
  try {
    const user = await requireWithdrawalUser(request);
    const { id } = await ctx.params;
    const { signature } = ((await request.json().catch(() => ({}))) ?? {}) as { signature?: unknown };
    if (typeof signature !== 'string' || !/^0x[0-9a-fA-F]+$/.test(signature)) {
      return Response.json({ error: 'signature is required' }, { status: 400 });
    }
    const w = await submitDeposit(user, id, signature as Hex, await withdrawalDeps());
    return Response.json({ withdrawal: toPublic(w, user) });
  } catch (e) {
    return handleError(e);
  }
}
