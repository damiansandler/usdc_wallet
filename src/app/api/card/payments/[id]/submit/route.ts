import type { Hex } from 'viem';
import { cardDeps } from '@/server/cards/deps';
import { bad, handleError, requireCardUser, toPublicPayment } from '@/server/cards/http';
import { jsonBody } from '@/server/http';
import { submitPayment } from '@/server/cards/payments';

/** Receives the signature; Immersve authorizes the payment and, if it approves, the treasury collects the USDC. Body: { signature } */
export async function POST(request: Request, ctx: RouteContext<'/api/card/payments/[id]/submit'>) {
  try {
    const user = await requireCardUser(request);
    const { id } = await ctx.params;
    const { signature } = await jsonBody(request);
    if (typeof signature !== 'string' || !/^0x[0-9a-fA-F]+$/.test(signature)) return bad('signature is required');
    return Response.json({ payment: toPublicPayment(await submitPayment(user, id, signature as Hex, cardDeps())) });
  } catch (e) {
    return handleError(e);
  }
}
