import { cardDeps } from '@/server/cards/deps';
import { getCardState, setNickname } from '@/server/cards/flow';
import { bad, handleError, requireCardUser } from '@/server/cards/http';
import { jsonBody } from '@/server/http';

/** Card state. Opening it also syncs the card balance to the wallet's USDC (testnet mirror). */
export async function GET(request: Request) {
  try {
    const user = await requireCardUser(request);
    return Response.json({ state: await getCardState(user, cardDeps()) });
  } catch (e) {
    return handleError(e);
  }
}

/** Changes the card nickname. Body: { nickname } */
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
