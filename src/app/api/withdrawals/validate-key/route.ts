import { getOffRampProvider } from '@/server/offramp';
import { handleError, requireWithdrawalUser } from '@/server/withdrawals/http';

/** Valida una llave Bre-B y devuelve el titular. Body: { keyValue } */
export async function POST(request: Request) {
  try {
    await requireWithdrawalUser(request);
    const { keyValue } = ((await request.json().catch(() => ({}))) ?? {}) as { keyValue?: unknown };
    if (typeof keyValue !== 'string' || !keyValue.trim()) {
      return Response.json({ error: 'keyValue is required' }, { status: 400 });
    }
    const provider = await getOffRampProvider();
    return Response.json(await provider.validateRecipientKey(keyValue.trim()));
  } catch (e) {
    return handleError(e);
  }
}
