/**
 * Virtual card (specs/004-virtual-card-immersve): balance mirror, test payments and refunds
 * (ADR 0013). Immersve and the network are fake; the database and EIP-3009 signatures are real.
 */
import { describe, expect, it, vi } from 'vitest';
import type { Hex } from 'viem';
import { completeLogin, createCard, getCardState, setFrozen, startLogin } from '@/server/cards/flow';
import { listCardPayments, MAX_PAYMENTS_PER_DAY, refundPayment, startPayment, submitPayment } from '@/server/cards/payments';
import { cardActivityFor } from '@/server/cards/activity';
import { activityFor } from '@/server/activity';
import type { CardDeps } from '@/server/cards/session';
import { getPayment } from '@/server/cards/store';
import { query } from '@/server/db';
import { fakeChain, fakeProvider, newUser, TREASURY } from './cards.fakes';
import { fakeClock } from './helpers';

vi.stubEnv('CARD_TOKEN_ENCRYPTION_KEY', 'c'.repeat(64));

const USDC = (n: number) => BigInt(Math.round(n * 100)) * 10_000n;

async function setup(opts: { mirror?: boolean; wallet?: number } = {}) {
  const clock = fakeClock(Date.now());
  const { provider, state } = fakeProvider(clock);
  const { chain, deps: chainDeps } = fakeChain();
  const deps: CardDeps = { provider, chain: chainDeps, mirrorEnabled: () => opts.mirror ?? true, authorizationTtlSeconds: 900, now: clock.now };
  const u = newUser();
  chain.set(u.user.walletAddress, USDC(opts.wallet ?? 42.5));
  chain.set(TREASURY, USDC(1000));
  const { requestId, message } = await startLogin(u.user, deps);
  await completeLogin(u.user, { requestId, message, signature: await u.account.signMessage({ message }) }, deps);
  state.kyc = 'approved';
  await createCard(u.user, { phone: '+64211234567', nickname: '' }, deps);
  return { clock, state, chain, deps, ...u };
}
type S = Awaited<ReturnType<typeof setup>>;

let keyN = 0;
async function pay(s: S, amountUsdc: string, merchant = 'Test Store') {
  const { payment, typedData } = await startPayment(s.user, { merchant, amountUsdc, idempotencyKey: `k${++keyN}` }, s.deps);
  const signature = await s.account.signTypedData({ ...typedData, message: { ...typedData.message, value: BigInt(typedData.message.value), validAfter: BigInt(typedData.message.validAfter), validBefore: BigInt(typedData.message.validBefore) } });
  return { payment, signature: signature as Hex };
}

describe('mirror: the card balance is the wallet balance (criteria 5, 6)', () => {
  it('matches the wallet when the card is opened, and follows it when USDC comes in or goes out', async () => {
    const s = await setup();
    let state = await getCardState(s.user, s.deps);
    expect(state).toMatchObject({ stage: 'active', availableUsdc: '42.5', mirror: 'synced' });
    expect(s.state.balance).toBe(USDC(42.5));

    s.chain.set(s.user.walletAddress, USDC(62.5)); // a transfer arrived
    state = await getCardState(s.user, s.deps);
    expect(s.state.balance).toBe(USDC(62.5));
    expect(state.availableUsdc).toBe('62.5');

    s.chain.set(s.user.walletAddress, USDC(52.5)); // sent USDC
    await getCardState(s.user, s.deps);
    expect(s.state.balance).toBe(USDC(52.5));
    expect(s.state.withdrawals).toEqual([USDC(10)]);
  });

  it('does nothing when the mirror is off (production)', async () => {
    const s = await setup({ mirror: false });
    expect((await getCardState(s.user, s.deps)).mirror).toBe('off');
    expect(s.state.deposits).toEqual([]);
    await expect(startPayment(s.user, { merchant: 'X', amountUsdc: '1', idempotencyKey: 'a' }, s.deps)).rejects.toMatchObject({ code: 'not_available', httpStatus: 404 });
  });
});

