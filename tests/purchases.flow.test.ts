import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Address, Hash } from 'viem';
import type { CheckoutLinkInput, CoinflowApi, CoinflowTotals } from '@/server/providers/coinflow/api';
import type { CoinflowPayment } from '@/server/providers/coinflow/mapping';
import { CoinflowHttpError } from '@/server/providers/coinflow/http';
import {
  advancePurchase,
  applyWebhook,
  bindPayment,
  DELAY_AFTER_MS,
  listUserPurchases,
  LINK_COUNTS_MS,
  parseAmount,
  PurchaseError,
  quotePurchase,
  startPurchase,
  webhookAuthorized,
  type PurchaseDeps,
  type SessionUser,
  type TransferCheck,
} from '@/server/purchases/flow';
import { getPurchase } from '@/server/purchases/store';
import type { SendResult } from '@/server/treasury';
import { toPublic } from '@/server/purchases/http';
import { fakeClock } from './helpers';

const TREASURY = '0x64Aa32E78CaAa86B6154dB5895C6465c38CFeDD5' as Address;
const usdc = (n: number) => BigInt(Math.round(n * 100)) * 10_000n;

class FakeCoinflow implements CoinflowApi {
  links: CheckoutLinkInput[] = [];
  payments = new Map<string, CoinflowPayment>();
  async getTotals({ subtotalCents }: { subtotalCents: number }): Promise<CoinflowTotals> {
    return { subtotalCents, cardCents: 75, chargebackProtectionCents: 48, gasCents: 4, networkCents: 0, fxCents: 0, totalCents: subtotalCents + 127 };
  }
  async createCheckoutLink(input: CheckoutLinkInput) {
    this.links.push(input);
    return `https://sandbox.coinflow.cash/checkout/${input.purchaseId}`;
  }
  async getPayment(id: string) {
    return this.payments.get(id) ?? null;
  }
  async listRecentPayments() {
    return [...this.payments.values()];
  }
  /** Simulates the user having paid on the Coinflow screen. */
  pay(purchaseId: string, cents: number, status = 'SETTLED', signature: string | null = `0x${randomUUID().replace(/-/g, '').repeat(2)}`) {
    const p: CoinflowPayment = { paymentId: `pay_${randomUUID()}`, status, signature, subtotalCents: cents, purchaseId };
    this.payments.set(p.paymentId, p);
    return p;
  }
}

class FakeChain {
  transfers = new Map<string, TransferCheck>();
  statuses = new Map<string, 'confirmed' | 'reverted' | 'pending' | 'not_found'>();
  sends: { to: Address; amount: bigint; hash: Hash }[] = [];
  sendDelayMs = 0;
  /** If set, the network answers with that error when broadcasting. */
  rejection: string | null = null;
  treasuryAddress = () => TREASURY;
  usdcTransferTo = async (hash: Hash, to: Address): Promise<TransferCheck> => {
    expect(to).toBe(TREASURY);
    return this.transfers.get(hash) ?? { state: 'not_found' };
  };
  sendUsdc = async (to: Address, amount: bigint, onSigned: (h: Hash) => void | Promise<void>): Promise<SendResult> => {
    // Unique across the whole run, as on the real network (the database requires one hash per forward).
    const hash = `0x${randomUUID().replace(/-/g, '')}${randomUUID().replace(/-/g, '')}` as Hash;
    await onSigned(hash);
    if (this.rejection) return { state: 'rejected', hash, error: this.rejection };
    if (this.sendDelayMs) await new Promise((r) => setTimeout(r, this.sendDelayMs));
    this.sends.push({ to, amount, hash });
    this.statuses.set(hash, 'pending');
    return { state: 'broadcast', hash };
  };
  txStatus = async (hash: Hash) => this.statuses.get(hash) ?? 'not_found';
}

