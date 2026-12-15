/**
 * Withdraw → Mexico (specs/003-cash-out-mexico-transak) against the test database, with a fake Transak and
 * network. EIP-3009 signatures are real (viem local keys).
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { keccak256, toHex, type Address, type Hash, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { query } from '@/server/db';
import { typedDataFor, type TransferAuthorization } from '@/server/withdrawals/deposit';
import {
  advanceMxWithdrawal,
  attachOrder,
  cancelWithdrawal,
  getUserMxWithdrawal,
  listUserMxWithdrawals,
  mxLimits,
  MxError,
  quoteWithdrawal,
  startWithdrawal,
  submitWithdrawal,
  type MxDeps,
} from '@/server/mx-withdrawals/flow';
import { MxProviderError, type MxOrder, type WidgetRequest } from '@/server/mx-withdrawals/types';
import { fakeClock } from './helpers';

const USDC = (n: number) => BigInt(Math.round(n * 100)) * 10_000n;
const TREASURY: Address = '0x64Aa32E78CaAa86B6154dB5895C6465c38CFeDD5';
const TRANSAK_DEPOSIT: Address = '0x1111111111111111111111111111111111111111';
const DETAILS = {
  firstName: 'Juan',
  lastName: 'Pérez López',
  mobile: '33 1234 5678',
  dob: '1990-05-17',
  addressLine1: 'Av. Chapultepec 123, Int. 4',
  addressLine2: 'Americana',
  city: 'Guadalajara',
  state: 'Jalisco',
  postCode: '44160',
};

function setup(opts: { balance?: bigint; bridge?: boolean } = {}) {
  const clock = fakeClock(Date.now());
  const key = generatePrivateKey();
  const user = { id: `did:privy:${randomUUID()}`, email: 'juan.perez@example.com', walletAddress: privateKeyToAccount(key).address };

  const orders = new Map<string, MxOrder>();
  const provider = {
    down: false,
    widgetRequests: [] as WidgetRequest[],
    async quote(amountUnits: bigint) {
      if (provider.down) throw new MxProviderError('unavailable', 'down');
      return { amountUnits, rateMxn: '18.54', feeCents: 8365n, receiveCents: 28715n };
    },
    async createWidgetUrl(req: WidgetRequest) {
      if (provider.down) throw new MxProviderError('unavailable', 'down');
      provider.widgetRequests.push(req);
      return `https://global-stg.transak.com/?sessionId=${randomUUID()}`;
    },
    async getOrder(id: string) {
      if (provider.down) throw new MxProviderError('unavailable', 'down');
      const o = orders.get(id);
      if (!o) throw new MxProviderError('not_found', 'not found');
      return o;
    },
  };
  /** Transak order that matches the cash-out (the one the widget creates on confirmation). */
  const orderFor = (withdrawalId: string, amount: bigint, patch: Partial<MxOrder> = {}) => {
    const o: MxOrder = {
      id: `TK-${randomUUID()}`,
      status: 'awaiting_payment',
      isSell: true,
      reference: withdrawalId,
      cryptoUnits: amount,
      crypto: 'USDC',
      network: 'polygon',
      fiat: 'MXN',
      depositAddress: TRANSAK_DEPOSIT,
      receiveCents: 28715n,
      feeCents: 8365n,
      rateMxn: '18.54',
      cardLast4: null,
      ...patch,
    };
    orders.set(o.id, o);
    return o;
  };

  const chain = {
    balance: opts.balance ?? USDC(100),
    pol: 10n ** 18n,
    testToken: 1000n * 10n ** 18n,
    tx: new Map<string, 'confirmed' | 'reverted' | 'pending' | 'not_found'>(),
    nonceUsed: false,
    submitted: [] as { auth: TransferAuthorization; signature: Hex }[],
    tokenSends: [] as { to: Address; amount: bigint }[],
    statusAtBroadcast: [] as string[],
    async usdcBalanceOf() {
      return chain.balance;
    },
    async submitAuthorization(auth: TransferAuthorization, signature: Hex, onSigned: (h: Hash) => void | Promise<void>) {
      const hash = keccak256(toHex(`${auth.nonce}${signature}`));
      await onSigned(hash);
      const [row] = await query<{ status: string }>(`SELECT status FROM mx_withdrawals WHERE deposit_tx_hash = $1`, [hash]);
      chain.statusAtBroadcast.push(row?.status ?? 'none');
      chain.submitted.push({ auth, signature });
      chain.tx.set(hash, 'pending');
      return { state: 'broadcast' as const, hash };
    },
    async txStatus(hash: Hash) {
      return chain.tx.get(hash) ?? 'not_found';
    },
    async authorizationUsed() {
      return chain.nonceUsed;
    },
    treasuryAddress: () => TREASURY,
    async polBalance() {
      return chain.pol;
    },
    async testTokenBalance() {
      return chain.testToken;
    },
    async sendTestToken(to: Address, amount: bigint, onSigned: (h: Hash) => void | Promise<void>) {
      const hash = keccak256(toHex(`token-${to}-${amount}-${chain.tokenSends.length}-${randomUUID()}`));
      await onSigned(hash);
      chain.tokenSends.push({ to, amount });
      chain.tx.set(hash, 'pending');
      return { state: 'broadcast' as const, hash };
    },
  };

  const deps: MxDeps = {
    provider,
    chain,
    bridge: () => opts.bridge ?? true,
    limits: () => ({ min: USDC(10), maxPerDay: USDC(200) }),
    authorizationTtlSeconds: 900,
    createdTtlMs: 60 * 60 * 1000,
    testnetAssumePaidMs: 30 * 1000,
    now: clock.now,
  };
  const sign = (auth: TransferAuthorization) =>
    privateKeyToAccount(key).signTypedData({
      ...typedDataFor(auth),
      message: { ...auth, value: BigInt(auth.value), validAfter: BigInt(auth.validAfter), validBefore: BigInt(auth.validBefore) },
    });
  const start = (amountUsdc: string, details: unknown = DETAILS, idempotencyKey = randomUUID()) =>
    startWithdrawal(user, { amountUsdc, idempotencyKey, details, userIp: '203.0.113.10' }, deps);

  /** Starts, confirms the order in "Transak" and attaches it: returns what is needed to sign. */
  const toSign = async (amountUsdc = '20', bridge?: boolean) => {
    const { withdrawal } = await start(amountUsdc);
    const order = orderFor(withdrawal.id, USDC(Number(amountUsdc)));
    const attached = await attachOrder(user, withdrawal.id, order.id, bridge === undefined ? deps : { ...deps, bridge: () => bridge });
    return { ...attached, order };
  };
  /** Up to the signature and the send. */
  const sent = async (amountUsdc = '20') => {
    const t = await toSign(amountUsdc);
    const w = await submitWithdrawal(user, t.withdrawal.id, await sign(t.typedData.message), deps);
    return { ...t, withdrawal: w, depositHash: w.depositTxHash as Hash };
  };
  return { clock, user, provider, orders, orderFor, chain, deps, sign, start, toSign, sent };
}

