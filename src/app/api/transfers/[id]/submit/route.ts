import type { Hex } from 'viem';
import { transferDeps } from '@/server/transfers/deps';
import { submitTransfer } from '@/server/transfers/flow';
import { handleError, jsonBody, requireTransferUser, toPublic } from '@/server/transfers/http';

/** Recibe la firma EIP-3009 del usuario; la tesorería transmite el envío pagando el gas. Body: { signature } */
export async function POST(request: Request, ctx: RouteContext<'/api/transfers/[id]/submit'>) {
  try {
    const user = await requireTransferUser(request);
    const { id } = await ctx.params;
    const { signature } = await jsonBody(request);
    if (typeof signature !== 'string' || !/^0x[0-9a-fA-F]+$/.test(signature)) {
      return Response.json({ error: 'signature is required', code: 'invalid_request' }, { status: 400 });
    }
    return Response.json({ transfer: toPublic(await submitTransfer(user, id, signature as Hex, transferDeps()), user) });
  } catch (e) {
    return handleError(e);
  }
}
