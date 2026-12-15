// @vitest-environment jsdom
/** Add money, rendered, with a fake API. Coinflow's screen is an iframe that never loads here. */
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Call = { path: string; method: string; body: { amountUsdc?: string; unfinished?: string[] } };
const fake = vi.hoisted(() => ({
  calls: [] as Call[],
  answer: (() => {
    throw new Error('not set');
  }) as (call: Call) => unknown,
}));

vi.mock('@privy-io/react-auth', () => ({ usePrivy: () => ({}) }));
vi.mock('@/lib/api', async (original) => {
  const api = async (path: string, init: RequestInit = {}) => {
    const call = { path, method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : {} };
    fake.calls.push(call);
    return fake.answer(call);
  };
  return { ...(await original<typeof import('@/lib/api')>()), useApi: () => api };
});

const { ApiError } = await import('@/lib/api');
const { AddMoneySheet } = await import('@/components/flows/add-money');

const fees = { card: '0.75', chargebackProtection: '0.48', gas: '0.04', network: '0.00', fx: '0.00', total: '1.27' };
const purchase = (id: string, status: string, amountUsdc = '25.00') => ({
  id, status, amountUsdc, totalUsd: '26.27', fees, coinflowPaymentId: null, forwardTxHash: null, failure: null, notice: null, held: false, createdAt: Date.now(), depositedAt: null,
});

/** A server with Coinflow behind it: `paid` are the purchases that have a payment. `offline` cuts every answer. */
function server() {
  const state = { ids: [] as string[], paid: new Map<string, string>(), offline: false };
  const view = (id: string) => purchase(id, state.paid.get(id) ?? 'created');
  fake.answer = ({ path, method, body }) => {
    if (state.offline) throw new TypeError('Failed to fetch');
    if (path.endsWith('/quote')) return { amountUsdc: body.amountUsdc, fees, totalUsd: '26.27', remainingTodayUsdc: '200.00', maxPerPurchaseUsdc: '100.00' };
    if (path === '/api/purchases' && method === 'POST') {
      const found = (body.unfinished ?? []).find((id) => state.paid.has(id));
      if (found) throw new ApiError(409, 'You already paid', { error: 'You already paid', code: 'payment_found', purchase: view(found) });
      const id = `p${state.ids.length + 1}`;
      state.ids.push(id);
      return { purchase: view(id), checkoutUrl: `https://sandbox.coinflow.cash/checkout/${id}` };
    }
    return { purchase: view(path.split('/')[3]) };
  };
  return state;
}

const checkout = () => screen.findByTitle('Coinflow secure checkout');
async function pay(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole('button', { name: '$25' }));
  await user.click(await screen.findByRole('button', { name: /^Pay \$26\.27/ }, { timeout: 3000 }));
}
const open = () => {
  render(<AddMoneySheet onClose={() => undefined} />);
  return userEvent.setup();
};

beforeEach(() => {
  fake.calls.length = 0;
  sessionStorage.clear();
});
afterEach(cleanup);

