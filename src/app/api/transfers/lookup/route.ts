import { transferDeps } from '@/server/transfers/deps';
import { lookupRecipient } from '@/server/transfers/flow';
import { handleError, jsonBody, requireTransferUser } from '@/server/transfers/http';

/** Busca un usuario registrado por email. Body: { email }. No devuelve su wallet. */
export async function POST(request: Request) {
  try {
    const user = await requireTransferUser(request);
    const { email } = await jsonBody(request);
    if (typeof email !== 'string') return Response.json({ error: 'email is required', code: 'invalid_request' }, { status: 400 });
    return Response.json(await lookupRecipient(user, email, transferDeps()));
  } catch (e) {
    return handleError(e);
  }
}
