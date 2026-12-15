import { transferDeps } from '@/server/transfers/deps';
import { startTransfer } from '@/server/transfers/flow';
import { handleError, jsonBody, requireTransferUser, toPublic } from '@/server/transfers/http';

/**
 * Inicia un envío de USDC a otro usuario y devuelve la autorización a firmar.
 * Body: { email, amountUsdc, idempotencyKey }. El destino lo busca el servidor por email:
 * cualquier dirección o monto extra que mande el cliente se ignora.
 */
export async function POST(request: Request) {
  try {
    const user = await requireTransferUser(request);
    const body = await jsonBody(request);
    if (typeof body.email !== 'string' || typeof body.amountUsdc !== 'string' || typeof body.idempotencyKey !== 'string') {
      return Response.json({ error: 'email, amountUsdc and idempotencyKey are required', code: 'invalid_request' }, { status: 400 });
    }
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
