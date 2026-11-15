import { cardDeps } from '@/server/cards/deps';
import { startLogin } from '@/server/cards/flow';
import { handleError, requireCardUser } from '@/server/cards/http';

/** Inicia el login con la wallet de Privy del usuario: devuelve el mensaje a firmar. */
export async function POST(request: Request) {
  try {
    const user = await requireCardUser(request);
    return Response.json(await startLogin(user, cardDeps()));
  } catch (e) {
    return handleError(e);
  }
}
