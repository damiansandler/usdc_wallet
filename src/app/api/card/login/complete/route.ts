import { cardDeps } from '@/server/cards/deps';
import { completeLogin } from '@/server/cards/flow';
import { bad, handleError, jsonBody, requireCardUser } from '@/server/cards/http';

/** Completa el login con la firma de la wallet. Body: { requestId, message, signature } */
export async function POST(request: Request) {
  try {
    const user = await requireCardUser(request);
    const { requestId, message, signature } = await jsonBody(request);
    if (typeof requestId !== 'string' || typeof message !== 'string' || typeof signature !== 'string') return bad('requestId, message and signature are required');
    return Response.json({ state: await completeLogin(user, { requestId, message, signature }, cardDeps()) });
  } catch (e) {
    return handleError(e);
  }
}
