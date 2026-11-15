import { cardDeps } from '@/server/cards/deps';
import { detailsUrl } from '@/server/cards/flow';
import { handleError, requireCardUser } from '@/server/cards/http';

/** Enlace de un solo uso que abre el navegador para leer los datos de la tarjeta desde Immersve. */
export async function POST(request: Request) {
  try {
    const user = await requireCardUser(request);
    return Response.json({ url: await detailsUrl(user, cardDeps()) }, { headers: { 'cache-control': 'no-store' } });
  } catch (e) {
    return handleError(e);
  }
}
