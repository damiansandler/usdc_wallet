import { cardDeps } from '@/server/cards/deps';
import { startLogin } from '@/server/cards/flow';
import { handleError, requireCardUser } from '@/server/cards/http';

/** Starts the login with the user's Privy wallet: returns the message to sign. */
export async function POST(request: Request) {
  try {
    const user = await requireCardUser(request);
    return Response.json(await startLogin(user, cardDeps()));
  } catch (e) {
    return handleError(e);
  }
}
