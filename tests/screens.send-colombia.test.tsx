// @vitest-environment jsdom
/** Send → Bank account → Colombia, rendered, with a fake API and a fake Privy signature. */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Call = { path: string; method: string; body: Record<string, string> };
const fake = vi.hoisted(() => ({
  calls: [] as Call[],
  answer: (() => {
    throw new Error('not set');
  }) as (call: Call) => unknown,
  sign: async () => ({ signature: '0xsigned' }),
}));

vi.mock('@privy-io/react-auth', () => ({ useSignTypedData: () => ({ signTypedData: () => fake.sign() }), usePrivy: () => ({}) }));
vi.mock('@/lib/api', async (original) => {
  const api = async (path: string, init: RequestInit = {}) => {
    const call = { path, method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : {} };
    fake.calls.push(call);
    return fake.answer(call);
  };
  return { ...(await original<typeof import('@/lib/api')>()), useApi: () => api };
});

const { SendColombiaSheet } = await import('@/components/flows/send-colombia');

const QUOTE = { ok: true, rail: 'bre-b', amountUsdc: '10', exchangeRate: '3950', exchangeFeePercent: '1', transactionFeeUsdc: '0', feeTotalUsdc: '0.1', estimatedCop: '39105', minAmountUsdc: '0.01', expiresAt: null };
const withdrawal = (status: string) => ({
  id: 'w1', status, amountUsdc: '10.00', keyValue: '@maria', holderName: 'Maria Gomez', quote: QUOTE, copAmount: null, exchangeRate: null,
  depositTxHash: null, failedStep: null, notice: null, failureReason: null, createdAt: 0, updatedAt: 0,
});
const typedData = { domain: {}, types: {}, primaryType: 'x', message: {} };
const lostConnection = () => new TypeError('Failed to fetch');

/** A server that keeps one cash-out, like the real one; `on` overrides the answer of one route. */
function server(on: { deposit?: () => unknown; get?: () => unknown } = {}) {
  const state = { status: 'payout_created' };
  fake.answer = ({ path, method, body }) => {
    if (path.endsWith('/validate-key')) return { valid: true, holderName: body.keyValue === '@maria' ? 'Maria Gomez' : 'Someone Else' };
    if (path.endsWith('/quote')) return QUOTE;
    if (path.endsWith('/deposit')) return on.deposit ? on.deposit() : { withdrawal: withdrawal((state.status = 'awaiting_deposit')) };
    if (method === 'POST') return { withdrawal: withdrawal(state.status), typedData };
    return on.get ? on.get() : { withdrawal: withdrawal(state.status) };
  };
  return state;
}
const starts = () => fake.calls.filter((c) => c.path === '/api/withdrawals' && c.method === 'POST');
const deposits = () => fake.calls.filter((c) => c.path.endsWith('/deposit'));

async function toReview() {
  const user = userEvent.setup();
  render(<SendColombiaSheet balance="50" onClose={() => undefined} initialKey="@maria" />);
  await screen.findByText('Maria Gomez');
  await user.type(screen.getByRole('textbox', { name: /amount|0|send/i }), '10');
  await user.click(await screen.findByRole('button', { name: 'Continue' }));
  return { user, confirm: async () => user.click(await screen.findByRole('button', { name: /Confirm & send/ })) };
}

beforeEach(() => {
  fake.calls.length = 0;
  sessionStorage.clear();
  fake.sign = async () => ({ signature: '0xsigned' });
});
afterEach(cleanup);

