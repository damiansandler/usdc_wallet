import { isSharedAccount } from '@/server/shared-account';
import { recentRecipients } from '@/server/transfers/flow';
import { handleError, requireTransferUser } from '@/server/transfers/http';

/** The user's latest recipients (USDC and Bre-B), without repeats. On the demo account these would belong to other visitors. */
export async function GET(request: Request) {
  try {
    const user = await requireTransferUser(request);
    return Response.json({ recipients: isSharedAccount(user) ? [] : await recentRecipients(user.id) });
  } catch (e) {
    return handleError(e);
  }
}