describe('Add money: the connection drops right after paying', () => {
  it('going back and paying again shows the first payment instead of another checkout', async () => {
    const state = server();
    const user = open();
    await pay(user);
    await checkout();
    state.offline = true;
    state.paid.set('p1', 'processing');
    await user.click(screen.getAllByRole('button', { name: 'Back' })[0]);
    await screen.findByRole('button', { name: '$25' });
    state.offline = false;
    await user.click(await screen.findByRole('button', { name: /^Pay \$26\.27/ }, { timeout: 3000 }));
    expect(await screen.findByText(/don't pay again/i)).toBeTruthy();
    expect(screen.queryByTitle('Coinflow secure checkout')).toBeNull();
    expect(state.ids).toEqual(['p1']);
  });

  it('also after closing the screen or reloading the page, and says the card was not charged again', async () => {
    const state = server();
    const user = open();
    await pay(user);
    await checkout();
    state.paid.set('p1', 'deposited');
    cleanup();
    const again = open();
    await pay(again);
    expect(await screen.findByText(/This is your earlier payment/)).toBeTruthy();
    expect(state.ids).toEqual(['p1']);
  });

  it('back on the amount, the payment shows up by itself as soon as the server knows', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const state = server();
      const user = open();
      await pay(user);
      await checkout();
      await user.click(screen.getAllByRole('button', { name: 'Back' })[0]);
      state.paid.set('p1', 'processing');
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(await screen.findByText(/don't pay again/i)).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('if the server cannot check the first payment, no checkout opens and the error shows', async () => {
    const state = server();
    const user = open();
    await pay(user);
    await checkout();
    await user.click(screen.getAllByRole('button', { name: 'Back' })[0]);
    const normal = fake.answer;
    fake.answer = (c) => {
      if (c.path === '/api/purchases') throw new ApiError(502, 'The card processor is not responding. Try again in a moment.', { code: 'provider' });
      return normal(c);
    };
    await user.click(await screen.findByRole('button', { name: /^Pay \$26\.27/ }, { timeout: 3000 }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/not responding/);
    expect(state.ids).toEqual(['p1']);
  });
});

describe('Add money: what the tab remembers', () => {
  const coinflowSaysPaid = () =>
    act(async () => {
      window.dispatchEvent(new MessageEvent('message', { origin: 'https://sandbox.coinflow.cash', data: JSON.stringify({ data: 'success', info: { paymentId: 'pay_1' } }) }));
    });
  const unfinished = () => fake.calls.filter((c) => c.path === '/api/purchases').at(-1)!.body.unfinished;

  it("Coinflow's success message is not enough to forget a checkout: the server has to know about it", async () => {
    const state = server();
    const user = open();
    await pay(user);
    await checkout();
    state.offline = true;
    await coinflowSaysPaid();
    cleanup();
    state.offline = false;
    const again = open();
    await pay(again);
    expect(unfinished()).toEqual(['p1']);
  });

  it('a first payment confirmed late is shown even with the second checkout open, and the second is still remembered', async () => {
    const state = server();
    const user = open();
    await pay(user);
    await checkout();
    await user.click(screen.getAllByRole('button', { name: 'Back' })[0]);
    await user.click(await screen.findByRole('button', { name: /^Pay \$26\.27/ }, { timeout: 3000 }));
    await waitFor(() => expect(state.ids).toEqual(['p1', 'p2']));
    await checkout();
    state.paid.set('p1', 'processing');
    expect(await screen.findByText(/This is your earlier payment/, {}, { timeout: 8000 })).toBeTruthy();
    expect(Object.keys(JSON.parse(sessionStorage.getItem('open-checkouts')!))).toEqual(['p2']);
  }, 15_000);

  it('a declined checkout is still checked on the next purchase: another card may have gone through on it', async () => {
    const state = server();
    const user = open();
    await pay(user);
    await checkout();
    state.paid.set('p1', 'failed');
    await user.click(await screen.findByRole('button', { name: 'Try again' }, { timeout: 6000 }));
    state.paid.clear();
    await user.click(await screen.findByRole('button', { name: /^Pay \$26\.27/ }, { timeout: 3000 }));
    await checkout();
    expect(unfinished()).toEqual(['p1']);
  }, 15_000);

  it('a checkout declined while the user is back on the amount is also kept, and no longer polled', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const state = server();
      const user = open();
      await pay(user);
      await checkout();
      await user.click(screen.getAllByRole('button', { name: 'Back' })[0]);
      state.paid.set('p1', 'failed');
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      const polls = () => fake.calls.filter((c) => c.path === '/api/purchases/p1').length;
      const before = polls();
      await act(() => vi.advanceTimersByTimeAsync(30_000));
      expect(before).toBeGreaterThan(0);
      expect(polls()).toBe(before);
      state.paid.clear();
      await user.click(await screen.findByRole('button', { name: /^Pay \$26\.27/ }, { timeout: 3000 }));
      await checkout();
      expect(unfinished()).toEqual(['p1']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('with the browser storage blocked, going back and paying again is still checked', async () => {
    const blocked = () => {
      throw new Error('blocked');
    };
    const spies = [vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked), vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)];
    try {
      server();
      const user = open();
      await pay(user);
      await checkout();
      await user.click(screen.getAllByRole('button', { name: 'Back' })[0]);
      await user.click(await screen.findByRole('button', { name: /^Pay \$26\.27/ }, { timeout: 3000 }));
      await checkout();
      expect(unfinished()).toEqual(['p1']);
    } finally {
      spies.forEach((s) => s.mockRestore());
    }
  });
});

describe('Add money: a new purchase is still possible', () => {
  it('leaving the checkout without paying opens another one', async () => {
    const state = server();
    const user = open();
    await pay(user);
    await checkout();
    await user.click(screen.getAllByRole('button', { name: 'Back' })[0]);
    await user.click(await screen.findByRole('button', { name: /^Pay \$26\.27/ }, { timeout: 3000 }));
    await checkout();
    expect(state.ids).toEqual(['p1', 'p2']);
  });

  it('once the result of a payment was shown, the next purchase is a new one', async () => {
    const state = server();
    const user = open();
    await pay(user);
    await checkout();
    state.paid.set('p1', 'deposited');
    await screen.findByText('Funds added', { selector: 'h1, h2, h3, p' }, { timeout: 6000 });
    cleanup();
    const again = open();
    await pay(again);
    await checkout();
    expect(state.ids).toEqual(['p1', 'p2']);
  }, 15_000);
});