function setup() {
  const coinflow = new FakeCoinflow();
  const chain = new FakeChain();
  const clock = fakeClock(Date.now());
  const deps: PurchaseDeps = { coinflow, chain, now: clock.now };
  const user: SessionUser = { id: `did:privy:${randomUUID()}`, email: 'ana@example.com', walletAddress: `0x${randomUUID().replace(/-/g, '').padEnd(40, '1')}` as Address };
  return { coinflow, chain, clock, deps, user };
}

const settled = (pay: CoinflowPayment, cents: number) => ({
  eventType: 'Settled',
  category: 'Purchase',
  data: { id: pay.paymentId, signature: pay.signature, subtotal: { cents }, webhookInfo: { purchaseId: pay.purchaseId } },
});

describe('Add funds: amounts and cap (criterion 2)', () => {
  it('validates the amount', () => {
    expect(() => parseAmount('4.99')).toThrow(PurchaseError);
    expect(() => parseAmount('5.001')).toThrow(/2 decimals/);
    expect(() => parseAmount('abc')).toThrow(PurchaseError);
    expect(parseAmount('5')).toEqual({ amount: usdc(5), cents: 500 });
    expect(parseAmount('10.50')).toEqual({ amount: usdc(10.5), cents: 1050 });
  });

  it('maximum per purchase: 100 USDC by default (Coinflow sandbox limit), configurable', () => {
    const saved = process.env.PURCHASE_MAX_USDC;
    try {
      delete process.env.PURCHASE_MAX_USDC;
      expect(parseAmount('100')).toEqual({ amount: usdc(100), cents: 10000 });
      expect(() => parseAmount('100.01')).toThrow('The maximum per purchase is 100.00 USDC');
      process.env.PURCHASE_MAX_USDC = '150';
      expect(parseAmount('150').cents).toBe(15000);
      expect(() => parseAmount('150.01')).toThrow(PurchaseError);
    } finally {
      if (saved === undefined) delete process.env.PURCHASE_MAX_USDC;
      else process.env.PURCHASE_MAX_USDC = saved;
    }
  });

  it('an amount above the maximum creates no purchase and uses no allowance', async () => {
    const { deps, user } = setup();
    await expect(startPurchase(user, '200', deps)).rejects.toThrow('The maximum per purchase is 100.00 USDC');
    expect((await quotePurchase(user, '10', deps)).remainingTodayUsdc).toBe('200.00');
  });

  it('quotes with Coinflow fees and respects the 200 USDC cap per 24 h', async () => {
    const { deps, user, coinflow } = setup();
    const q = await quotePurchase(user, '10', deps);
    expect(q).toMatchObject({ amountUsdc: '10.00', totalUsd: '11.27', remainingTodayUsdc: '200.00', fees: { total: '1.27', card: '0.75' } });

    // Paid purchases of 100 and 50 (maximum 100 per purchase): 50 of allowance left.
    for (const [amount, cents] of [['100', 10000], ['50', 5000]] as const) {
      const { purchase } = await startPurchase(user, amount, deps);
      const pay = coinflow.pay(purchase.id, cents, 'AUTHORIZED', null);
      await applyWebhook({ eventType: 'Card Payment Authorized', data: { id: pay.paymentId, webhookInfo: { purchaseId: purchase.id } } }, deps);
      expect((await getPurchase(purchase.id))?.status).toBe('processing');
    }

    await expect(quotePurchase(user, '60', deps)).rejects.toThrow('You can add up to 50.00 USDC more today');
    await expect(startPurchase(user, '60', deps)).rejects.toThrow(PurchaseError);
    expect((await quotePurchase(user, '50', deps)).remainingTodayUsdc).toBe('50.00');
  });

  it('a live payment link counts toward the cap; an expired one does not', async () => {
    const { deps, user, clock } = setup();
    await startPurchase(user, '100', deps);
    await startPurchase(user, '50', deps);
    // Opening another link above the cap is not allowed while the earlier ones are still live.
    await expect(startPurchase(user, '100', deps)).rejects.toThrow('You can add up to 50.00 USDC more today');
    clock.advance(LINK_COUNTS_MS + 1000);
    expect((await quotePurchase(user, '100', deps)).remainingTodayUsdc).toBe('200.00');
  });

  it('if Coinflow does not create the link, the purchase uses no allowance', async () => {
    const { deps, user, coinflow } = setup();
    coinflow.createCheckoutLink = async () => {
      const { CoinflowHttpError } = await import('@/server/providers/coinflow/http');
      throw new CoinflowHttpError(502, null);
    };
    await expect(startPurchase(user, '100', deps)).rejects.toMatchObject({ httpStatus: 502 });
    expect((await quotePurchase(user, '100', deps)).remainingTodayUsdc).toBe('200.00');
  });
});

