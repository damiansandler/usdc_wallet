// @vitest-environment jsdom
/** Send → USDC, rendered, with a fake API and a fake Privy signature. */
import { cleanup, render, screen } from '@testing-library/react';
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

const { SendUsdcSheet } = await import('@/components/flows/send-usdc');

const typedData = { domain: {}, types: {}, primaryType: 'x', message: {} };
const lostConnection = () => new TypeError('Failed to fetch');

/** A server that keeps one transfer per idempotency key, like the real one. */
function server(on: { submit?: (t: { status: string }) => unknown; get?: () => unknown } = {}) {
  const byKey = new Map<string, { id: string; status: string; amountUsdc: string; recipientEmail: string; failureReason: string | null }>();
  const view = (t: object) => ({ transfer: { txHash: null, submittedAt: null, createdAt: Date.now(), updatedAt: 0, ...t } });
  fake.answer = ({ path, method, body }) => {
    if (path.endsWith('/limits')) return { minUsdc: '1', maxPerDayUsdc: '500', usedUsdc: '0', remainingUsdc: '500', retryAt: null };
    if (path.endsWith('/recents')) return { recipients: [] };
    if (path.endsWith('/lookup')) return { status: 'found', email: body.email };
    if (path === '/api/transfers' && method === 'POST') {
      const t = byKey.get(body.idempotencyKey) ?? { id: `t${byKey.size + 1}`, status: 'created', amountUsdc: body.amountUsdc, recipientEmail: body.email, failureReason: null };
      byKey.set(body.idempotencyKey, t);
      return { ...view(t), typedData };
    }
    const t = [...byKey.values()].find((x) => path.includes(`/${x.id}`))!;
    if (path.endsWith('/submit')) {
      if (on.submit) return on.submit(t);
      t.status = 'pending';
      return view(t);
    }
    return on.get ? on.get() : view(t);
  };
  return byKey;
}
const submits = () => fake.calls.filter((c) => c.path.endsWith('/submit'));
/** The transfer went out, but neither its answer nor the next question reach the browser. */
const sentButNobodyAnswers = {
  submit: (t: { status: string }) => {
    t.status = 'pending';
    throw lostConnection();
  },
  get: () => {
    throw lostConnection();
  },
};

async function toReview() {
  const user = userEvent.setup();
  render(<SendUsdcSheet balance="50" onBack={() => undefined} onClose={() => undefined} initialEmail="ana@example.com" skipToAmount />);
  const amount = async () => screen.findByRole('textbox', { name: /You send/i });
  const next = async () => user.click(await screen.findByRole('button', { name: 'Continue' }));
  await user.type(await amount(), '10');
  await next();
  return {
    user,
    amount,
    next,
    back: async () => user.click(screen.getAllByRole('button', { name: 'Back' })[0]),
    confirm: async () => user.click(await screen.findByRole('button', { name: /Confirm & send/ })),
  };
}

beforeEach(() => {
  fake.calls.length = 0;
  sessionStorage.clear();
  fake.sign = async () => ({ signature: '0xsigned' });
});
afterEach(cleanup);

describe('Send USDC: the connection drops after signing', () => {
  it('if the transfer did go out, it shows it in progress instead of offering to send again', async () => {
    const sent = server({ submit: sentButNobodyAnswers.submit });
    const { confirm } = await toReview();
    await confirm();
    expect(await screen.findByText(/^Sending \$10/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Confirm & send/ })).toBeNull();
    expect(sent.size).toBe(1);
  });

  it('if nobody answers, it says confirming again is safe, and it is', async () => {
    const sent = server(sentButNobodyAnswers);
    const { confirm } = await toReview();
    await confirm();
    expect((await screen.findByRole('alert')).textContent).toMatch(/won't be sent twice/);
    await confirm();
    expect(await screen.findByText(/^Sending \$10/)).toBeTruthy();
    expect(sent.size).toBe(1);
    expect(submits()).toHaveLength(1);
  });

  it('going back and confirming the same send again finds the first one, never a second transfer', async () => {
    const sent = server(sentButNobodyAnswers);
    const { confirm, back, next } = await toReview();
    await confirm();
    await screen.findByRole('alert');
    await back();
    await next();
    await confirm();
    expect(await screen.findByText(/^Sending \$10/)).toBeTruthy();
    expect(sent.size).toBe(1);
    expect(submits()).toHaveLength(1);
  });

  it('typing another amount and then the same one again is still the first transfer', async () => {
    const sent = server(sentButNobodyAnswers);
    const { user, amount, confirm, back, next } = await toReview();
    await confirm();
    await screen.findByRole('alert');
    await back();
    await user.clear(await amount());
    await user.type(await amount(), '12');
    await user.clear(await amount());
    await user.type(await amount(), '10.00');
    await next();
    await confirm();
    expect(await screen.findByText(/^Sending \$10/)).toBeTruthy();
    expect(sent.size).toBe(1);
  });
});

describe('Send USDC: leaving the screen after the connection drops', () => {
  it('coming back and sending the same again finds the first transfer', async () => {
    const sent = server(sentButNobodyAnswers);
    const first = await toReview();
    await first.confirm();
    await screen.findByRole('alert');
    cleanup(); // back to the Send menu, the sheet closed or the page reloaded
    const second = await toReview();
    await second.confirm();
    expect(await screen.findByText(/^Sending \$10/)).toBeTruthy();
    expect(sent.size).toBe(1);
    expect(submits()).toHaveLength(1);
  });

  it('once its state was shown, the same send again is a new one', async () => {
    const sent = server();
    const first = await toReview();
    await first.confirm();
    await screen.findByText(/^Sending \$10/);
    cleanup();
    const second = await toReview();
    await second.confirm();
    await screen.findByText(/^Sending \$10/);
    expect(sent.size).toBe(2);
  });

  it('cancelling the second signature does not claim that nothing was sent: the first one may still go out', async () => {
    server({
      submit: () => {
        throw lostConnection(); // still being processed: the transfer is `created`
      },
    });
    const { confirm } = await toReview();
    await confirm();
    await screen.findByRole('alert');
    fake.sign = async () => {
      throw new Error('User rejected the request');
    };
    await confirm();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).not.toMatch(/nothing was sent/i);
    expect(alert.textContent).toMatch(/won't be sent twice/);
  });
});

describe('Send USDC: a new transfer is a new attempt', () => {
  it('another amount starts another transfer', async () => {
    const sent = server();
    fake.sign = async () => {
      throw new Error('User rejected the request');
    };
    const { user, amount, confirm, back, next } = await toReview();
    await confirm();
    expect((await screen.findByRole('alert')).textContent).toBe('Signature cancelled. Nothing was sent.');
    await back();
    await user.clear(await amount());
    await user.type(await amount(), '12');
    await next();
    await confirm();
    await screen.findByRole('alert');
    expect([...sent.values()].map((t) => t.amountUsdc)).toEqual(['10', '12']);
    expect(submits()).toHaveLength(0);
  });

  it('Try again after a failed transfer starts another one', async () => {
    const sent = server({
      submit: (t) => {
        t.status = 'failed';
        return { transfer: { ...t, failureReason: 'Not enough balance', txHash: null, submittedAt: null, createdAt: Date.now() } };
      },
    });
    const { user, confirm } = await toReview();
    await confirm();
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    await confirm();
    await screen.findByRole('button', { name: 'Try again' });
    expect(sent.size).toBe(2);
  });
});