async function expectError(p: Promise<unknown>, code: MxError['code']) {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  );
  expect(e).toBeInstanceOf(MxError);
  expect((e as MxError).code).toBe(code);
  return e as MxError;
}

// ------------------------------------------------------------------------------------------------
describe('AC2-3: amount and quote', () => {
  it('quotes a valid amount with the provider', async () => {
    const { user, deps } = setup();
    const r = await quoteWithdrawal(user, '20', deps);
    expect(r.quote).toMatchObject({ amountUnits: USDC(20), rateMxn: '18.54', receiveCents: 28715n });
    expect(r.remaining).toBe(USDC(200));
  });

  it('blocks more than the balance, less than 10 and more than 200 in 24 h, each with its own error', async () => {
    const { user, deps } = setup({ balance: USDC(300) });
    await expectError(quoteWithdrawal(user, 'abc', deps), 'invalid_amount');
    await expectError(quoteWithdrawal(user, '10.001', deps), 'invalid_amount');
    await expectError(quoteWithdrawal(user, '9.99', deps), 'below_minimum');
    await expectError(quoteWithdrawal(user, '201', deps), 'daily_limit');
    const low = setup({ balance: USDC(15) });
    const e = await expectError(quoteWithdrawal(low.user, '20', low.deps), 'insufficient_balance');
    expect(e.httpStatus).toBe(422);
  });

  it('Transak down → unavailable, nothing reserved (edge 3)', async () => {
    const { user, deps, provider } = setup();
    provider.down = true;
    const e = await expectError(quoteWithdrawal(user, '20', deps), 'unavailable');
    expect(e.httpStatus).toBe(503);
  });
});