describe('Add funds: full flow', () => {
  it('payment approved → treasury receives → forward to the Privy wallet → deposited (criteria 5 and 12)', async () => {
    const { deps, user, coinflow, chain } = setup();
    const { purchase, checkoutUrl } = await startPurchase(user, '10', deps);
    expect(checkoutUrl).toContain(purchase.id);
    expect(coinflow.links[0]).toMatchObject({ purchaseId: purchase.id, wallet: user.walletAddress, email: user.email, subtotalCents: 1000 });

    const pay = coinflow.pay(purchase.id, 1000);
    expect(await applyWebhook(settled(pay, 1000), deps)).toBe('processed');
    // Settlement is not on the network yet: it stays paid, with no forward.
    expect((await getPurchase(purchase.id))?.status).toBe('paid');
    expect(chain.sends).toHaveLength(0);

    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 3 });
    let p = await advancePurchase(purchase.id, deps);
    expect(p.status).toBe('forwarding');
    expect(chain.sends).toEqual([{ to: user.walletAddress, amount: usdc(10), hash: p.forwardTxHash }]);

    chain.statuses.set(p.forwardTxHash!, 'confirmed');
    p = await advancePurchase(purchase.id, deps);
    expect(p.status).toBe('deposited');
    expect(p.depositedAt).not.toBeNull();
  });

  it('card declined → failed with one of the 4 messages (criterion 6)', async () => {
    const { deps, user } = setup();
    const { purchase } = await startPurchase(user, '25', deps);
    await applyWebhook(
      { eventType: 'Card Payment Declined', data: { id: 'pay_declined_' + purchase.id, webhookInfo: { purchaseId: purchase.id }, declineCode: '51', declineDescription: 'Insufficient funds' } },
      deps,
    );
    const p = await getPurchase(purchase.id);
    expect(p).toMatchObject({ status: 'failed', failureCategory: 'insufficient_funds' });
  });

  it('authorized and under review are not failures (criterion 7)', async () => {
    const { deps, user, coinflow } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000, 'AUTHORIZED', null);
    await applyWebhook({ eventType: 'Card Payment Authorized', data: { id: pay.paymentId, webhookInfo: { purchaseId: purchase.id } } }, deps);
    expect((await getPurchase(purchase.id))?.status).toBe('processing');
    await applyWebhook({ eventType: 'Payment Pending Review', data: { id: pay.paymentId } }, deps);
    expect((await getPurchase(purchase.id))?.status).toBe('in_review');
  });

  it('refund after depositing → refunded, without touching the balance', async () => {
    const { deps, user, coinflow, chain } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000);
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 2 });
    await applyWebhook(settled(pay, 1000), deps);
    chain.statuses.set((await getPurchase(purchase.id))!.forwardTxHash!, 'confirmed');
    expect((await advancePurchase(purchase.id, deps)).status).toBe('deposited');

    await applyWebhook({ eventType: 'Refund', data: { id: 'refund_1', paymentId: pay.paymentId } }, deps);
    expect((await getPurchase(purchase.id))?.status).toBe('refunded');
    expect(chain.sends).toHaveLength(1);
  });
});

