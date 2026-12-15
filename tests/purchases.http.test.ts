import { randomUUID } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Address } from 'viem';
import type { CheckoutLinkInput, CoinflowApi } from '@/server/providers/coinflow/api';
import type { PurchaseDeps } from '@/server/purchases/flow';

// ---- Doubles: Privy session, flow dependencies and Next's `after`.
const session = vi.hoisted(() => ({
  user: { id: '', email: 'ana@example.com', walletAddress: '0x1111111111111111111111111111111111111111' as Address | null, isAdmin: false },
}));
vi.mock('@/server/auth', async (orig) => {
  const actual = await orig<typeof import('@/server/auth')>();
  return { ...actual, requireUser: async () => session.user };
});

const links: CheckoutLinkInput[] = [];
const coinflow: CoinflowApi = {
  getTotals: async ({ subtotalCents }) => ({ subtotalCents, cardCents: 75, chargebackProtectionCents: 48, gasCents: 4, networkCents: 0, fxCents: 0, totalCents: subtotalCents + 127 }),
  createCheckoutLink: async (input) => {
    links.push(input);
    return 'https://sandbox.coinflow.cash/checkout/x';
  },
  getPayment: async () => null,
  listRecentPayments: async () => [],
};
const deps: PurchaseDeps = {
  coinflow,
  chain: {
    treasuryAddress: () => '0x64Aa32E78CaAa86B6154dB5895C6465c38CFeDD5',
    usdcTransferTo: async () => ({ state: 'not_found' }),
    sendUsdc: async () => {
      throw new Error('must not send');
    },
    txStatus: async () => 'not_found',
  },
  now: Date.now,
};
vi.mock('@/server/purchases/deps', () => ({ purchaseDeps: () => deps }));

const afterQueue = vi.hoisted(() => [] as (() => Promise<void>)[]);
vi.mock('next/server', () => ({ after: (fn: () => Promise<void>) => afterQueue.push(fn) }));

const { POST: createPurchase } = await import('@/app/api/purchases/route');
const { POST: quote } = await import('@/app/api/purchases/quote/route');
const { GET: receipt } = await import('@/app/api/purchases/[id]/receipt/route');
const { POST: webhook } = await import('@/app/api/webhooks/coinflow/route');
const { buildPurchaseReceiptPdf } = await import('@/server/purchases/receipt');
const { getPurchase } = await import('@/server/purchases/store');

const json = (body: unknown, headers: Record<string, string> = {}) =>
  new Request('http://localhost/api', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

beforeEach(() => {
  session.user = { id: `did:privy:${randomUUID()}`, email: 'ana@example.com', walletAddress: '0x1111111111111111111111111111111111111111', isAdmin: false };
  links.length = 0;
  afterQueue.length = 0;
});

describe('purchases API', () => {
  it('the admin account gets 403 (criterion 11)', async () => {
    session.user.isAdmin = true;
    expect((await createPurchase(json({ amountUsdc: '10' }))).status).toBe(403);
    expect((await quote(json({ amountUsdc: '10' }))).status).toBe(403);
  });

  it('ignores a wallet sent by the browser (criterion 12)', async () => {
    const res = await createPurchase(json({ amountUsdc: '10', walletAddress: '0x000000000000000000000000000000000000dEaD' }));
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(links[0].wallet).toBe('0x1111111111111111111111111111111111111111');
    expect((await getPurchase(body.purchase.id))?.walletAddress).toBe('0x1111111111111111111111111111111111111111');
  });

  it('a second checkout is refused while the first one has a payment, and the answer carries that purchase', async () => {
    const first = await (await createPurchase(json({ amountUsdc: '10' }))).json();
    const id: string = first.purchase.id;
    coinflow.listRecentPayments = async () => [{ paymentId: `pay_${randomUUID()}`, status: 'AUTHORIZED', signature: null, subtotalCents: 1000, purchaseId: id }];
    const res = await createPurchase(json({ amountUsdc: '10', unfinished: [id] }));
    coinflow.listRecentPayments = async () => [];
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: 'payment_found', purchase: { id, amountUsdc: '10.00' } });
    expect(links).toHaveLength(1);
  });

  it('rejects a malformed list of unfinished checkouts', async () => {
    for (const unfinished of ['x', [1], Array(41).fill('x')]) expect((await createPurchase(json({ amountUsdc: '10', unfinished }))).status).toBe(400);
  });

  it('rejects invalid amounts with 400', async () => {
    expect((await createPurchase(json({ amountUsdc: '4' }))).status).toBe(400);
    expect((await quote(json({ amountUsdc: '5.123' }))).status).toBe(400);
  });

  it('the receipt exists only for deposited purchases (criterion 9)', async () => {
    const created = await (await createPurchase(json({ amountUsdc: '10' }))).json();
    const res = await receipt(new Request('http://localhost/api'), { params: Promise.resolve({ id: created.purchase.id }) });
    expect(res.status).toBe(409);

    const p = (await getPurchase(created.purchase.id))!;
    const pdf = await buildPurchaseReceiptPdf({ ...p, status: 'deposited', depositedAt: Date.now(), forwardTxHash: `0x${'ab'.repeat(32)}` });
    const doc = await PDFDocument.load(pdf);
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getTitle()).toBe(`Purchase receipt ${p.id}`);
  });
});

describe('Coinflow webhook (criterion 13)', () => {
  it('without a configured key it answers 503', async () => {
    delete process.env.COINFLOW_WEBHOOK_KEY;
    expect((await webhook(json({ eventType: 'Settled', data: { id: 'x' } }, { authorization: 'k' }))).status).toBe(503);
    expect(afterQueue).toHaveLength(0);
  });

  it('with the wrong key it answers 401 and processes nothing', async () => {
    process.env.COINFLOW_WEBHOOK_KEY = 'test-webhook-key';
    expect((await webhook(json({ eventType: 'Settled', data: { id: 'x' } }, { authorization: 'wrong-webhook-k' }))).status).toBe(401);
    expect((await webhook(json({ eventType: 'Settled', data: { id: 'x' } }))).status).toBe(401);
    expect(afterQueue).toHaveLength(0);
  });

  it('with the right key it answers 200 and processes after responding', async () => {
    process.env.COINFLOW_WEBHOOK_KEY = 'test-webhook-key';
    const created = await (await createPurchase(json({ amountUsdc: '10' }))).json();
    const res = await webhook(
      json(
        { eventType: 'Card Payment Declined', data: { id: `pay_${randomUUID()}`, webhookInfo: { purchaseId: created.purchase.id }, declineCode: '63' } },
        { authorization: 'test-webhook-key' },
      ),
    );
    expect(res.status).toBe(200);
    expect(afterQueue).toHaveLength(1);
    await afterQueue[0]();
    expect(await getPurchase(created.purchase.id)).toMatchObject({ status: 'failed', failureCategory: 'contact_bank' });
  });
});
