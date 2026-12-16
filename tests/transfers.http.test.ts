/** Send → USDC routes: fake Privy session and network, real test database. */
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keccak256, toHex, type Address, type Hash, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { DirectoryUser, TransferDeps } from '@/server/transfers/flow';
import { typedDataFor, type TransferAuthorization } from '@/server/eip3009';
import { insertWithdrawal } from '@/server/co-withdrawals/store';
import { RULES } from '@/server/rate-limit';
import { breBWithdrawal } from './helpers';

const keys = vi.hoisted(() => ({ sender: '' as `0x${string}` }));
const session = vi.hoisted(() => ({
  user: { id: '', email: 'carlos@example.com' as string | null, walletAddress: null as Address | null, isAdmin: false },
}));
vi.mock('@/server/auth', async (orig) => {
  const actual = await orig<typeof import('@/server/auth')>();
  return { ...actual, requireUser: async () => session.user, requireAdmin: async () => ({ ...session.user, isAdmin: true }) };
});

const MARIA: DirectoryUser = { id: 'did:privy:maria', email: 'maria.gomez@example.com', walletAddress: '0x2222222222222222222222222222222222222222', isAdmin: false };
const submitted: TransferAuthorization[] = [];
const limitState = { maxPerDay: 500_000_000n };
const chainState = { tx: 'pending' as 'pending' | 'confirmed' };
const findMaria = async (email: string) => (email === MARIA.email ? MARIA : null);
const deps: TransferDeps = {
  directory: { findByEmail: findMaria },
  chain: {
    usdcBalanceOf: async () => 100_000_000n,
    submitAuthorization: async (auth: TransferAuthorization, signature: Hex, onSigned: (h: Hash) => void | Promise<void>) => {
      const hash = keccak256(toHex(`${auth.nonce}${signature}`));
      await onSigned(hash);
      submitted.push(auth);
      return { state: 'broadcast' as const, hash };
    },
    txStatus: async () => chainState.tx,
    authorizationUsed: async () => false,
  },
  limits: () => ({ min: 1_000_000n, maxPerDay: limitState.maxPerDay }),
  authorizationTtlSeconds: 900,
  now: Date.now,
};
vi.mock('@/server/transfers/deps', () => ({ transferDeps: () => deps }));
const buildReceipt = vi.hoisted(() => vi.fn());
vi.mock('@/server/transfers/receipt', async (orig) => {
  const actual = await orig<typeof import('@/server/transfers/receipt')>();
  buildReceipt.mockImplementation(actual.buildTransferReceiptPdf);
  return { ...actual, buildTransferReceiptPdf: buildReceipt };
});

const { POST: createTransfer } = await import('@/app/api/transfers/route');
const { POST: lookup } = await import('@/app/api/transfers/lookup/route');
const { GET: limits } = await import('@/app/api/transfers/limits/route');
const { GET: getOne } = await import('@/app/api/transfers/[id]/route');
const { POST: submit } = await import('@/app/api/transfers/[id]/submit/route');
const { GET: recents } = await import('@/app/api/send/recents/route');
const { GET: receipt } = await import('@/app/api/transfers/[id]/receipt/route');
const { activityFor } = await import('@/server/activity');

const post = (body: unknown) => new Request('http://localhost/api', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const get = () => new Request('http://localhost/api');
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  keys.sender = generatePrivateKey();
  session.user = { id: `did:privy:${randomUUID()}`, email: 'carlos@example.com', walletAddress: privateKeyToAccount(keys.sender).address, isAdmin: false };
  submitted.length = 0;
  limitState.maxPerDay = 500_000_000n;
  chainState.tx = 'pending';
  deps.directory.findByEmail = findMaria;
});

const sign = (auth: TransferAuthorization) =>
  privateKeyToAccount(keys.sender).signTypedData({
    ...typedDataFor(auth),
    message: { ...auth, value: BigInt(auth.value), validAfter: BigInt(auth.validAfter), validBefore: BigInt(auth.validBefore) },
  });