describe('test payment (criterion 10)', () => {
  it('signs to the treasury, Immersve approves, and wallet, card and treasury all move exactly once', async () => {
    const s = await setup();
    const { payment, signature } = await pay(s, '2.00');
    expect(payment.status).toBe('created');
    expect(payment.authorization).toMatchObject({ from: s.user.walletAddress, to: TREASURY, value: '2000000' });

    const done = await submitPayment(s.user, payment.id, signature, s.deps);
    expect(done.status).toBe('collected');
    expect(s.state.charges.map((c) => [c.kind, c.units])).toEqual([['purchase', USDC(2)]]);
    expect(s.chain.submitted).toHaveLength(1);
    expect(s.chain.balanceOf(s.user.walletAddress)).toBe(USDC(40.5));
    expect(s.chain.balanceOf(TREASURY)).toBe(USDC(1002));

    const state = await getCardState(s.user, s.deps);
    expect(state.availableUsdc).toBe('40.5');
    expect(s.state.balance).toBe(USDC(40.5));
    expect((await listCardPayments(s.user, s.deps))[0]).toMatchObject({ merchant: 'Test Store', status: 'collected' });
    expect(await cardActivityFor(s.user.id, 10)).toEqual([expect.objectContaining({ type: 'transfer', title: 'Card purchase', description: 'Test Store', amountUsdc: '2', status: 'confirmed' })]);
  });

  it('while the USDC is on its way, the card does not get it back', async () => {
    const s = await setup();
    s.chain.autoConfirm = false;
    const { payment, signature } = await pay(s, '2.00');
    expect((await submitPayment(s.user, payment.id, signature, s.deps)).status).toBe('collecting');
    // The network still shows 42.50 in the wallet, but the payment has already left the card.
    const state = await getCardState(s.user, s.deps);
    expect(s.state.balance).toBe(USDC(40.5));
    expect(state.availableUsdc).toBe('40.5');
  });

  it('a second submit or a double click charges and broadcasts once (criterion 13)', async () => {
    const s = await setup();
    const { payment, signature } = await pay(s, '2.00');
    await Promise.all([1, 2, 3].map(() => submitPayment(s.user, payment.id, signature, s.deps).catch(() => null)));
    await submitPayment(s.user, payment.id, signature, s.deps);
    expect(s.state.charges).toHaveLength(1);
    expect(s.chain.submitted).toHaveLength(1);
  });

  it('the same idempotency key returns the same payment; another one waits for the first (criterion 13)', async () => {
    const s = await setup();
    const a = await startPayment(s.user, { merchant: 'Test Store', amountUsdc: '2', idempotencyKey: 'same' }, s.deps);
    const b = await startPayment(s.user, { merchant: 'Test Store', amountUsdc: '2', idempotencyKey: 'same' }, s.deps);
    expect(b.payment.id).toBe(a.payment.id);
    await expect(startPayment(s.user, { merchant: 'Test Store', amountUsdc: '3', idempotencyKey: 'same' }, s.deps)).rejects.toMatchObject({ code: 'idempotency_conflict' });
    // Another payment replaces the one that was never signed (it moved nothing)…
    const other = await startPayment(s.user, { merchant: 'Other', amountUsdc: '1', idempotencyKey: 'other' }, s.deps);
    expect((await getPayment(a.payment.id))?.status).toBe('expired');
    // …but while an already-signed one is still in progress, the next one waits.
    await query(`UPDATE card_payments SET status = 'signed' WHERE id = $1`, [other.payment.id]);
    await expect(startPayment(s.user, { merchant: 'Third', amountUsdc: '1', idempotencyKey: 'third' }, s.deps)).rejects.toMatchObject({ code: 'payment_in_progress', httpStatus: 409 });
  });

  it('validates store and amount (0.01 to 100.00, 2 decimals)', async () => {
    const s = await setup();
    for (const amountUsdc of ['0', '0.001', '100.01', 'abc', '-1']) {
      await expect(startPayment(s.user, { merchant: 'X', amountUsdc, idempotencyKey: `v${amountUsdc}` }, s.deps)).rejects.toMatchObject({ code: 'invalid_amount' });
    }
    await expect(startPayment(s.user, { merchant: ' ', amountUsdc: '1', idempotencyKey: 'm1' }, s.deps)).rejects.toMatchObject({ code: 'invalid_request' });
    await expect(startPayment(s.user, { merchant: 'x'.repeat(41), amountUsdc: '1', idempotencyKey: 'm2' }, s.deps)).rejects.toMatchObject({ code: 'invalid_request' });
  });
});