describe('Colombia: the connection drops after signing', () => {
  it('if the deposit did arrive, it shows the transfer in progress instead of offering to send again', async () => {
    const state = server({
      deposit: () => {
        state.status = 'awaiting_deposit';
        throw lostConnection();
      },
    });
    const { confirm } = await toReview();
    await confirm();
    expect(await screen.findByText(/^Sending \$10/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Confirm & send/ })).toBeNull();
    expect(starts()).toHaveLength(1);
  });

  it('if nobody answers, confirming again reuses the same attempt and does not sign twice', async () => {
    const state = server({
      deposit: () => {
        state.status = 'awaiting_deposit';
        throw lostConnection();
      },
      get: () => {
        throw lostConnection();
      },
    });
    const { confirm } = await toReview();
    await confirm();
    expect((await screen.findByRole('alert')).textContent).toMatch(/won't be sent twice/);
    await confirm();
    expect(await screen.findByText(/^Sending \$10/)).toBeTruthy();
    expect(starts()).toHaveLength(2);
    expect(starts()[0].body.idempotencyKey).toBeTruthy();
    expect(starts()[1].body.idempotencyKey).toBe(starts()[0].body.idempotencyKey);
    expect(deposits()).toHaveLength(1);
  });

  it('going back and typing the same amount again is still the same attempt', async () => {
    const state = server({
      deposit: () => {
        state.status = 'awaiting_deposit';
        throw lostConnection();
      },
      get: () => {
        throw lostConnection();
      },
    });
    const { user, confirm } = await toReview();
    await confirm();
    await screen.findByRole('alert');
    await user.click(screen.getAllByRole('button', { name: 'Back' })[0]);
    const amount = await screen.findByRole('textbox', { name: /amount|0|send/i });
    await user.clear(amount);
    await user.type(amount, '10');
    await user.click(await screen.findByRole('button', { name: 'Continue' }));
    await confirm();
    expect(await screen.findByText(/^Sending \$10/)).toBeTruthy();
    expect(starts()).toHaveLength(2);
    expect(starts()[1].body.idempotencyKey).toBe(starts()[0].body.idempotencyKey);
  });

  it('leaving the screen and sending the same again finds the first cash-out', async () => {
    const state = server({
      deposit: () => {
        state.status = 'awaiting_deposit';
        throw lostConnection();
      },
      get: () => {
        throw lostConnection();
      },
    });
    const first = await toReview();
    await first.confirm();
    await screen.findByRole('alert');
    cleanup();
    const second = await toReview();
    await second.confirm();
    expect(await screen.findByText(/^Sending \$10/)).toBeTruthy();
    expect(starts()[1].body.idempotencyKey).toBe(starts()[0].body.idempotencyKey);
    expect(deposits()).toHaveLength(1);
  });

  it('cancelling the signature still says nothing was sent', async () => {
    server();
    fake.sign = async () => {
      throw new Error('User rejected the request');
    };
    const { confirm } = await toReview();
    await confirm();
    expect((await screen.findByRole('alert')).textContent).toBe('Signature cancelled. Nothing was sent.');
    expect(deposits()).toHaveLength(0);
  });
});

describe('Colombia: checking the Bre-B key', () => {
  it('a late answer for the previous key does not validate the new one', async () => {
    server();
    const normal = fake.answer;
    let late: (v: unknown) => void = () => undefined;
    fake.answer = (c) => (c.body.keyValue === '@slow' ? new Promise((r) => (late = r)) : normal(c));
    const user = userEvent.setup();
    render(<SendColombiaSheet balance="50" onClose={() => undefined} initialKey="@slow" />);
    const key = screen.getByPlaceholderText(/@alias/);
    await user.clear(key);
    await user.type(key, '@other');
    late({ valid: true, holderName: 'Wrong Person' });
    await user.type(key, '{Enter}');
    await waitFor(() => expect(screen.getByText('Someone Else')).toBeTruthy());
    expect(screen.queryByText('Wrong Person')).toBeNull();
  });

  it('a key already checked is not checked again when leaving the field: the first click on Continue works', async () => {
    server();
    const user = userEvent.setup();
    render(<SendColombiaSheet balance="50" onClose={() => undefined} initialKey="@maria" />);
    await screen.findByText('Maria Gomez');
    await user.type(screen.getByRole('textbox', { name: /You send/i }), '10');
    await user.click(screen.getByPlaceholderText(/@alias/));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('button', { name: /Confirm & send/ })).toBeTruthy();
    expect(fake.calls.filter((c) => c.path.endsWith('/validate-key'))).toHaveLength(1);
  });

  it('leaving the field checks a key that was not checked yet', async () => {
    server();
    const user = userEvent.setup();
    render(<SendColombiaSheet balance="50" onClose={() => undefined} />);
    await user.type(screen.getByPlaceholderText(/@alias/), '@maria');
    await user.click(screen.getByRole('textbox', { name: /You send/i }));
    expect(await screen.findByText('Maria Gomez')).toBeTruthy();
  });

  it('while the rate loads, the amount and the key cannot change', async () => {
    server();
    const normal = fake.answer;
    const user = userEvent.setup();
    render(<SendColombiaSheet balance="50" onClose={() => undefined} initialKey="@maria" />);
    await screen.findByText('Maria Gomez');
    await user.type(screen.getByRole('textbox', { name: /You send/i }), '10');
    fake.answer = (c) => (c.path.endsWith('/quote') ? new Promise(() => undefined) : normal(c));
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    await waitFor(() => expect((screen.getByRole('textbox', { name: /You send/i }) as HTMLInputElement).disabled).toBe(true));
    expect((screen.getByPlaceholderText(/@alias/) as HTMLInputElement).disabled).toBe(true);
  });
});