describe('USDC transfers API', () => {
  it('C22: the admin account gets 403 on every route', async () => {
    session.user.isAdmin = true;
    expect((await createTransfer(post({ email: MARIA.email, amountUsdc: '5', idempotencyKey: 'k' }))).status).toBe(403);
    expect((await lookup(post({ email: MARIA.email }))).status).toBe(403);
    expect((await limits(get())).status).toBe(403);
    expect((await recents(get())).status).toBe(403);
    expect((await getOne(get(), ctx(randomUUID()))).status).toBe(403);
    expect((await submit(post({ signature: '0x00' }), ctx(randomUUID()))).status).toBe(403);
  });

  it('C5/C6/C8: lookup says whether the user exists and never returns the wallet', async () => {
    const found = await lookup(post({ email: ' MARIA.gomez@example.com' }));
    const body = await found.json();
    expect(body).toEqual({ status: 'found', email: 'maria.gomez@example.com' });
    expect(JSON.stringify(body)).not.toMatch(/0x/i);
    expect(await (await lookup(post({ email: 'nadie@example.com' }))).json()).toMatchObject({ status: 'not_found' });
    const addr = await lookup(post({ email: MARIA.walletAddress }));
    expect(addr.status).toBe(400);
    expect(await addr.json()).toMatchObject({ code: 'wallet_address_not_accepted' });
  });

  it('looking people up by email is limited: past the limit the directory is not asked, and sending counts too', async () => {
    const asked = vi.fn(findMaria);
    deps.directory.findByEmail = asked;
    for (let i = 0; i < RULES.lookup.max; i++) expect((await lookup(post({ email: `someone${i}@example.com` }))).status).toBe(200);
    expect(asked).toHaveBeenCalledTimes(RULES.lookup.max);

    const blocked = await lookup(post({ email: MARIA.email }));
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await blocked.json()).toMatchObject({ code: 'rate_limited', retryAt: expect.any(Number) });
    // Starting a transfer also says whether an email is registered: it can't be the way around the limit.
    expect((await createTransfer(post({ email: MARIA.email, amountUsdc: '5', idempotencyKey: randomUUID() }))).status).toBe(429);
    expect(asked).toHaveBeenCalledTimes(RULES.lookup.max);

    session.user = { ...session.user, id: `did:privy:${randomUUID()}` };
    expect((await lookup(post({ email: MARIA.email }))).status).toBe(200);
  });

  it('C16: the server decides the destination and amount even if the client sends others', async () => {
    const res = await createTransfer(
      post({ email: MARIA.email, amountUsdc: '5', idempotencyKey: randomUUID(), to: '0x9999999999999999999999999999999999999999', value: '999000000' }),
    );
    expect(res.status).toBe(201);
    const { transfer, typedData } = await res.json();
    expect(typedData.message).toMatchObject({ from: session.user.walletAddress, to: MARIA.walletAddress, value: '5000000' });
    expect(JSON.stringify(transfer)).not.toContain(MARIA.walletAddress!);

    const sent = await submit(post({ signature: await sign(typedData.message) }), ctx(transfer.id));
    expect(sent.status).toBe(200);
    expect(submitted[0]).toMatchObject({ to: MARIA.walletAddress, value: '5000000' });
  });

  it('C17: creating and submitting the signature twice yields a single send', async () => {
    const key = randomUUID();
    const a = await (await createTransfer(post({ email: MARIA.email, amountUsdc: '5', idempotencyKey: key }))).json();
    const b = await (await createTransfer(post({ email: MARIA.email, amountUsdc: '5', idempotencyKey: key }))).json();
    expect(a.transfer.id).toBe(b.transfer.id);
    const sig = await sign(a.typedData.message);
    const [r1, r2] = await Promise.all([submit(post({ signature: sig }), ctx(a.transfer.id)), submit(post({ signature: sig }), ctx(a.transfer.id))]);
    expect([r1.status, r2.status]).toEqual([200, 200]);
    expect(submitted).toHaveLength(1);
  });

  it('C12: exceeding the daily maximum answers 429 with the remaining allowance', async () => {
    limitState.maxPerDay = 10_000_000n;
    expect((await createTransfer(post({ email: MARIA.email, amountUsdc: '7', idempotencyKey: randomUUID() }))).status).toBe(201);
    const res = await createTransfer(post({ email: MARIA.email, amountUsdc: '5', idempotencyKey: randomUUID() }));
    expect(res.status).toBe(429);
    const body = await res.json();
    expect(body).toMatchObject({ code: 'daily_limit', remainingUsdc: '3' });
    expect(typeof body.retryAt).toBe('number');
    expect(await (await limits(get())).json()).toMatchObject({ minUsdc: '1', maxPerDayUsdc: '10', usedUsdc: '7', remainingUsdc: '3' });
  });

  it('validates the body and errors carry a code', async () => {
    expect((await createTransfer(post({ email: MARIA.email }))).status).toBe(400);
    expect((await submit(post({}), ctx(randomUUID()))).status).toBe(400);
    const below = await createTransfer(post({ email: MARIA.email, amountUsdc: '0.5', idempotencyKey: randomUUID() }));
    expect(await below.json()).toMatchObject({ code: 'below_minimum' });
    expect((await getOne(get(), ctx(randomUUID()))).status).toBe(404);
    // An id that is not a UUID is "does not exist", not a server error.
    expect((await getOne(get(), ctx('abc'))).status).toBe(404);
    expect((await getOne(get(), ctx('-'.repeat(36)))).status).toBe(404);
    expect((await submit(post({ signature: '0x00' }), ctx('abc'))).status).toBe(404);
  });

  it('C7: your own email and an admin account cannot receive', async () => {
    expect(await (await lookup(post({ email: 'carlos@example.com' }))).json()).toMatchObject({ status: 'self' });
    deps.directory.findByEmail = async (email) =>
      email === MARIA.email ? MARIA : email === 'admin@example.com' ? { id: 'did:privy:admin', email, walletAddress: MARIA.walletAddress, isAdmin: true } : null;
    expect(await (await lookup(post({ email: 'admin@example.com' }))).json()).toMatchObject({ status: 'cannot_receive' });
    const res = await createTransfer(post({ email: 'admin@example.com', amountUsdc: '5', idempotencyKey: randomUUID() }));
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: 'recipient_cannot_receive' });
  });

  it('another user cannot see or submit a send that belongs to someone else', async () => {
    const { transfer, typedData } = await (await createTransfer(post({ email: MARIA.email, amountUsdc: '5', idempotencyKey: randomUUID() }))).json();
    const sig = await sign(typedData.message);
    session.user = { ...session.user, id: 'did:privy:otro' };
    expect((await getOne(get(), ctx(transfer.id))).status).toBe(404);
    expect((await submit(post({ signature: sig }), ctx(transfer.id))).status).toBe(404);
  });

  it('C4: returns recent recipients', async () => {
    const { transfer, typedData } = await (await createTransfer(post({ email: MARIA.email, amountUsdc: '7', idempotencyKey: randomUUID() }))).json();
    await submit(post({ signature: await sign(typedData.message) }), ctx(transfer.id));
    await insertWithdrawal(breBWithdrawal(session.user.id));
    expect(await (await recents(get())).json()).toEqual({
      recipients: [
        expect.objectContaining({ kind: 'bre-b', keyValue: '@mama-medellin', holderName: 'Rosa Pérez' }),
        expect.objectContaining({ kind: 'usdc', email: MARIA.email, lastAmountUsdc: '7' }),
      ],
    });
  });
});

