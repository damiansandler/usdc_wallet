import { formatEther, formatUnits } from 'viem';
import { requireAdmin } from '@/server/auth';
import { config } from '@/server/config';
import { dripStats, isPaused, recentDrips, setPaused } from '@/server/db';
import { handleError } from '@/server/http';
import { reconcilePending } from '@/server/reconcile';
import { TRANSAK_TEST_TOKEN_DECIMALS, treasuryAddress, treasuryBalances, treasuryTestTokenBalance } from '@/server/treasury';
import { transferDeps } from '@/server/transfers/deps';
import { reconcileTransfers } from '@/server/transfers/flow';
import { USDC_DECIMALS } from '@/lib/usdc';

const fmt = (v: bigint) => formatUnits(v, USDC_DECIMALS);

export async function GET(request: Request) {
  try {
    const admin = await requireAdmin(request);
    await reconcilePending();
    await reconcileTransfers(null, transferDeps());
    const { drip, maxPerDay, minSecondsBetween } = config.faucet();
    const address = treasuryAddress();

    let balances: { usdc: string; pol: string } | null = null;
    let balanceError: string | null = null;
    try {
      const b = await treasuryBalances();
      balances = { usdc: fmt(b.usdc), pol: formatEther(b.pol) };
    } catch {
      balanceError = 'Could not read treasury balances from Polygon Amoy';
    }

    const stats = await dripStats();
    return Response.json({
      treasury: {
        address,
        balances,
        balanceError,
        // ¿La tesorería configurada es la wallet de Privy de este admin?
        adminWallet: admin.walletAddress,
        isAdminWallet: !!admin.walletAddress && admin.walletAddress.toLowerCase() === address.toLowerCase(),
      },
      settings: { paused: await isPaused(), drip: fmt(drip), maxPerDay: fmt(maxPerDay), minSecondsBetween },
      transfers: transferLimitsView(),
      testToken: await testTokenView(),
      stats: { sends: stats.count, users: stats.users, last24h: fmt(stats.last24h), total: fmt(stats.total) },
      drips: (await recentDrips(50)).map((d) => ({ ...d, amount: fmt(BigInt(d.amount)) })),
    });
  } catch (e) {
    return handleError(e);
  }
}

/** Pausar / reanudar el faucet. Body: { paused: boolean } */
export async function PATCH(request: Request) {
  try {
    await requireAdmin(request);
    const body = (await request.json().catch(() => null)) as { paused?: unknown } | null;
    if (typeof body?.paused !== 'boolean') {
      return Response.json({ error: 'Body must be { paused: boolean }' }, { status: 400 });
    }
    await setPaused(body.paused);
    return Response.json({ paused: await isPaused() });
  } catch (e) {
    return handleError(e);
  }
}

/** Límites de envío de USDC vigentes (solo lectura: se cambian con variables de entorno). */
function transferLimitsView(): { minUsdc: string; maxPerDayUsdc: string } | { error: string } {
  try {
    const { min, maxPerDay } = config.transfers();
    return { minUsdc: fmt(min), maxPerDayUsdc: fmt(maxPerDay) };
  } catch (e) {
    // Una variable mal escrita no tiene que tirar abajo la vista de tesorería: se muestra el error.
    return { error: e instanceof Error ? e.message : 'Invalid transfer limits' };
  }
}

/**
 * TRNSK de la tesorería (puente de testnet, ADR 0011): saldo y cuántos retiros mínimos a México cubre.
 * null si el puente está apagado.
 */
async function testTokenView(): Promise<{ balance: string; minWithdrawalUsdc: string; withdrawalsLeft: number; low: boolean } | { error: string } | null> {
  let on: boolean;
  let min: bigint;
  try {
    on = config.transakTestnetBridge();
    min = config.mxWithdrawals().min;
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Invalid Transak configuration' };
  }
  if (!on) return null;
  try {
    const balance = await treasuryTestTokenBalance();
    // USDC (6 decimales) → TRNSK (18): mismo monto.
    const minUnits = min * 10n ** BigInt(TRANSAK_TEST_TOKEN_DECIMALS - USDC_DECIMALS);
    return {
      balance: formatUnits(balance, TRANSAK_TEST_TOKEN_DECIMALS),
      minWithdrawalUsdc: fmt(min),
      withdrawalsLeft: Number(balance / minUnits),
      low: balance < minUnits,
    };
  } catch {
    return { error: 'Could not read the TRNSK balance' };
  }
}