describe('payments that move no USDC (criterion 11)', () => {
  it('above the balance: refused before signing', async () => {
    const s = await setup();
    await expect(startPayment(s.user, { merchant: 'X', amountUsdc: '50', idempotencyKey: 'big' }, s.deps)).rejects.toMatchObject({ code: 'insufficient_balance' });
    expect(s.chain.submitted).toHaveLength(0);
  });

  it('frozen card: declined, nothing broadcast (criterion 9)', async () => {
    const s = await setup();
    await setFrozen(s.user, true, s.deps);
    const { payment, signature } = await pay(s, '2.00');
    const done = await submitPayment(s.user, payment.id, signature, s.deps);
    expect(done).toMatchObject({ status: 'declined', declineReason: 'Card frozen' });
    expect(s.chain.submitted).toHaveLength(0);
    expect(s.chain.balanceOf(s.user.walletAddress)).toBe(USDC(42.5));
    // On unfreezing, the next payment goes through.
    await setFrozen(s.user, false, s.deps);
    const next = await pay(s, '1.00');
    expect((await submitPayment(s.user, next.payment.id, next.signature, s.deps)).status).toBe('collected');
  });

  it('declined by Immersve: nothing broadcast', async () => {
    const s = await setup();
    s.state.declineNext = 'Declined by the card network';
    const { payment, signature } = await pay(s, '2.00');
    expect(await submitPayment(s.user, payment.id, signature, s.deps)).toMatchObject({ status: 'declined', declineReason: 'Declined by the card network' });
    expect(s.chain.submitted).toHaveLength(0);
    expect(s.chain.balanceOf(s.user.walletAddress)).toBe(USDC(42.5));
  });

  it('never signed: expires, frees the slot, nothing moves', async () => {
    const s = await setup();
    const { payment } = await pay(s, '2.00');
    s.clock.advance(16 * 60 * 1000);
    await getCardState(s.user, s.deps);
    expect((await getPayment(payment.id))?.status).toBe('expired');
    await expect(startPayment(s.user, { merchant: 'X', amountUsdc: '1', idempotencyKey: 'after' }, s.deps)).resolves.toBeTruthy();
    expect(s.state.charges).toHaveLength(0);
  });

  it('a signature from another wallet is rejected', async () => {
    const s = await setup();
    const { payment } = await pay(s, '2.00');
    const other = newUser('x@example.com');
    const bad = (await other.account.signMessage({ message: 'nope' })) as Hex;
    await expect(submitPayment(s.user, payment.id, bad, s.deps)).rejects.toMatchObject({ code: 'invalid_signature' });
    expect(s.state.charges).toHaveLength(0);
  });

  it('Immersve does not answer: the payment is never broadcast and the mirror heals the card', async () => {
    const s = await setup();
    await getCardState(s.user, s.deps);
    s.state.failNextCharge = true;
    const { payment, signature } = await pay(s, '2.00');
    await expect(submitPayment(s.user, payment.id, signature, s.deps)).rejects.toMatchObject({ code: 'card_unavailable' });
    expect((await getPayment(payment.id))?.status).toBe('signed');
    // A retry does not charge again blindly.
    await submitPayment(s.user, payment.id, signature, s.deps);
    expect(s.state.charges).toHaveLength(0);
    s.clock.advance(20 * 60 * 1000);
    await getCardState(s.user, s.deps);
    expect((await getPayment(payment.id))?.status).toBe('expired');
    expect(s.chain.submitted).toHaveLength(0);
    expect(s.state.balance).toBe(USDC(42.5));
  });

  it('treasury without gas: blocked before anything moves', async () => {
    const s = await setup();
    s.chain.gasOk = false;
    const { payment, signature } = await pay(s, '2.00');
    await expect(submitPayment(s.user, payment.id, signature, s.deps)).rejects.toMatchObject({ code: 'treasury_unavailable', httpStatus: 503 });
    expect(s.state.charges).toHaveLength(0);
  });

  it('approved but the USDC never arrives: not collected only after expiry with the nonce unused', async () => {
    const s = await setup();
    s.chain.autoConfirm = false;
    const { payment, signature } = await pay(s, '2.00');
    const sent = await submitPayment(s.user, payment.id, signature, s.deps);
    s.chain.txs.set(sent.txHash as Hex, 'not_found');
    await getCardState(s.user, s.deps);
    expect((await getPayment(payment.id))?.status).toBe('collecting'); // not expired yet: never because of delay
    s.clock.advance(20 * 60 * 1000);
    await getCardState(s.user, s.deps);
    expect((await getPayment(payment.id))?.status).toBe('not_collected');
    // The USDC never left: the card shows the real balance again.
    expect(s.state.balance).toBe(USDC(42.5));
  });
});

