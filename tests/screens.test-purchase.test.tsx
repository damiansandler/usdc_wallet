// @vitest-environment jsdom
/** Card test purchase, rendered, with a fake API and a fake Privy signature. */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Call = { path: string; method: string; body: Record<string, string> };
const fake = vi.hoisted(() => ({
  calls: [] as Call[],
  signatures: 0,
  answer: (() => {
    throw new Error('not set');
  }) as (call: Call) => unknown,
}));

vi.mock('@privy-io/react-auth', () => ({
  useSignTypedData: () => ({
    signTypedData: async () => {
      fake.signatures++;
      return { signature: '0xsigned' };
    },
  }),
  usePrivy: () => ({}),
}));
vi.mock('@/lib/api', async (original) => {
  const api = async (path: string, init: RequestInit = {}) => {
    const call = { path, method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : {} };
    fake.calls.push(call);
    return fake.answer(call);
  };
  return { ...(await original<typeof import('@/lib/api')>()), useApi: () => api };
});

const { TestPurchase } = await import('@/components/card/test-purchase');
const { ApiError } = await import('@/lib/api');

const card = { last4: '4242', expiry: '203012', holderName: null, nickname: null, frozen: false, pinSet: true };
const payment = (status: string) => ({
  id: 'p1', merchant: 'Test Store', amountUsdc: '2.000000', status, declineReason: null, refundStatus: null, txHash: null, refundTxHash: null, createdAt: 0,
});
const typedData = { domain: {}, types: {}, primaryType: 'x', message: {} };
const starts = () => fake.calls.filter((c) => c.path === '/api/card/payments');
const submits = () => fake.calls.filter((c) => c.path.endsWith('/submit'));

/** A server that keeps one payment, like the real one. */
function server(status: string, submit: (state: { status: string }) => unknown) {
  const state = { status };
  fake.answer = ({ path }) => (path.endsWith('/submit') ? submit(state) : { payment: payment(state.status), typedData });
  return state;
}
const show = () => render(<TestPurchase card={card} available="50" onDone={async () => undefined} onClose={() => undefined} />);

beforeEach(() => {
  fake.calls.length = 0;
  fake.signatures = 0;
});
afterEach(cleanup);

describe('test purchase: the card network does not answer', () => {
  it('paying again finds the same payment and says it is still being checked, without signing or approving it', async () => {
    server('created', (state) => {
      state.status = 'signed';
      throw new ApiError(503, 'The card service is unavailable', {});
    });
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('button', { name: /^Pay \$2/ }));
    await user.click(await screen.findByRole('button', { name: 'Sign and pay' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Check Card transactions before trying again/);

    await user.click(await screen.findByRole('button', { name: /^Pay \$2/ }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Check Card transactions before trying again/);
    expect(screen.queryByText('Payment approved')).toBeNull();
    expect(fake.signatures).toBe(1);
    expect(submits()).toHaveLength(1);
    expect(starts()[1].body.idempotencyKey).toBe(starts()[0].body.idempotencyKey);
  });

  it('a payment that did get approved shows its receipt', async () => {
    server('created', (state) => ({ payment: payment((state.status = 'collecting')) }));
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('button', { name: /^Pay \$2/ }));
    await user.click(await screen.findByRole('button', { name: 'Sign and pay' }));
    expect(await screen.findByText('Payment approved')).toBeTruthy();
  });
});