describe('AC4-5: start and Transak widget', () => {
  it('the first time the details are required and validated field by field', async () => {
    const { start } = setup();
    await expectError(start('20', null), 'invalid_details');
    const e = await expectError(start('20', { ...DETAILS, mobile: '123', postCode: 'abcde', dob: '2015-01-01', state: 'Texas', firstName: '' }), 'invalid_details');
    expect(Object.keys(e.details?.fields as object).sort()).toEqual(['dob', 'firstName', 'mobile', 'postCode', 'state']);
    const f = await expectError(start('20', { ...DETAILS, dob: '1990-02-31' }), 'invalid_details');
    expect(Object.keys(f.details?.fields as object)).toEqual(['dob']);
  });

  it('opens Transak with the amount locked and the details, and does NOT store the details', async () => {
    const { start, provider, user } = setup();
    const { withdrawal, widgetUrl } = await start('20');
    expect(widgetUrl).toMatch(/^https:\/\/global-stg\.transak\.com\//);
    expect(withdrawal.status).toBe('created');
    const req = provider.widgetRequests[0];
    expect(req).toMatchObject({ withdrawalId: withdrawal.id, userId: user.id, email: user.email, amountUnits: USDC(20), userIp: '203.0.113.10' });
    expect(req.details).toMatchObject({ firstName: 'Juan', mobile: '3312345678', postCode: '44160' });
    const [row] = await query<Record<string, unknown>>(`SELECT * FROM mx_withdrawals WHERE id = $1`, [withdrawal.id]);
    const stored = JSON.stringify(row);
    for (const v of ['Juan', 'Pérez', '3312345678', 'Chapultepec', '1990-05-17', '44160', 'Guadalajara', user.email]) expect(stored).not.toContain(v);
  });

  it('once Transak has the user, the details are not needed again', async () => {
    const s = setup();
    expect((await mxLimits(s.user, s.deps)).needsDetails).toBe(true);
    const { order, withdrawal, depositHash } = await s.sent('20');
    s.chain.tx.set(depositHash, 'confirmed');
    const w = await advanceMxWithdrawal(withdrawal.id, s.deps);
    s.chain.tx.set(w.bridgeTxHash!, 'confirmed');
    expect((await getUserMxWithdrawal(s.user, w.id, s.deps)).status).toBe('processing');
    expect((await mxLimits(s.user, s.deps)).needsDetails).toBe(false);
    s.orders.get(order.id)!.status = 'completed';
    await advanceMxWithdrawal(w.id, s.deps);
    const again = await s.start('15', null);
    expect(again.withdrawal.status).toBe('created');
  });

  it('AC13: one withdrawal at a time; an abandoned "created" one is replaced', async () => {
    const s = setup();
    const first = await s.start('20');
    const second = await s.start('20');
    expect((await getUserMxWithdrawal(s.user, first.withdrawal.id, s.deps)).status).toBe('cancelled');
    s.orderFor(second.withdrawal.id, USDC(20));
    const order = [...s.orders.values()].at(-1)!;
    await attachOrder(s.user, second.withdrawal.id, order.id, s.deps);
    const e = await expectError(s.start('15'), 'withdrawal_in_progress');
    expect(e.httpStatus).toBe(409);
  });

  it('the same idempotency key returns the same withdrawal with a new widget URL', async () => {
    const s = setup();
    const key = randomUUID();
    const a = await s.start('20', DETAILS, key);
    const b = await s.start('20', DETAILS, key);
    expect(b.withdrawal.id).toBe(a.withdrawal.id);
    expect(b.widgetUrl).not.toBe(a.widgetUrl);
    await expectError(s.start('25', DETAILS, key), 'idempotency_conflict');
  });

  it('edge 11: treasury without POL, or (testnet) without enough TRNSK → unavailable, nothing reserved', async () => {
    const s = setup();
    s.chain.pol = 0n;
    await expectError(s.start('20'), 'unavailable');
    s.chain.pol = 10n ** 18n;
    s.chain.testToken = 5n * 10n ** 18n;
    await expectError(s.start('20'), 'unavailable');
    expect((await mxLimits(s.user, s.deps)).usedUsdc).toBe(0n);
    // without the bridge, TRNSK is not needed
    const noBridge = { ...s.deps, bridge: () => false };
    const r = await startWithdrawal(s.user, { amountUsdc: '20', idempotencyKey: randomUUID(), details: DETAILS, userIp: '203.0.113.10' }, noBridge);
    expect(r.withdrawal.status).toBe('created');
  });

  it("Transak can't open the widget → cancelled, doesn't count toward the limit", async () => {
    const s = setup();
    const original = s.provider.createWidgetUrl;
    s.provider.createWidgetUrl = async () => {
      throw new MxProviderError('unavailable', 'down');
    };
    await expectError(s.start('20'), 'unavailable');
    s.provider.createWidgetUrl = original;
    expect((await mxLimits(s.user, s.deps)).usedUsdc).toBe(0n);
    expect((await mxLimits(s.user, s.deps)).active).toBeNull();
  });
});

describe('AC6 / edge 10: Transak order verified on the server', () => {
  it('builds the authorization to the treasury with the bridge, for the exact amount', async () => {
    const s = setup();
    const { withdrawal, typedData } = await s.toSign('20');
    expect(withdrawal.status).toBe('awaiting_signature');
    expect(typedData.message).toMatchObject({ from: s.user.walletAddress, to: TREASURY, value: USDC(20).toString() });
    expect(withdrawal.quoteReceiveCents).toBe(28715n);
  });

  it("without the bridge it goes to Transak's deposit address from the order", async () => {
    const s = setup({ bridge: false });
    const { typedData } = await s.toSign('20');
    expect(typedData.message.to).toBe(TRANSAK_DEPOSIT);
  });

  it('rejects an order that does not match (amount, reference, sell, coin, network, fiat, status, address)', async () => {
    const s = setup();
    const { withdrawal } = await s.start('20');
    const bad: Partial<MxOrder>[] = [
      { cryptoUnits: USDC(21) },
      { reference: randomUUID() },
      { isSell: false },
      { crypto: 'ETH' },
      { network: 'ethereum' },
      { fiat: 'USD' },
      { status: 'completed' },
      { depositAddress: null },
    ];
    for (const patch of bad) {
      const o = s.orderFor(withdrawal.id, USDC(20), patch);
      await expectError(attachOrder(s.user, withdrawal.id, o.id, s.deps), 'order_mismatch');
    }
    await expectError(attachOrder(s.user, withdrawal.id, 'TK-unknown', s.deps), 'order_mismatch');
    expect((await getUserMxWithdrawal(s.user, withdrawal.id, s.deps)).status).toBe('created');
  });

  it('repeating the same order returns the same authorization; another order is refused', async () => {
    const s = setup();
    const t = await s.toSign('20');
    const again = await attachOrder(s.user, t.withdrawal.id, t.order.id, s.deps);
    expect(again.typedData.message.nonce).toBe(t.typedData.message.nonce);
    const other = s.orderFor(t.withdrawal.id, USDC(20));
    await expectError(attachOrder(s.user, t.withdrawal.id, other.id, s.deps), 'invalid_state');
  });

  it("another user's withdrawal is not found", async () => {
    const s = setup();
    const t = await s.toSign('20');
    const other = { ...s.user, id: `did:privy:${randomUUID()}` };
    await expectError(getUserMxWithdrawal(other, t.withdrawal.id, s.deps), 'not_found');
    await expectError(attachOrder(other, t.withdrawal.id, t.order.id, s.deps), 'not_found');
  });
});

describe('AC6 / AC13 / edge 7-8: signature and broadcast', () => {
  it('stores the hash before broadcasting and broadcasts exactly once', async () => {
    const s = setup();
    const t = await s.toSign('20');
    const signature = await s.sign(t.typedData.message);
    const [a, b] = await Promise.all([submitWithdrawal(s.user, t.withdrawal.id, signature, s.deps), submitWithdrawal(s.user, t.withdrawal.id, signature, s.deps)]);
    expect(s.chain.submitted).toHaveLength(1);
    expect(s.chain.statusAtBroadcast).toEqual(['sending']);
    expect(a.status).toBe('sending');
    expect(b.depositTxHash).toBe(a.depositTxHash);
  });

  it('a wrong signature is refused', async () => {
    const s = setup();
    const t = await s.toSign('20');
    const otherKey = generatePrivateKey();
    const bad = await privateKeyToAccount(otherKey).signTypedData({
      ...typedDataFor(t.typedData.message),
      message: { ...t.typedData.message, value: BigInt(t.typedData.message.value), validAfter: 0n, validBefore: BigInt(t.typedData.message.validBefore) },
    });
    await expectError(submitWithdrawal(s.user, t.withdrawal.id, bad, s.deps), 'invalid_signature');
    expect(s.chain.submitted).toHaveLength(0);
  });

  it('edge 8: the balance changed before signing → insufficient_balance, nothing moved', async () => {
    const s = setup();
    const t = await s.toSign('20');
    s.chain.balance = USDC(5);
    await expectError(submitWithdrawal(s.user, t.withdrawal.id, await s.sign(t.typedData.message), s.deps), 'insufficient_balance');
    expect(s.chain.submitted).toHaveLength(0);
  });

  it('edge 2: Transak closed the order while the user was signing → nothing is broadcast', async () => {
    const s = setup();
    const t = await s.toSign('20');
    s.orders.get(t.order.id)!.status = 'expired';
    await expectError(submitWithdrawal(s.user, t.withdrawal.id, await s.sign(t.typedData.message), s.deps), 'authorization_expired');
    expect(s.chain.submitted).toHaveLength(0);
    expect((await getUserMxWithdrawal(s.user, t.withdrawal.id, s.deps)).status).toBe('cancelled');
  });

  it('an expired authorization → authorization_expired, cancelled, nothing moved', async () => {
    const s = setup();
    const t = await s.toSign('20');
    s.clock.advance(15 * 60 * 1000);
    const e = await expectError(submitWithdrawal(s.user, t.withdrawal.id, await s.sign(t.typedData.message), s.deps), 'authorization_expired');
    expect(e.httpStatus).toBe(410);
    expect((await getUserMxWithdrawal(s.user, t.withdrawal.id, s.deps)).status).toBe('cancelled');
  });
});

describe('AC7-8 / AC12: bridge, Transak and states', () => {
  it('testnet: after the deposit confirms, the treasury sends the same amount of TRNSK (18 decimals) once', async () => {
    const s = setup();
    const { withdrawal, depositHash } = await s.sent('20');
    s.chain.tx.set(depositHash, 'confirmed');
    let w = await advanceMxWithdrawal(withdrawal.id, s.deps);
    await advanceMxWithdrawal(withdrawal.id, s.deps);
    expect(s.chain.tokenSends).toEqual([{ to: TRANSAK_DEPOSIT, amount: 20n * 10n ** 18n }]);
    expect(w.status).toBe('sending');
    expect(w.bridgeTxHash).toBeTruthy();
    s.chain.tx.set(w.bridgeTxHash!, 'confirmed');
    w = await advanceMxWithdrawal(withdrawal.id, s.deps);
    expect(w.status).toBe('processing');
    // AC12: a record is kept of the USDC that came in and the TRNSK that went out
    expect(w.depositTxHash).toBe(depositHash);
    expect(w.bridgeTxHash).toBeTruthy();
  });

  it('without the bridge, the confirmed deposit goes straight to processing (no TRNSK)', async () => {
    const s = setup({ bridge: false });
    const t = await s.toSign('20');
    const w0 = await submitWithdrawal(s.user, t.withdrawal.id, await s.sign(t.typedData.message), s.deps);
    s.chain.tx.set(w0.depositTxHash!, 'confirmed');
    const w = await advanceMxWithdrawal(w0.id, s.deps);
    expect(w.status).toBe('processing');
    expect(s.chain.tokenSends).toHaveLength(0);
  });

  it('edge 11: TRNSK runs out after the deposit → stays sending with a notice, never failed', async () => {
    const s = setup();
    const { withdrawal, depositHash } = await s.sent('20');
    s.chain.tx.set(depositHash, 'confirmed');
    s.chain.testToken = 0n;
    const w = await advanceMxWithdrawal(withdrawal.id, s.deps);
    expect(w.status).toBe('sending');
    expect(w.notice).toMatch(/taking longer/i);
    expect(s.chain.tokenSends).toHaveLength(0);
    s.chain.testToken = 100n * 10n ** 18n;
    expect((await advanceMxWithdrawal(withdrawal.id, s.deps)).bridgeTxHash).toBeTruthy();
  });

  it('a reverted TRNSK send is retried; one the RPC cannot find is never re-sent (no double payment)', async () => {
    const s = setup();
    const { withdrawal, depositHash } = await s.sent('20');
    s.chain.tx.set(depositHash, 'confirmed');
    const w1 = await advanceMxWithdrawal(withdrawal.id, s.deps);
    s.chain.tx.set(w1.bridgeTxHash!, 'reverted');
    const w2 = await advanceMxWithdrawal(withdrawal.id, s.deps);
    expect(s.chain.tokenSends).toHaveLength(2);
    expect(w2.bridgeTxHash).not.toBe(w1.bridgeTxHash);
    s.chain.tx.delete(w2.bridgeTxHash!);
    s.clock.advance(60 * 60 * 1000);
    const w3 = await advanceMxWithdrawal(withdrawal.id, s.deps);
    await advanceMxWithdrawal(withdrawal.id, s.deps);
    expect(s.chain.tokenSends).toHaveLength(2);
    expect(w3).toMatchObject({ status: 'sending', bridgeTxHash: w2.bridgeTxHash });
    expect(w3.notice).toMatch(/taking longer/i);
  });

  it('no TRNSK is sent to an order Transak already closed; the withdrawal fails with a support note', async () => {
    const s = setup();
    const { withdrawal, depositHash, order } = await s.sent('20');
    s.chain.tx.set(depositHash, 'confirmed');
    s.orders.get(order.id)!.status = 'expired';
    const w = await advanceMxWithdrawal(withdrawal.id, s.deps);
    expect(s.chain.tokenSends).toHaveLength(0);
    expect(w.status).toBe('failed');
    expect(w.failureReason).toMatch(/support/i);
  });

  it('a pending deposit is never failed because of a delay (ADR 0009)', async () => {
    const s = setup();
    const { withdrawal } = await s.sent('20');
    s.clock.advance(60 * 60 * 1000);
    expect((await advanceMxWithdrawal(withdrawal.id, s.deps)).status).toBe('sending');
  });

  it('a reverted deposit fails (nothing reached Transak)', async () => {
    const s = setup();
    const { withdrawal, depositHash } = await s.sent('20');
    s.chain.tx.set(depositHash, 'reverted');
    const w = await advanceMxWithdrawal(withdrawal.id, s.deps);
    expect(w.status).toBe('failed');
    expect(w.failureReason).toMatch(/network rejected/i);
  });

  it('a dropped deposit fails only after the authorization expired and the nonce is unused', async () => {
    const s = setup();
    const { withdrawal, depositHash } = await s.sent('20');
    s.chain.tx.delete(depositHash);
    expect((await advanceMxWithdrawal(withdrawal.id, s.deps)).status).toBe('sending');
    s.clock.advance(20 * 60 * 1000);
    expect((await advanceMxWithdrawal(withdrawal.id, s.deps)).status).toBe('failed');
  });

  const toProcessing = async (s: ReturnType<typeof setup>) => {
    const r = await s.sent('20');
    s.chain.tx.set(r.depositHash, 'confirmed');
    const w = await advanceMxWithdrawal(r.withdrawal.id, s.deps);
    s.chain.tx.set(w.bridgeTxHash!, 'confirmed');
    await advanceMxWithdrawal(r.withdrawal.id, s.deps);
    return r;
  };

  it('testnet: if Transak staging never detects our TRNSK, the withdrawal completes on its own after 30 seconds', async () => {
    const s = setup();
    const { withdrawal } = await toProcessing(s); // TRNSK confirmed; the order is still waiting for payment
    s.clock.advance(29_000);
    expect((await advanceMxWithdrawal(withdrawal.id, s.deps)).status).toBe('processing');
    s.clock.advance(2_000);
    const w = await advanceMxWithdrawal(withdrawal.id, s.deps);
    expect(w).toMatchObject({ status: 'completed', providerStatus: 'assumed_paid_testnet', finalReceiveCents: w.quoteReceiveCents, finalFeeCents: w.quoteFeeCents, finalRate: w.quoteRate });
    expect(w.completedAt).not.toBeNull();
  });

  it('the testnet rule never applies without the bridge (production) or when Transak did see the payment', async () => {
    const prod = setup({ bridge: false });
    const t = await prod.toSign('20');
    const sent = await submitWithdrawal(prod.user, t.withdrawal.id, await prod.sign(t.typedData.message), prod.deps);
    prod.chain.tx.set(sent.depositTxHash!, 'confirmed');
    await advanceMxWithdrawal(sent.id, prod.deps);
    prod.clock.advance(10 * 60 * 1000);
    expect((await advanceMxWithdrawal(sent.id, prod.deps)).status).toBe('processing');

    const seen = setup();
    const r = await toProcessing(seen);
    seen.orders.get(r.order.id)!.status = 'processing'; // Transak detected the payment: Transak is in charge
    seen.clock.advance(10 * 60 * 1000);
    expect((await advanceMxWithdrawal(r.withdrawal.id, seen.deps)).status).toBe('processing');
  });

  it('AC8-9: Transak completes → completed with the final amounts and card last 4', async () => {
    const s = setup();
    const { withdrawal, order } = await toProcessing(s);
    Object.assign(s.orders.get(order.id)!, { status: 'completed', receiveCents: 28678n, feeCents: 8365n, rateMxn: '18.52', cardLast4: '1519' });
    const w = await advanceMxWithdrawal(withdrawal.id, s.deps);
    expect(w).toMatchObject({ status: 'completed', finalReceiveCents: 28678n, finalFeeCents: 8365n, finalRate: '18.52', cardLast4: '1519' });
    expect(w.completedAt).not.toBeNull();
  });

  it('edge 6: on hold shows a notice and goes back to processing', async () => {
    const s = setup();
    const { withdrawal, order } = await toProcessing(s);
    s.orders.get(order.id)!.status = 'on_hold';
    const held = await advanceMxWithdrawal(withdrawal.id, s.deps);
    expect(held.status).toBe('on_hold');
    expect(held.notice).toMatch(/reviewing/i);
    s.orders.get(order.id)!.status = 'processing';
    expect((await advanceMxWithdrawal(withdrawal.id, s.deps)).status).toBe('processing');
  });

  it('AC10 / edge 5: failed and refunded orders', async () => {
    const a = setup();
    const ra = await toProcessing(a);
    a.orders.get(ra.order.id)!.status = 'failed';
    const fa = await advanceMxWithdrawal(ra.withdrawal.id, a.deps);
    expect(fa.status).toBe('failed');
    expect(fa.failureReason).toMatch(/order/i);
    // if Transak later returns the crypto, the cash-out becomes "refunded"
    a.orders.get(ra.order.id)!.status = 'refunded';
    expect((await advanceMxWithdrawal(ra.withdrawal.id, a.deps)).status).toBe('refunded');

    const b = setup();
    const rb = await toProcessing(b);
    b.orders.get(rb.order.id)!.status = 'refunded';
    expect((await advanceMxWithdrawal(rb.withdrawal.id, b.deps)).status).toBe('refunded');
    expect((await mxLimits(b.user, b.deps)).usedUsdc).toBe(0n);
  });

  it('edge 12: Transak expires the order after the deposit → failed with a support note, never "cancelled"', async () => {
    const s = setup();
    const { withdrawal, order } = await toProcessing(s);
    s.orders.get(order.id)!.status = 'expired';
    const w = await advanceMxWithdrawal(withdrawal.id, s.deps);
    expect(w.status).toBe('failed');
    expect(w.failureReason).toMatch(/support/i);
  });

  it('edge 13: Transak unavailable or unknown status → state unchanged; states only move forward', async () => {
    const s = setup();
    const { withdrawal, order } = await toProcessing(s);
    s.provider.down = true;
    expect((await advanceMxWithdrawal(withdrawal.id, s.deps)).status).toBe('processing');
    s.provider.down = false;
    s.orders.get(order.id)!.status = 'unknown';
    expect((await advanceMxWithdrawal(withdrawal.id, s.deps)).status).toBe('processing');
    s.orders.get(order.id)!.status = 'completed';
    await advanceMxWithdrawal(withdrawal.id, s.deps);
    s.orders.get(order.id)!.status = 'processing';
    expect((await advanceMxWithdrawal(withdrawal.id, s.deps)).status).toBe('completed');
  });
});

describe('AC11 / edge 1-2: cancellations (no money moved)', () => {
  it('closing Transak cancels; the balance never moved', async () => {
    const s = setup();
    const { withdrawal } = await s.start('20');
    const w = await cancelWithdrawal(s.user, withdrawal.id, 'closed', s.deps);
    expect(w).toMatchObject({ status: 'cancelled', cancelReason: 'closed' });
    expect(s.chain.submitted).toHaveLength(0);
  });

  it('choosing not to sign cancels; a later signature is refused and nothing is broadcast', async () => {
    const s = setup();
    const t = await s.toSign('20');
    await cancelWithdrawal(s.user, t.withdrawal.id, 'not_signed', s.deps);
    await expectError(submitWithdrawal(s.user, t.withdrawal.id, await s.sign(t.typedData.message), s.deps), 'invalid_state');
    expect(s.chain.submitted).toHaveLength(0);
  });

  it('cannot cancel after the money moved', async () => {
    const s = setup();
    const { withdrawal } = await s.sent('20');
    await expectError(cancelWithdrawal(s.user, withdrawal.id, 'closed', s.deps), 'invalid_state');
  });

  it('abandoned withdrawals expire on their own', async () => {
    const s = setup();
    const a = await s.start('20');
    s.clock.advance(61 * 60 * 1000);
    expect((await getUserMxWithdrawal(s.user, a.withdrawal.id, s.deps))).toMatchObject({ status: 'cancelled', cancelReason: 'expired' });
    const t = await s.toSign('20');
    s.clock.advance(20 * 60 * 1000);
    expect((await getUserMxWithdrawal(s.user, t.withdrawal.id, s.deps))).toMatchObject({ status: 'cancelled', cancelReason: 'not_signed' });
  });
});

describe('limits and activity', () => {
  it('in-progress and done count toward the 200 USDC; cancelled ones do not', async () => {
    const s = setup({ balance: USDC(500) });
    const a = await s.start('50');
    await cancelWithdrawal(s.user, a.withdrawal.id, 'closed', s.deps);
    await s.sent('150');
    const l = await mxLimits(s.user, s.deps);
    expect(l).toMatchObject({ usedUsdc: USDC(150), remainingUsdc: USDC(50) });
    expect(l.active?.status).toBe('sending');
    await expectError(quoteWithdrawal(s.user, '60', s.deps), 'daily_limit');
  });

  it('only withdrawals whose USDC left the wallet appear in the activity', async () => {
    const s = setup();
    const a = await s.start('20');
    await cancelWithdrawal(s.user, a.withdrawal.id, 'closed', s.deps);
    const { withdrawal } = await s.sent('20');
    const list = await listUserMxWithdrawals(s.user.id, s.deps, 10);
    expect(list.map((w) => w.id)).toEqual([withdrawal.id]);
  });
});