describe('refund (criteria 12, 13)', () => {
  it('returns exactly the amount once, and the card matches again', async () => {
    const s = await setup();
    const { payment, signature } = await pay(s, '2.00');
    await submitPayment(s.user, payment.id, signature, s.deps);

    const refunded = await refundPayment(s.user, payment.id, s.deps);
    expect(refunded.refundStatus).toBe('refunded');
    expect(s.chain.sent).toEqual([{ to: s.user.walletAddress, amount: USDC(2) }]);
    expect(s.chain.balanceOf(s.user.walletAddress)).toBe(USDC(42.5));
    await Promise.all([1, 2].map(() => refundPayment(s.user, payment.id, s.deps).catch(() => null)));
    expect(s.chain.sent).toHaveLength(1);
    expect(s.state.charges.filter((c) => c.kind === 'refund')).toHaveLength(1);

    await getCardState(s.user, s.deps);
    expect(s.state.balance).toBe(USDC(42.5));
    const activity = await cardActivityFor(s.user.id, 10);
    expect(activity.map((a) => [a.type, a.description, a.amountUsdc])).toEqual([
      ['deposit', 'Test Store', '2'],
      ['transfer', 'Test Store', '2'],
    ]);
  });

  it('concurrent refunds send once', async () => {
    const s = await setup();
    const { payment, signature } = await pay(s, '2.00');
    await submitPayment(s.user, payment.id, signature, s.deps);
    await Promise.all([1, 2, 3].map(() => refundPayment(s.user, payment.id, s.deps).catch(() => null)));
    expect(s.chain.sent).toHaveLength(1);
  });

  it('while the refund is on its way the card already shows it', async () => {
    const s = await setup();
    const { payment, signature } = await pay(s, '2.00');
    await submitPayment(s.user, payment.id, signature, s.deps);
    s.chain.autoConfirm = false;
    expect((await refundPayment(s.user, payment.id, s.deps)).refundStatus).toBe('refunding');
    await getCardState(s.user, s.deps);
    expect(s.state.balance).toBe(USDC(42.5));
  });

  it('only approved and collected payments can be refunded', async () => {
    const s = await setup();
    s.state.declineNext = 'Declined by the card network';
    const { payment, signature } = await pay(s, '2.00');
    await submitPayment(s.user, payment.id, signature, s.deps);
    await expect(refundPayment(s.user, payment.id, s.deps)).rejects.toMatchObject({ code: 'not_refundable' });
  });

  it("another user's payment is not found", async () => {
    const s = await setup();
    const { payment, signature } = await pay(s, '2.00');
    await submitPayment(s.user, payment.id, signature, s.deps);
    const other = newUser('x@example.com');
    await expect(refundPayment(other.user, payment.id, s.deps)).rejects.toMatchObject({ code: 'not_found', httpStatus: 404 });
  });
});

describe('daily cap: every approved payment, and its refund, uses treasury gas', () => {
  it('after the last one of the day the next is refused, refunded or not, until the first is 24 h old', async () => {
    const s = await setup();
    const { payment, signature } = await pay(s, '1.00');
    await submitPayment(s.user, payment.id, signature, s.deps);
    await query(`UPDATE card_payments SET status = 'collected', refund_status = 'refunded' WHERE id = $1`, [payment.id]);
    // Other payments of the same day, without paying each one.
    const copy = (status: string, hash: boolean) =>
      query(
        `INSERT INTO card_payments (id, user_id, wallet, merchant, amount, status, idempotency_key, authorization_data, expires_at, tx_hash, created_at, updated_at)
         SELECT gen_random_uuid(), user_id, wallet, merchant, amount, $2, gen_random_uuid()::text, authorization_data, expires_at,
                CASE WHEN $3 THEN gen_random_uuid()::text END, created_at, updated_at FROM card_payments WHERE id = $1`,
        [payment.id, status, hash],
      );
    for (let n = 0; n < MAX_PAYMENTS_PER_DAY - 2; n++) await copy('collected', true);
    for (let n = 0; n < 5; n++) await copy('declined', false); // those used no gas
    await pay(s, '1.00'); // the last one fits
    await copy('collected', true);
    await expect(pay(s, '1.00')).rejects.toMatchObject({ code: 'daily_limit', httpStatus: 429 });
    s.clock.advance(24 * 60 * 60 * 1000 + 1000);
    await expect(pay(s, '1.00')).resolves.toBeTruthy();
  });
});

