import { transferDeps } from '@/server/transfers/deps';
import { startTransfer } from '@/server/transfers/flow';
import { handleError, requireTransferUser, toPublic } from '@/server/transfers/http';
import { jsonBody } from '@/server/http';
import { limitRequests } from '@/server/rate-limit';

/**
 * Starts a USDC transfer to another user and returns the authorization to sign.
 * Body: { email, amountUsdc, idempotencyKey }. The server looks up the destination by email:
 * any extra address or amount sent by the client is ignored.
 */
export async function POST(request: Request) {
  try {
    const user = await requireTransferUser(request);
    const body = await jsonBody(request);
    if (typeof body.email !== 'string' || typeof body.amountUsdc !== 'string' || typeof body.idempotencyKey !== 'string') {
      return Response.json({ error: 'email, amountUsdc and idempotencyKey are required', code: 'invalid_request' }, { status: 400 });
    }
    // It also tells whether the email is registered.
    await limitRequests(user.id, 'lookup');
    const { transfer, typedData } = await startTransfer(
      user,
      { email: body.email, amountUsdc: body.amountUsdc, idempotencyKey: body.idempotencyKey },
      transferDeps(),
    );
    return Response.json({ transfer: toPublic(transfer, user), typedData }, { status: 201 });
  } catch (e) {
    return handleError(e);
  }
}
