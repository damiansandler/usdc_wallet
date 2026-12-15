import 'server-only';
import { formatUnits } from 'viem';
import { USDC_DECIMALS } from '@/lib/usdc';
import type { SessionUser } from './auth';
import { recentDrips, userDrips, type Drip } from './db';
import { reconcilePending } from './reconcile';
import { isSharedAccount, SOME_BANK } from './shared-account';
import { treasuryAddress } from './treasury';
import { withdrawalDeps } from './withdrawals/deps';
import { listUserWithdrawals } from './withdrawals/flow';
import { listAllWithdrawals, type Withdrawal } from './withdrawals/store';
import { purchaseDeps } from './purchases/deps';
import { fmtUsdc, listUserPurchases } from './purchases/flow';
import type { Purchase } from './purchases/store';
import { transferActivityFor } from './transfers/activity';
import { transferDeps } from './transfers/deps';
import { cardActivityFor } from './cards/activity';
import { logEvent } from './logs';
import { mxWithdrawalDeps } from './mx-withdrawals/deps';
import { listUserMxWithdrawals } from './mx-withdrawals/flow';
import type { MxWithdrawal } from './mx-withdrawals/store';

/**
 * Movimientos de la wallet, desde el punto de vista de quien la mira:
 *  - deposit:  entra USDC a la wallet.
 *  - transfer: sale USDC de la wallet.
 *
 * Usuario: faucet = deposit, compra con tarjeta (Add funds) = deposit, cash out = transfer,
 * envío de USDC a otro usuario = transfer para quien envía y deposit para quien recibe.
 * Admin (tesorería): faucet = transfer (sale de la tesorería), cash out = deposit (en el simulador
 * los depósitos de retiro llegan a la tesorería).
 *
 * Solo incluye movimientos hechos por la app (no transferencias externas, como el faucet de Circle).
 */
export type ActivityItem = {
  id: string;
  type: 'deposit' | 'transfer';
  amountUsdc: string;
  status: 'pending' | 'confirmed' | 'processing' | 'sent_sandbox' | 'delivered' | 'failed';
  /** Descripción corta: origen o destino. */
  description: string;
  /** Título propio (ej. "Card purchase"); si falta, la UI usa Deposit / Transfer según el tipo. */
  title?: string;
  txHash: string | null;
  createdAt: number;
  /** Retiros: lo que recibió el destinatario y la tasa (solo para mostrar; `approx` si todavía es la cotización). */
  received?: Received;
};

export type Received = { amount: string; unit: 'COP' | 'MXN'; approx: boolean; rate: string | null };

const cents = (c: bigint) => `${c / 100n}.${String(c % 100n).padStart(2, '0')}`;

/** Colombia: los pesos entregados si el proveedor los informó; si no, los de la cotización (una estimación). */
export function wdReceived(w: Pick<Withdrawal, 'copAmount' | 'exchangeRate'> & { quote: Pick<Withdrawal['quote'], 'estimatedCop' | 'exchangeRate'> }): Received {
  return { amount: w.copAmount ?? w.quote.estimatedCop, unit: 'COP', approx: w.copAmount === null, rate: w.exchangeRate ?? w.quote.exchangeRate };
}

/** México: las cifras finales de Transak si ya están; si no, las de la cotización. */
export function mxReceived(w: Pick<MxWithdrawal, 'finalReceiveCents' | 'finalRate' | 'quoteReceiveCents' | 'quoteRate'>): Received | undefined {
  if (w.finalReceiveCents !== null) return { amount: cents(w.finalReceiveCents), unit: 'MXN', approx: false, rate: w.finalRate ?? w.quoteRate };
  if (w.quoteReceiveCents !== null) return { amount: cents(w.quoteReceiveCents), unit: 'MXN', approx: true, rate: w.quoteRate };
  return undefined;
}

const dripAmount = (d: Drip) => formatUnits(BigInt(d.amount), USDC_DECIMALS);

function purchaseStatus(p: Purchase): ActivityItem['status'] {
  if (p.status === 'deposited') return 'confirmed';
  if (p.status === 'failed' || p.status === 'refunded' || p.status === 'charged_back') return 'failed';
  return 'processing';
}

const PURCHASE_NOTE: Partial<Record<Purchase['status'], string>> = {
  in_review: ' · in review',
  delayed: ' · delayed',
  refunded: ' · refunded',
  charged_back: ' · charged back',
};

function mxStatus(w: MxWithdrawal): ActivityItem['status'] {
  if (w.status === 'completed') return 'delivered';
  if (w.status === 'failed' || w.status === 'refunded' || w.status === 'cancelled') return 'failed';
  return 'processing';
}

const MX_NOTE: Partial<Record<MxWithdrawal['status'], string>> = { on_hold: ' · in review', refunded: ' · refunded' };

/**
 * Texto de un retiro a México en la actividad. Sin avisos de testnet (spec 006): cuando staging se
 * da por pagado, el estado ya dice "Delivered" y el resto es igual que en producción.
 */
