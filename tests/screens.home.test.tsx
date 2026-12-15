// @vitest-environment jsdom
/** Home and Add money, rendered: what the user sees when a request fails. */
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BalanceCard } from '@/components/home/balance';
import { BorrowWidget } from '@/components/card/borrow-widget';

const fake = vi.hoisted(() => ({ answer: (async () => ({})) as (path: string, init?: RequestInit) => Promise<unknown>, calls: [] as string[] }));
vi.mock('@/lib/api', async (original) => {
  const api = (path: string, init?: RequestInit) => {
    fake.calls.push(path);
    return fake.answer(path, init);
  };
  return { ...(await original<typeof import('@/lib/api')>()), useApi: () => api };
});
const { RecentActivity } = await import('@/components/home/activity');
const { AddMoneySheet } = await import('@/components/flows/add-money');

beforeEach(() => {
  vi.useFakeTimers();
  fake.calls.length = 0;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('Home: Add and Send while the account is not ready', () => {
  const card = (p: { isAdmin?: boolean; accountError?: boolean; canTransact?: boolean }) =>
    render(
      <BalanceCard balance="10" error={null} syncing={false} isAdmin={false} accountError={false} canTransact={false} {...p}
        onSync={() => undefined} onDeposit={() => undefined} onSend={() => undefined} onWithdraw={() => undefined} onReceive={() => undefined} />,
    );
  const addTitle = () => screen.getByText('Add').closest('button')!.title;

  it('only the treasury account is told that it is the treasury', () => {
    card({});
    expect(addTitle()).toBe('Loading your account…');
    cleanup();
    card({ accountError: true });
    expect(addTitle()).toMatch(/couldn't load your account/);
    cleanup();
    card({ isAdmin: true });
    expect(addTitle()).toMatch(/treasury/);
  });

  it('Borrow says that it is not available yet', () => {
    render(<BorrowWidget />);
    expect(screen.getByText('Soon')).toBeTruthy();
  });
});

describe('Activity', () => {
  it('a failed update does not leave a movement "Pending" forever', async () => {
    const item = (status: string) => ({ items: [{ id: 'tr_1', type: 'transfer', amountUsdc: '5', status, description: 'Sent to ana@example.com', txHash: null, createdAt: 0 }] });
    const answers: (() => Promise<unknown>)[] = [async () => item('pending'), () => Promise.reject(new TypeError('Failed to fetch')), async () => item('confirmed')];
    fake.answer = () => (answers.shift() ?? (async () => item('confirmed')))();
    render(<RecentActivity refreshKey={0} />);
    await pass(20_000);
    expect(fake.calls).toHaveLength(3);
    expect(screen.getByText('Completed')).toBeTruthy();
  });
});

describe('Add money', () => {
  it('a quote that failed can be asked again, and its error goes away', async () => {
    const quote = { amountUsdc: '25.00', totalUsd: '27.00', remainingTodayUsdc: '200.00', maxPerPurchaseUsdc: '100', fees: { total: '2.00', card: '1.00', chargebackProtection: '1.00', gas: '0', network: '0', fx: '0' } };
    let down = true;
    fake.answer = async (_path, init) => {
      const { amountUsdc } = JSON.parse(String(init?.body));
      if (amountUsdc === '25' && down) throw new TypeError('Failed to fetch');
      return { ...quote, amountUsdc };
    };
    render(<AddMoneySheet onClose={() => undefined} />);
    act(() => screen.getByRole('button', { name: '$25' }).click());
    await pass(1000);
    expect(screen.getByRole('alert').textContent).toMatch(/couldn't reach the server/);
    down = false;
    act(() => screen.getByRole('button', { name: 'Try again' }).click());
    await pass(1000);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: /Pay \$27/ })).toBeTruthy();
  });
});