describe('Add funds: webhooks (criterion 13)', () => {
  it('validates the key in constant time', () => {
    expect(webhookAuthorized('secret-key', 'secret-key')).toBe(true);
    expect(webhookAuthorized('secret-kez', 'secret-key')).toBe(false);
    expect(webhookAuthorized('short', 'secret-key')).toBe(false);
    expect(webhookAuthorized(null, 'secret-key')).toBe(false);
    expect(webhookAuthorized('anything', null)).toBe(false);
  });

  it('a repeated webhook does not change the result or forward twice', async () => {
    const { deps, user, coinflow, chain } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000);
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 5 });
    expect(await applyWebhook(settled(pay, 1000), deps)).toBe('processed');
    expect(await applyWebhook(settled(pay, 1000), deps)).toBe('duplicate');
    expect(chain.sends).toHaveLength(1);
  });

  it('a charge with no amount in the webhook is verified against Coinflow before linking it', async () => {
    const { deps, user, coinflow } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const wrong = coinflow.pay(purchase.id, 999);
    expect(await applyWebhook({ eventType: 'Settled', data: { id: wrong.paymentId, webhookInfo: { purchaseId: purchase.id } } }, deps)).toBe('ignored');
    expect((await getPurchase(purchase.id))?.coinflowPaymentId).toBeNull();
  });

  it('a signature that is not a hash (Coinflow internal id) is not used: the real hash comes from the API', async () => {
    const { deps, user, coinflow, chain } = setup();
    const { purchase } = await startPurchase(user, '50', deps);
    const pay = coinflow.pay(purchase.id, 5000);
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(50), confirmations: 3 });
    const webhook = settled(pay, 5000);
    webhook.data.signature = '3bcc842f-fecd-4008-abc8-4c393a239e6e';
    expect(await applyWebhook(webhook, deps)).toBe('processed');
    const p = await getPurchase(purchase.id);
    expect(p?.settleTxHash).toBe(pay.signature);
    expect(chain.sends).toHaveLength(1);
  });

  it('a purchase with an invalid signature already stored is repaired when queried', async () => {
    const { updatePurchase } = await import('@/server/purchases/store');
    const { deps, user, coinflow, chain } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000);
    await bindPayment(user, purchase.id, pay.paymentId, deps);
    // State left by the previous version: internal id stored as the hash.
    await updatePurchase(purchase.id, { settleTxHash: 'not-a-hash-uuid' }, Date.now());
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 3 });
    const fixed = await advancePurchase(purchase.id, deps);
    expect(fixed.settleTxHash).toBe(pay.signature);
    expect(chain.sends).toHaveLength(1);
  });

  it('ignores unknown payments and invalid bodies', async () => {
    const { deps } = setup();
    expect(await applyWebhook({ eventType: 'Settled', data: { id: `pay_${randomUUID()}` } }, deps)).toBe('ignored');
    expect(await applyWebhook({ hello: 'world' }, deps)).toBe('invalid');
  });
});

describe('Add funds: the forward (criteria 14 and 15)', () => {
  it('does not forward if the treasury received a different amount', async () => {
    const { deps, user, coinflow, chain } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000);
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(9.5), confirmations: 5 });
    await applyWebhook(settled(pay, 1000), deps);
    const p = await advancePurchase(purchase.id, deps);
    expect(p.status).toBe('delayed');
    expect(p.notice).toMatch(/^Mismatch/);
    expect(chain.sends).toHaveLength(0);
    // The screen must not promise that it goes on by itself, nor show the internal difference.
    expect(toPublic(p)).toMatchObject({ held: true, notice: expect.not.stringMatching(/Mismatch|9\.5/) });
  });

  it('does not forward two purchases with the same on-chain settlement', async () => {
    const { deps, user, coinflow, chain } = setup();
    const a = (await startPurchase(user, '10', deps)).purchase;
    const b = (await startPurchase(user, '10', deps)).purchase;
    const payA = coinflow.pay(a.id, 1000);
    const payB = coinflow.pay(b.id, 1000, 'SETTLED', payA.signature);
    chain.transfers.set(payA.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 3 });
    await applyWebhook(settled(payA, 1000), deps);
    await applyWebhook(settled(payB, 1000), deps);
    expect(chain.sends).toHaveLength(1);
    expect((await getPurchase(b.id))?.notice).toMatch(/already used/);
  });

  it('does not forward with fewer than 2 confirmations', async () => {
    const { deps, user, coinflow, chain } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000);
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 1 });
    await applyWebhook(settled(pay, 1000), deps);
    expect((await advancePurchase(purchase.id, deps)).status).toBe('paid');
    expect(chain.sends).toHaveLength(0);
  });

  it('does not forward if the payment reported by the browser belongs to another purchase', async () => {
    const { deps, user, coinflow } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const other = coinflow.pay(randomUUID(), 1000);
    await expect(bindPayment(user, purchase.id, other.paymentId, deps)).rejects.toMatchObject({ httpStatus: 409 });
    const wrongAmount = coinflow.pay(purchase.id, 999);
    await expect(bindPayment(user, purchase.id, wrongAmount.paymentId, deps)).rejects.toMatchObject({ httpStatus: 409 });
  });

  it('simultaneous queries forward only once', async () => {
    const { deps, user, coinflow, chain } = setup();
    chain.sendDelayMs = 30;
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000);
    await bindPayment(user, purchase.id, pay.paymentId, deps);
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 4 });
    await Promise.all(Array.from({ length: 6 }, () => advancePurchase(purchase.id, deps)));
    expect(chain.sends).toHaveLength(1);
  });
});

