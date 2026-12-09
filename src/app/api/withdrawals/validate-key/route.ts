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
    const result = await provider.validateRecipientKey(keyValue.trim());
    // El documento del titular es un dato personal de un tercero: la pantalla solo necesita el nombre.
    if (!result.valid) return Response.json({ valid: false, reason: result.reason });
    return Response.json({ valid: true, holderName: result.holderName });
  } catch (e) {
    return handleError(e);
  }
}
