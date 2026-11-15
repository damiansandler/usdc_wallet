import { cardDeps } from '@/server/cards/deps';
import { getCardState, setNickname } from '@/server/cards/flow';
import { bad, handleError, jsonBody, requireCardUser } from '@/server/cards/http';

/** Estado de la tarjeta. Abrirlo también iguala el saldo de la tarjeta al USDC de la wallet (espejo de testnet). */
export async function GET(request: Request) {
  try {
    const user = await requireCardUser(request);
    return Response.json({ state: await getCardState(user, cardDeps()) });
  } catch (e) {
    return handleError(e);
  }
}

/** Cambia el apodo de la tarjeta. Body: { nickname } */
export async function PATCH(request: Request) {
  try {
    const user = await requireCardUser(request);
    const { nickname } = await jsonBody(request);
    if (typeof nickname !== 'string') return bad('nickname is required');
    return Response.json({ state: await setNickname(user, nickname, cardDeps()) });
  } catch (e) {
    return handleError(e);
  }
}