describe('review fixes (T3)', () => {
  it('approved but the USDC transfer cannot even be prepared: one attempt per read, then not collected', async () => {
    const s = await setup();
    s.chain.mode = 'prepare_rejected'; // e.g. the user moved their USDC before the charge
    const { payment, signature } = await pay(s, '2.00');
    const done = await submitPayment(s.user, payment.id, signature, s.deps);
    expect(done.status).toBe('approved');
    expect(s.chain.attempts).toBe(1);
    await getCardState(s.user, s.deps);
    expect(s.chain.attempts).toBe(2);
    s.clock.advance(20 * 60 * 1000);
    await getCardState(s.user, s.deps);
    expect((await getPayment(payment.id))?.status).toBe('not_collected');
    expect(s.state.balance).toBe(USDC(42.5));
  });

  it('a refund rejected by the node is sent again on the next read, once', async () => {
    const s = await setup();
    const { payment, signature } = await pay(s, '2.00');
    await submitPayment(s.user, payment.id, signature, s.deps);
    s.chain.sendMode = 'rejected_deterministic';
    expect((await refundPayment(s.user, payment.id, s.deps)).refundStatus).toBe('refunding');
    expect(s.chain.sent).toHaveLength(0);
    await getCardState(s.user, s.deps);
    expect((await getPayment(payment.id))?.refundStatus).toBe('refunded');
    expect(s.chain.sent).toEqual([{ to: s.user.walletAddress, amount: USDC(2) }]);
  });

  it('a failed card read does not lock the payment or the refund', async () => {
    const s = await setup();
    const { payment, signature } = await pay(s, '2.00');
    s.state.failOnce.add('readFullCard');
    await expect(submitPayment(s.user, payment.id, signature, s.deps)).rejects.toMatchObject({ code: 'card_unavailable' });
    expect((await getPayment(payment.id))?.status).toBe('created');
    expect((await submitPayment(s.user, payment.id, signature, s.deps)).status).toBe('collected');

    s.state.failOnce.add('readFullCard');
    await expect(refundPayment(s.user, payment.id, s.deps)).rejects.toMatchObject({ code: 'card_unavailable' });
    expect((await getPayment(payment.id))?.refundStatus).toBeNull();
    expect((await refundPayment(s.user, payment.id, s.deps)).refundStatus).toBe('refunded');
  });

  it('a payment already confirmed on chain is not subtracted twice from the next one', async () => {
    const s = await setup({ wallet: 4 });
    s.chain.autoConfirm = false;
    const first = await pay(s, '2.00');
    const sent = await submitPayment(s.user, first.payment.id, first.signature, s.deps);
    // The network confirms it, but the database still says `collecting`.
    s.chain.txs.set(sent.txHash as Hex, 'confirmed');
    s.chain.move(s.user.walletAddress, TREASURY, USDC(2));
    s.chain.autoConfirm = true;
    const second = await pay(s, '2.00');
    expect((await submitPayment(s.user, second.payment.id, second.signature, s.deps)).status).toBe('collected');
    expect(s.chain.balanceOf(s.user.walletAddress)).toBe(0n);
  });

  it('with Immersve down, payments and refunds move nothing (criterion 14)', async () => {
    const s = await setup();
    const { payment, signature } = await pay(s, '2.00');
    s.state.down = true;
    await expect(submitPayment(s.user, payment.id, signature, s.deps)).rejects.toMatchObject({ code: 'card_unavailable' });
    expect(s.chain.attempts).toBe(0);
    expect((await getPayment(payment.id))?.status).toBe('created');
    s.state.down = false;
    await submitPayment(s.user, payment.id, signature, s.deps);
    s.state.down = true;
    await expect(refundPayment(s.user, payment.id, s.deps)).rejects.toMatchObject({ code: 'card_unavailable' });
    expect(s.chain.sent).toHaveLength(0);
    expect((await getPayment(payment.id))?.refundStatus).toBeNull();
  });

  it('card payments show up in Home transactions (criterion 10)', async () => {
    const s = await setup();
    const { payment, signature } = await pay(s, '2.00');
    await submitPayment(s.user, payment.id, signature, s.deps);
    // activityFor also builds the other movements; with a test treasury key it does not touch the network (nothing is pending).
    vi.stubEnv('TREASURY_PRIVATE_KEY', '0x' + '1'.repeat(64));
    const items = await activityFor({ ...s.user, isAdmin: false }, 10);
    expect(items).toContainEqual(expect.objectContaining({ description: 'Test Store', amountUsdc: '2', type: 'transfer' }));
  });
});
