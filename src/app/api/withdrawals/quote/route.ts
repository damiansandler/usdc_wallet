import { getOffRampProvider } from '@/server/offramp';
import { handleError, requireWithdrawalUser } from '@/server/withdrawals/http';

/** Cotización estimada USDC → COP por Bre-B. Body: { amountUsdc } */
export async function POST(request: Request) {
  try {
    await requireWithdrawalUser(request);
    const { amountUsdc } = ((await request.json().catch(() => ({}))) ?? {}) as { amountUsdc?: unknown };
    if (typeof amountUsdc !== 'string' || !/^\d+(\.\d{1,2})?$/.test(amountUsdc) || Number(amountUsdc) <= 0) {
      return Response.json({ error: 'Enter a positive amount with at most 2 decimals' }, { status: 400 });
    }
    const provider = await getOffRampProvider();
    return Response.json(await provider.getQuote({ amountUsdc, rail: 'bre-b' }));
  } catch (e) {
    return handleError(e);
  }
}
