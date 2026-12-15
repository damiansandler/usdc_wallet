import { cardDeps } from '@/server/cards/deps';
import { billingAddress } from '@/server/cards/flow';
import { handleError, requireCardUser } from '@/server/cards/http';

/** Billing address (the one on the verified document). */
export async function GET(request: Request) {
  try {
    const user = await requireCardUser(request);
    return Response.json({ address: await billingAddress(user, cardDeps()) });
  } catch (e) {
    return handleError(e);
  }
}
