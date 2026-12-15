import { isSharedAccount } from '@/server/shared-account';
import { recentRecipients } from '@/server/transfers/flow';
import { handleError, requireTransferUser } from '@/server/transfers/http';

/** Últimos destinatarios del usuario (USDC y Bre-B), sin repetir. En la cuenta demo serían los de otros visitantes. */
export async function GET(request: Request) {
  try {
    const user = await requireTransferUser(request);
    return Response.json({ recipients: isSharedAccount(user) ? [] : await recentRecipients(user.id) });
  } catch (e) {
    return handleError(e);
  }
}
