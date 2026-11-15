import { cardDeps } from '@/server/cards/deps';
import { setPin } from '@/server/cards/flow';
import { bad, handleError, jsonBody, requireCardUser } from '@/server/cards/http';

/** Define o cambia el PIN (no se guarda ni se registra). Body: { pin } */
export async function POST(request: Request) {
  try {
    const user = await requireCardUser(request);
    const { pin } = await jsonBody(request);
    if (typeof pin !== 'string') return bad('pin is required');
    return Response.json({ state: await setPin(user, pin, cardDeps()) });
  } catch (e) {
    return handleError(e);
  }
}