export function mxActivityDescription(w: Pick<MxWithdrawal, 'cardLast4' | 'status' | 'providerStatus'>): string {
  return `Withdrawal · Mexico${w.cardLast4 ? ` · card •••• ${w.cardLast4}` : ''}${MX_NOTE[w.status] ?? ''}`;
}

function withdrawalStatus(w: Withdrawal): ActivityItem['status'] {
  if (w.status === 'completed') return w.sandbox ? 'sent_sandbox' : 'delivered';
  if (w.status === 'failed') return 'failed';
  return 'processing';
}

export async function activityFor(user: SessionUser, limit: number): Promise<ActivityItem[]> {
  const items: ActivityItem[] = [];
  const hideCounterparty = isSharedAccount(user);

  if (!user.isAdmin) {
    await reconcilePending(user.id);
    for (const d of await userDrips(user.id, limit)) {
      if (d.status === 'failed') continue;
      items.push({
        id: `drip_${d.id}`,
        type: 'deposit',
        amountUsdc: dripAmount(d),
        status: d.status === 'confirmed' ? 'confirmed' : 'pending',
        description: 'Faucet',
        txHash: d.tx_hash,
        createdAt: d.created_at,
      });
    }
    if (user.walletAddress) {
      const purchases = await listUserPurchases(
        { id: user.id, email: user.email, walletAddress: user.walletAddress },
        purchaseDeps(),
        limit,
      ).catch(() => [] as Purchase[]); // Coinflow sin configurar no rompe la actividad
      for (const p of purchases) {
        items.push({
          id: `buy_${p.id}`,
          type: 'deposit',
          amountUsdc: fmtUsdc(p.amount),
          status: purchaseStatus(p),
          description: `Bought with card${PURCHASE_NOTE[p.status] ?? ''}`,
          txHash: p.forwardStatus === 'confirmed' ? p.forwardTxHash : null,
          createdAt: p.createdAt,
        });
      }
      const withdrawals = await listUserWithdrawals(
        { id: user.id, email: user.email, walletAddress: user.walletAddress },
        await withdrawalDeps(),
      );
      items.push(...(await transferActivityFor(user.id, transferDeps(), limit, { hideCounterparty })));
      // Pagos de prueba con la tarjeta (sandbox, ADR 0013) y sus devoluciones.
      items.push(
        ...(await cardActivityFor(user.id, limit).catch(async (e: unknown) => {
          // Un problema con los pagos de la tarjeta no rompe el resto de los movimientos, pero queda registrado.
          await logEvent('cards', { event: 'activity_failed', user: user.id, error: e instanceof Error ? e.message : String(e) });
          return [] as ActivityItem[];
        })),
      );
      // Retiros a México: solo los que sacaron USDC de la wallet (sin Transak configurado no rompe nada).
      const mx = await listUserMxWithdrawals(user.id, mxWithdrawalDeps(), limit).catch(() => [] as MxWithdrawal[]);
      for (const w of mx) {
        items.push({
          id: `mx_${w.id}`,
          type: 'transfer',
          amountUsdc: fmtUsdc(w.amount),
          status: mxStatus(w),
          description: mxActivityDescription(w),
          txHash: w.depositTxHash,
          createdAt: w.createdAt,
          received: mxReceived(w),
        });
      }
      for (const w of withdrawals) {
        if (!w.depositTxHash) continue; // nunca salió de la wallet (sin firmar o rechazado antes)
        items.push({
          id: `wd_${w.id}`,
          type: 'transfer',
          amountUsdc: w.amountUsdc,
          status: withdrawalStatus(w),
          description: `Cash out to ${hideCounterparty ? SOME_BANK : (w.holderName ?? w.keyValue)} · Bre-B`,
          txHash: w.depositTxHash,
          createdAt: w.createdAt,
          received: wdReceived(w),
        });
      }
    }
  } else {
    await reconcilePending();
    for (const d of await recentDrips(limit * 3)) {
      if (d.status === 'failed') continue;
      items.push({
        id: `drip_${d.id}`,
        type: 'transfer',
        amountUsdc: dripAmount(d),
        status: d.status === 'confirmed' ? 'confirmed' : 'pending',
        description: `Faucet to ${d.email ?? `${d.address.slice(0, 8)}…`}`,
        txHash: d.tx_hash,
        createdAt: d.created_at,
      });
    }
    const treasury = treasuryAddress().toLowerCase();
    for (const w of await listAllWithdrawals(limit * 3)) {
      if (!w.depositTxHash || w.depositAddress.toLowerCase() !== treasury) continue;
      items.push({
        id: `wd_${w.id}`,
        type: 'deposit',
        amountUsdc: w.amountUsdc,
        status: w.status === 'awaiting_deposit' ? 'pending' : w.status === 'failed' && !w.depositCredited ? 'failed' : 'confirmed',
        description: `Cash-out deposit from ${w.email ?? `${w.walletAddress.slice(0, 8)}…`}`,
        txHash: w.depositTxHash,
        createdAt: w.createdAt,
      });
    }
  }

  return items.sort((a, b) => b.createdAt - a.createdAt).slice(0, limit);
}
