import { getOffRampProvider } from '@/server/offramp';
import { handleError, requireWithdrawalUser } from '@/server/co-withdrawals/http';
import { limitRequests } from '@/server/rate-limit';

/** Validates a Bre-B key and returns the holder. Body: { keyValue } */
export async function POST(request: Request) {
  try {
    const user = await requireWithdrawalUser(request);
    const { keyValue } = ((await request.json().catch(() => ({}))) ?? {}) as { keyValue?: unknown };
    if (typeof keyValue !== 'string' || !keyValue.trim()) {
      return Response.json({ error: 'keyValue is required' }, { status: 400 });
    }
    await limitRequests(user.id, 'lookup');
    const provider = await getOffRampProvider();
    const result = await provider.validateRecipientKey(keyValue.trim());
    // The holder's ID document is a third party's personal data: the screen only needs the name.
    if (!result.valid) return Response.json({ valid: false, reason: result.reason });
    return Response.json({ valid: true, holderName: result.holderName });
  } catch (e) {
    return handleError(e);
  }
}
