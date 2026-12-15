import 'server-only';
import { formatUnits } from 'viem';
import { USDC_DECIMALS } from '@/lib/usdc';
import type { SessionUser } from './auth';
import { recentDrips, userDrips, type Drip } from './db';
import { reconcilePending } from './reconcile';
import { isSharedAccount, SOME_BANK } from './shared-account';
import { treasuryAddress } from './treasury';
import { withdrawalDeps } from './co-withdrawals/deps';
import { listUserWithdrawals } from './co-withdrawals/flow';
import { listAllWithdrawals, type Withdrawal } from './co-withdrawals/store';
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
 * Wallet activity, from the point of view of whoever is looking at it:
 *  - deposit:  USDC comes into the wallet.
 *  - transfer: USDC leaves the wallet.
 *
 * User: faucet = deposit, card purchase (Add funds) = deposit, cash out = transfer,
 * USDC sent to another user = transfer for the sender and deposit for the recipient.
 * Admin (treasury): faucet = transfer (leaves the treasury), cash out = deposit (in the simulator
 * withdrawal deposits arrive at the treasury).
 *
 * Only includes activity made by the app (not external transfers, such as Circle's faucet).
 */
export type ActivityItem = {
  id: string;
  type: 'deposit' | 'transfer';
  amountUsdc: string;
  status: 'pending' | 'confirmed' | 'processing' | 'sent_sandbox' | 'delivered' | 'failed';
  /** Short description: source or destination. */
  description: string;
  /** Own title (e.g. "Card purchase"); if missing, the UI uses Deposit / Transfer depending on the type. */
  title?: string;
  txHash: string | null;
  createdAt: number;
  /** Withdrawals: what the recipient received and the rate (display only; `approx` when it is an estimate). */
  received?: Received;
};

export type Received = { amount: string; unit: 'COP' | 'MXN'; approx: boolean; rate: string | null };

const cents = (c: bigint) => `${c / 100n}.${String(c % 100n).padStart(2, '0')}`;

/**
 * Colombia: the provider's pesos if it reported them, otherwise the quote's. Always an estimate: the provider reports an
 * amount as soon as the payout is created, before the final rate is set.
 */
export function wdReceived(w: Pick<Withdrawal, 'copAmount' | 'exchangeRate'> & { quote: Pick<Withdrawal['quote'], 'estimatedCop' | 'exchangeRate'> }): Received {
  return { amount: w.copAmount ?? w.quote.estimatedCop, unit: 'COP', approx: true, rate: w.exchangeRate ?? w.quote.exchangeRate };
}

/** Mexico: Transak's final figures if available; otherwise the quote's. */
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
 * Text of a Mexico withdrawal in the activity list. No testnet notices (spec 006): once staging is
 * treated as paid, the status already says "Delivered" and the rest matches production.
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
      ).catch(() => [] as Purchase[]); // an unconfigured Coinflow does not break the activity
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
      // Card test payments (sandbox, ADR 0013) and their refunds.
      items.push(
        ...(await cardActivityFor(user.id, limit).catch(async (e: unknown) => {
          // A problem with card payments does not break the rest of the activity, but it is logged.
          await logEvent('cards', { event: 'activity_failed', user: user.id, error: e instanceof Error ? e.message : String(e) });
          return [] as ActivityItem[];
        })),
      );
      // Mexico withdrawals: only those that took USDC out of the wallet (without Transak configured nothing breaks).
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
        if (!w.depositTxHash) continue; // never left the wallet (unsigned or rejected earlier)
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
