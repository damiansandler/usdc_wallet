import { formatUnits } from 'viem';
import { requireUser } from '@/server/auth';
import { config } from '@/server/config';
import { isPaused, markDrip, reserveDrip, userUsage } from '@/server/db';
import { handleError } from '@/server/http';
import { reconcilePending } from '@/server/reconcile';
import { sendUsdc, treasuryBalances } from '@/server/treasury';
import { USDC_DECIMALS } from '@/lib/usdc';

const fmt = (v: bigint) => formatUnits(v, USDC_DECIMALS);

/** Estado del faucet para el usuario logueado. */
export async function GET(request: Request) {
  try {
    const user = await requireUser(request);
    await reconcilePending(user.id);
    const { drip, maxPerDay, minSecondsBetween } = config.faucet();
    const { used, rows, last } = await userUsage(user.id);
    const remaining = maxPerDay > used ? maxPerDay - used : 0n;
    const cooldownUntil = last ? last + minSecondsBetween * 1000 : null;
    const limitResetAt = remaining < drip && rows[0] ? rows[0].created_at + 24 * 60 * 60 * 1000 : null;

    return Response.json({
      isAdmin: user.isAdmin,
      paused: await isPaused(),
      drip: fmt(drip),
      maxPerDay: fmt(maxPerDay),
      usedLast24h: fmt(used),
      remaining: fmt(remaining),
      nextAllowedAt: Math.max(cooldownUntil ?? 0, limitResetAt ?? 0) || null,
    });
  } catch (e) {
    return handleError(e);
  }
}

/** Envía un "drip" de USDC de prueba a la wallet embebida del usuario. */
export async function POST(request: Request) {
  try {
    const user = await requireUser(request);
    if (user.isAdmin) {
      return Response.json({ error: 'The faucet is for regular users. Admins manage the treasury in /admin.' }, { status: 403 });
    }
    if (!user.walletAddress) {
      return Response.json({ error: 'Your Privy wallet is not ready yet' }, { status: 409 });
    }
    const { drip, maxPerDay, minSecondsBetween } = config.faucet();

    const { usdc, pol } = await treasuryBalances();
    if (usdc < drip || pol === 0n) {
      return Response.json({ error: 'The faucet is out of funds. Try again later.' }, { status: 503 });
    }

    const reservation = await reserveDrip({
      userId: user.id,
      email: user.email,
      address: user.walletAddress,
      amount: drip,
      maxPerDay,
      minSecondsBetween,
    });
    if (!reservation.ok) {
      const messages = {
        paused: 'The faucet is paused.',
        cooldown: 'Too fast. Wait a few seconds and try again.',
        limit: `Daily limit reached (${fmt(maxPerDay)} USDC per 24h).`,
      } as const;
      return Response.json(
        { error: messages[reservation.reason], reason: reservation.reason, retryAt: reservation.retryAt },
        { status: reservation.reason === 'paused' ? 503 : 429 },
      );
    }

    let result;
    try {
      result = await sendUsdc(user.walletAddress, drip, (hash) =>
        // El hash se guarda antes de transmitir: si el RPC tarda, igual se puede seguir la transacción.
        markDrip(reservation.id, { status: 'pending', tx_hash: hash }),
      );
    } catch (e) {
      await markDrip(reservation.id, { status: 'failed', error: 'Unexpected error while sending' });
      throw e;
    }

    if (result.state === 'rejected') {
      await markDrip(reservation.id, { status: 'failed', error: result.error.slice(0, 500) });
      console.error('Faucet transfer rejected:', result.error);
      return Response.json({ error: 'The transfer could not be sent. Try again.' }, { status: 502 });
    }
    if (result.state === 'unknown') {
      // No es un error: la transacción probablemente salió. Queda 'pending' y se verifica por hash.
      console.warn('Faucet broadcast without clear RPC response:', result.error);
    }
    return Response.json({ txHash: result.hash, amount: fmt(drip), state: result.state });
  } catch (e) {
    return handleError(e);
  }
}