// Spec 006, criterion 6: a USDC send also ends with "Download receipt".
describe('PDF receipt for a USDC send', () => {
  async function sentTransfer() {
    const { transfer, typedData } = await (await createTransfer(post({ email: MARIA.email, amountUsdc: '5', idempotencyKey: randomUUID() }))).json();
    await submit(post({ signature: await sign(typedData.message) }), ctx(transfer.id));
    return transfer.id as string;
  }

  it('only once confirmed on the network: before that it answers 409', async () => {
    const id = await sentTransfer();
    expect((await receipt(get(), ctx(id))).status).toBe(409);
    chainState.tx = 'confirmed';
    const pdf = await receipt(get(), ctx(id));
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get('content-type')).toBe('application/pdf');
    expect(pdf.headers.get('content-disposition')).toBe(`attachment; filename="usdc-receipt-${id.slice(0, 8)}.pdf"`);
    expect(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('another user cannot see it and the admin account gets 403', async () => {
    const id = await sentTransfer();
    chainState.tx = 'confirmed';
    session.user = { ...session.user, id: `did:privy:${randomUUID()}` };
    expect((await receipt(get(), ctx(id))).status).toBe(404);
    session.user.isAdmin = true;
    expect((await receipt(get(), ctx(id))).status).toBe(403);
  });
});

// Spec 007: all visitors share the demo account and its credentials are public. The email one
// visitor typed must not come back in any response, because the next one would read it.
describe('demo account: the recipient never comes back in any response', () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_DEMO_EMAIL = 'demo@example.com';
    process.env.TREASURY_PRIVATE_KEY = generatePrivateKey(); // activity asks for it; nothing goes out to the network
    chainState.tx = 'confirmed';
  });
  afterEach(() => {
    delete process.env.NEXT_PUBLIC_DEMO_EMAIL;
  });

  /** Everything the API answers to whoever looks at the account after a USDC send and one to Colombia. */
  async function everything() {
    const created = await (await createTransfer(post({ email: MARIA.email, amountUsdc: '5', idempotencyKey: randomUUID() }))).json();
    const sent = await (await submit(post({ signature: await sign(created.typedData.message) }), ctx(created.transfer.id))).json();
    await insertWithdrawal(breBWithdrawal(session.user.id));
    const again = await (await getOne(get(), ctx(created.transfer.id))).json();
    await receipt(get(), ctx(created.transfer.id));
    return { created, sent, again, recents: await (await recents(get())).json(), activity: await activityFor(session.user, 10) };
  }

  it('not on sending, not on fetching it, not in recents, not in activity, not in the receipt', async () => {
    session.user.email = 'demo@example.com';
    const all = await everything();
    expect(JSON.stringify(all)).not.toContain(MARIA.email);
    expect(JSON.stringify(all)).not.toContain('@mama-medellin');
    expect(all.again.transfer).toMatchObject({ status: 'confirmed', amountUsdc: '5', recipientEmail: null });
    expect(all.recents).toEqual({ recipients: [] });
    expect(all.activity.map((i) => i.description)).toContain('Sent to a USDC Wallet user');
    expect(buildReceipt).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ hideCounterparty: true }));
  });

  it('nor the email of whoever sends USDC to the demo account', async () => {
    const created = await (await createTransfer(post({ email: MARIA.email, amountUsdc: '5', idempotencyKey: randomUUID() }))).json();
    await submit(post({ signature: await sign(created.typedData.message) }), ctx(created.transfer.id));
    await getOne(get(), ctx(created.transfer.id));
    const received = async (email: string) =>
      (await activityFor({ id: MARIA.id, email, walletAddress: MARIA.walletAddress, isAdmin: false }, 10)).find((i) => i.id === `tr_${created.transfer.id}`);
    expect(await received('demo@example.com')).toMatchObject({ type: 'deposit', description: 'Received from a USDC Wallet user' });
    expect(await received(MARIA.email!)).toMatchObject({ type: 'deposit', description: 'Received from carlos@example.com' });
  });

  it('a regular account still sees them', async () => {
    const all = await everything();
    expect(all.again.transfer.recipientEmail).toBe(MARIA.email);
    expect(all.recents.recipients).toHaveLength(2);
    expect(all.activity.map((i) => i.description)).toContain(`Sent to ${MARIA.email}`);
    expect(buildReceipt).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ hideCounterparty: false }));
  });
});