describe('Add funds: replaced forward attempt', () => {
  it('an old attempt that was already released cannot save its hash or broadcast', async () => {
    const { saveForwardHash } = await import('@/server/purchases/store');
    const { deps, user, coinflow, chain, clock } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000);
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 3 });
    // Attempt 1 reserved; another process releases it and reserves attempt 2.
    const realSend = chain.sendUsdc;
    chain.sendUsdc = async () => {
      throw new Error('crashed before signing');
    };
    await advancePurchase(purchase.id, deps);
    chain.sendUsdc = realSend;
    clock.advance(4 * 60 * 1000);
    await advancePurchase(purchase.id, deps); // releases attempt 1
    await advancePurchase(purchase.id, deps); // attempt 2: it broadcasts
    expect(chain.sends).toHaveLength(1);
    // Attempt 1 "revives" and tries to save its hash: it cannot.
    expect(await saveForwardHash(purchase.id, 1, `0x${'12'.repeat(32)}`, Date.now())).toBe(false);
  });
});

describe('Add funds: delays and lost webhooks (criteria 16 and 17)', () => {
  it('a paid purchase nobody reported is still found after more than an hour', async () => {
    const { deps, user, coinflow, chain, clock } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    clock.advance(70 * 60 * 1000);
    const pay = coinflow.pay(purchase.id, 1000);
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 3 });
    const p = await advancePurchase(purchase.id, deps);
    expect(p.coinflowPaymentId).toBe(pay.paymentId);
    expect(chain.sends).toHaveLength(1);
  });

  it('once the link has expired, the Coinflow lookup is spaced out', async () => {
    const { deps, user, coinflow, clock } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    clock.advance(LINK_COUNTS_MS + 1000);
    let calls = 0;
    const list = coinflow.listRecentPayments.bind(coinflow);
    coinflow.listRecentPayments = async () => {
      calls++;
      return list();
    };
    await advancePurchase(purchase.id, deps);
    await advancePurchase(purchase.id, deps);
    expect(calls).toBe(1);
    clock.advance(5 * 60 * 1000);
    await advancePurchase(purchase.id, deps);
    expect(calls).toBe(2);
  });

  it('after 10 minutes with no deposit it shows delayed, and carries on if it arrives later', async () => {
    const { deps, user, coinflow, chain, clock } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000);
    await applyWebhook(settled(pay, 1000), deps);
    clock.advance(DELAY_AFTER_MS + 1000);
    expect((await advancePurchase(purchase.id, deps)).status).toBe('delayed');

    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 3 });
    const p = await advancePurchase(purchase.id, deps);
    expect(chain.sends).toHaveLength(1);
    chain.statuses.set(p.forwardTxHash!, 'confirmed');
    expect((await advancePurchase(purchase.id, deps)).status).toBe('deposited');
  });

  it('a paid purchase is delivered even if the user comes back days later', async () => {
    const { deps, user, coinflow, chain, clock } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000);
    await applyWebhook(settled(pay, 1000), deps); // paid, but the USDC isn't in the treasury yet
    clock.advance(3 * 24 * 60 * 60 * 1000);
    // Checkouts opened later and never paid don't push it out of the ones to check.
    for (let n = 0; n < 11; n++) await startPurchase(user, '5', deps);
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 3 });
    await listUserPurchases(user, deps);
    expect(chain.sends).toHaveLength(1);
    expect((await getPurchase(purchase.id))?.forwardStatus).toBe('pending');
  });

  it('with no webhook or browser notice, the purchase still arrives by querying Coinflow', async () => {
    const { deps, user, coinflow, chain } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000);
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 3 });

    let p = await advancePurchase(purchase.id, deps);
    expect(p.coinflowPaymentId).toBe(pay.paymentId);
    expect(p.status).toBe('forwarding');
    chain.statuses.set(p.forwardTxHash!, 'confirmed');
    p = await advancePurchase(purchase.id, deps);
    expect(p.status).toBe('deposited');
  });

  it('a forward the network does not show is NOT forwarded again: it is left for review', async () => {
    const { deps, user, coinflow, chain, clock } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000);
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 3 });
    const first = await advancePurchase(purchase.id, deps);
    chain.statuses.set(first.forwardTxHash!, 'not_found');
    clock.advance(11 * 60 * 1000);
    const p = await advancePurchase(purchase.id, deps);
    expect(p).toMatchObject({ status: 'delayed', forwardStatus: 'pending' });
    expect(p.notice).toMatch(/^Review/);
    await advancePurchase(purchase.id, deps);
    expect(chain.sends).toHaveLength(1);
    // If it shows up later, it is confirmed.
    chain.statuses.set(first.forwardTxHash!, 'confirmed');
    expect((await advancePurchase(purchase.id, deps)).status).toBe('deposited');
  });

  it('a rejection with no certainty is NOT forwarded again: the transaction may have gone out (double payment)', async () => {
    const { deps, user, coinflow, chain } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000);
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 3 });
    chain.rejection = 'nonce too low: next nonce 6, tx nonce 5';
    const first = await advancePurchase(purchase.id, deps);
    expect(first).toMatchObject({ status: 'forwarding', forwardStatus: 'pending', forwardAttempts: 1 });

    chain.rejection = null; // a second send would go out without problems
    await advancePurchase(purchase.id, deps);
    expect(chain.sends).toHaveLength(0);
    // It had gone out: confirmed with the same hash.
    chain.statuses.set(first.forwardTxHash!, 'confirmed');
    expect(await advancePurchase(purchase.id, deps)).toMatchObject({ status: 'deposited', forwardTxHash: first.forwardTxHash });
  });

  it('a rejection with certainty (treasury without POL) moved nothing and is retried', async () => {
    const { deps, user, coinflow, chain } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000);
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 3 });
    chain.rejection = 'insufficient funds for gas * price + value: balance 0';
    expect(await advancePurchase(purchase.id, deps)).toMatchObject({ status: 'forwarding', forwardStatus: 'failed' });

    chain.rejection = null;
    expect(await advancePurchase(purchase.id, deps)).toMatchObject({ forwardStatus: 'pending', forwardAttempts: 2 });
    expect(chain.sends).toHaveLength(1);
  });

  it('a reverted forward (certain that nothing moved) is retried', async () => {
    const { deps, user, coinflow, chain } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000);
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 3 });
    const first = await advancePurchase(purchase.id, deps);
    chain.statuses.set(first.forwardTxHash!, 'reverted');
    expect((await advancePurchase(purchase.id, deps)).forwardStatus).toBe('failed');
    const retried = await advancePurchase(purchase.id, deps);
    expect(chain.sends).toHaveLength(2);
    expect(retried.forwardAttempts).toBe(2);
  });

  it('a reserved forward that never saved a hash (nothing was broadcast) is retried', async () => {
    const { deps, user, coinflow, chain, clock } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000);
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 3 });
    // The first attempt fails to save the hash: sendTreasuryTx does not broadcast if onSigned fails.
    const realSend = chain.sendUsdc;
    chain.sendUsdc = async () => {
      throw new Error('db write failed');
    };
    const stuck = await advancePurchase(purchase.id, deps);
    expect(stuck).toMatchObject({ forwardStatus: 'pending', forwardTxHash: null });
    chain.sendUsdc = realSend;
    // Just reserved: it could still be in progress, so it is not released.
    expect((await advancePurchase(purchase.id, deps)).forwardStatus).toBe('pending');
    expect(chain.sends).toHaveLength(0);
    clock.advance(4 * 60 * 1000);
    await advancePurchase(purchase.id, deps); // once the margin has passed, it detects the attempt with no hash and releases it
    const p = await advancePurchase(purchase.id, deps);
    expect(chain.sends).toHaveLength(1);
    expect(p.forwardTxHash).toBe(chain.sends[0].hash);
  });
});

