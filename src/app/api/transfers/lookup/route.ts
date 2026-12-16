import { transferDeps } from '@/server/transfers/deps';
import { lookupRecipient } from '@/server/transfers/flow';
import { handleError, requireTransferUser } from '@/server/transfers/http';
import { jsonBody } from '@/server/http';
import { limitRequests } from '@/server/rate-limit';

/** Looks up a registered user by email. Body: { email }. Does not return their wallet. */
export async function POST(request: Request) {
  try {
    const user = await requireTransferUser(request);
    const { email } = await jsonBody(request);
    if (typeof email !== 'string') return Response.json({ error: 'email is required', code: 'invalid_request' }, { status: 400 });
    await limitRequests(user.id, 'lookup');
    return Response.json(await lookupRecipient(user, email, transferDeps()));
  } catch (e) {
    return handleError(e);
  }
}