// The connection drops right after paying: the browser never sees the result, the user goes back and pays again.
describe('Add funds: starting again after a checkout with no known result', () => {
  it('if Coinflow already has the payment, it returns that purchase and opens no other checkout', async () => {
    const { coinflow, deps, user } = setup();
    const { purchase } = await startPurchase(user, '25', deps);
    coinflow.pay(purchase.id, 2500, 'AUTHORIZED');
    const again = startPurchase(user, '25', deps, [purchase.id]);
    await expect(again).rejects.toMatchObject({ code: 'payment_found', httpStatus: 409, purchase: { id: purchase.id, status: 'processing' } });
    expect(coinflow.links).toHaveLength(1);
  });

  it('also when the new amount is different', async () => {
    const { coinflow, deps, user } = setup();
    const { purchase } = await startPurchase(user, '25', deps);
    coinflow.pay(purchase.id, 2500);
    await expect(startPurchase(user, '10', deps, [purchase.id])).rejects.toMatchObject({ code: 'payment_found' });
  });

  it('a payment in a state we do not know yet counts as a payment', async () => {
    const { coinflow, deps, user } = setup();
    const { purchase } = await startPurchase(user, '25', deps);
    coinflow.pay(purchase.id, 2500, 'SOMETHING_NEW', null);
    await expect(startPurchase(user, '25', deps, [purchase.id])).rejects.toMatchObject({ code: 'payment_found' });
  });

  it('a declined card followed by a good one on the same checkout counts as paid', async () => {
    const { coinflow, deps, user } = setup();
    const { purchase } = await startPurchase(user, '25', deps);
    coinflow.pay(purchase.id, 2500, 'FAILED', null);
    const good = coinflow.pay(purchase.id, 2500, 'AUTHORIZED', null);
    await expect(startPurchase(user, '25', deps, [purchase.id])).rejects.toMatchObject({
      code: 'payment_found',
      purchase: { status: 'processing', coinflowPaymentId: good.paymentId },
    });
  });

  it('if the purchase was already marked failed, the later payment still stops a new checkout', async () => {
    const { coinflow, deps, user } = setup();
    const { purchase } = await startPurchase(user, '25', deps);
    coinflow.pay(purchase.id, 2500, 'FAILED', null);
    expect((await advancePurchase(purchase.id, deps)).status).toBe('failed');
    coinflow.pay(purchase.id, 2500, 'AUTHORIZED', null);
    const error = await startPurchase(user, '25', deps, [purchase.id]).catch((e) => e);
    // No purchase in the answer: it would be shown as "you were not charged".
    expect(error).toMatchObject({ code: 'payment_found', purchase: undefined });
    expect(coinflow.links).toHaveLength(1);
  });

  it('the same payment that was declined does not stop a retry, even if the list still shows its old status', async () => {
    const { coinflow, deps, user } = setup();
    const { purchase } = await startPurchase(user, '25', deps);
    const declined = coinflow.pay(purchase.id, 2500, 'FAILED', null);
    expect((await advancePurchase(purchase.id, deps)).status).toBe('failed');
    coinflow.payments.set(declined.paymentId, { ...declined, status: 'AUTHORIZED' });
    await expect(startPurchase(user, '25', deps, [purchase.id])).resolves.toMatchObject({ purchase: { status: 'created' } });
  });

  it('a declined payment that ends up charged under the same id stops a new checkout', async () => {
    const { coinflow, deps, user } = setup();
    const { purchase } = await startPurchase(user, '25', deps);
    const declined = coinflow.pay(purchase.id, 2500, 'FAILED', null);
    expect((await advancePurchase(purchase.id, deps)).status).toBe('failed');
    coinflow.payments.set(declined.paymentId, { ...declined, status: 'SETTLED' });
    await expect(startPurchase(user, '25', deps, [purchase.id])).rejects.toMatchObject({ code: 'payment_found' });
  });

  it('finds it among several unfinished checkouts', async () => {
    const { coinflow, deps, user } = setup();
    const first = await startPurchase(user, '10', deps);
    const second = await startPurchase(user, '10', deps, [first.purchase.id]);
    coinflow.pay(first.purchase.id, 1000);
    const again = startPurchase(user, '10', deps, [first.purchase.id, second.purchase.id]);
    await expect(again).rejects.toMatchObject({ code: 'payment_found', purchase: { id: first.purchase.id } });
  });

  it('if the webhook already moved it, it is returned without asking Coinflow', async () => {
    const { coinflow, deps, user } = setup();
    const { purchase } = await startPurchase(user, '25', deps);
    await applyWebhook(settled(coinflow.pay(purchase.id, 2500), 2500), deps);
    coinflow.listRecentPayments = async () => {
      throw new Error('must not ask');
    };
    await expect(startPurchase(user, '25', deps, [purchase.id])).rejects.toMatchObject({ code: 'payment_found' });
  });

  it('if it was never paid, or the card was declined, a new checkout opens', async () => {
    const { coinflow, deps, user } = setup();
    const { purchase } = await startPurchase(user, '25', deps);
    const second = await startPurchase(user, '25', deps, [purchase.id]);
    coinflow.pay(second.purchase.id, 2500, 'FAILED', null);
    const third = await startPurchase(user, '25', deps, [purchase.id, second.purchase.id]);
    expect(new Set([purchase.id, second.purchase.id, third.purchase.id]).size).toBe(3);
  });

  it('if Coinflow cannot be asked, nothing is opened', async () => {
    const { coinflow, deps, user } = setup();
    const { purchase } = await startPurchase(user, '25', deps);
    coinflow.listRecentPayments = async () => {
      throw new CoinflowHttpError(503, 'down');
    };
    await expect(startPurchase(user, '25', deps, [purchase.id])).rejects.toMatchObject({ code: 'provider', httpStatus: 502 });
    expect(coinflow.links).toHaveLength(1);
  });

  it("ignores ids that don't exist or belong to someone else, and tells nothing about them", async () => {
    const { coinflow, deps, user } = setup();
    const other = { ...user, id: `did:privy:${randomUUID()}` };
    const { purchase } = await startPurchase(other, '25', deps);
    coinflow.pay(purchase.id, 2500);
    await expect(startPurchase(user, '25', deps, [purchase.id, randomUUID(), 'not-a-uuid'])).resolves.toMatchObject({ purchase: { status: 'created' } });
  });

  it('a second purchase the user really wants is not blocked', async () => {
    const { coinflow, deps, user } = setup();
    const { purchase } = await startPurchase(user, '25', deps);
    coinflow.pay(purchase.id, 2500);
    // The browser saw the result of the first one, so it doesn't list it.
    await expect(startPurchase(user, '25', deps)).resolves.toMatchObject({ purchase: { status: 'created' } });
  });
});
