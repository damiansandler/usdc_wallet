/** Tests SOLO del simulador: escenarios forzados con SIM_SCENARIO y llaves mágicas. */
import { describe, expect, it } from 'vitest';
import { readSimConfig } from '@/server/offramp/mural/simulated/config';
import { SimulatedMuralProvider } from '@/server/offramp/mural/simulated/provider';
import { MemorySimStore } from '@/server/offramp/mural/simulated/store';
import {
  AgreementRequiredError,
  AmountBelowMinimumError,
  IdempotencyConflictError,
  InsufficientFundsError,
  QuoteExpiredError,
  SupportingDetailsRequiredError,
} from '@/server/offramp/errors';
import { fakeClock, payoutInput } from './helpers';

const DELAY = 1_000;

function setup(env: Record<string, string> = {}) {
  const clock = fakeClock();
  const config = readSimConfig({ SIM_PENDING_DELAY_MS: String(DELAY), ...env });
  const provider = new SimulatedMuralProvider(new MemorySimStore(), config, { now: clock.now });
  return { provider, clock };
}

async function createAndExecute(p: SimulatedMuralProvider, keyValue: string, amountUsdc = '5.67') {
  const created = await p.createPayout(payoutInput({ keyValue, amountUsdc }));
  await p.executePayout(created.id);
  return created.id;
}

describe('default behaviour (mirrors the real sandbox)', () => {
  it('starts with 100 USDC', async () => {
    const { provider } = setup();
    expect((await provider.getAccount()).balanceUsdc).toBe('100');
  });

  it('created → awaiting execution; executed → pending; fiat stays pending forever', async () => {
    const { provider, clock } = setup();
    const created = await provider.createPayout(payoutInput());
    expect(created.status).toBe('awaiting_execution');
    expect(created.payouts[0].status).toBe('created');

    const executed = await provider.executePayout(created.id);
    expect(executed.status).toBe('pending');
    expect(executed.payouts[0].status).toBe('created');

    clock.advance(DELAY);
    let p = await provider.getPayout(created.id);
    expect(p.status).toBe('executed');
    expect(p.payouts[0].status).toBe('pending');

    clock.advance(365 * 24 * 3600 * 1000);
    p = await provider.getPayout(created.id);
    expect(p.payouts[0].status).toBe('pending');
  });

  it('debits the balance on execute (not on create)', async () => {
    const { provider } = setup();
    const created = await provider.createPayout(payoutInput({ amountUsdc: '5.67' }));
    expect((await provider.getAccount()).balanceUsdc).toBe('100');
    await provider.executePayout(created.id);
    expect((await provider.getAccount()).balanceUsdc).toBe('94.33');
  });

  it('stores the app transfer id in the memo', async () => {
    const { provider } = setup();
    const input = payoutInput();
    const created = await provider.createPayout(input);
    expect((await provider.getPayout(created.id)).reference).toBe(input.reference);
  });

  it('computes fees and COP exactly', async () => {
    const { provider } = setup({ SIM_FX_RATE_COP_PER_USD: '4000', SIM_EXCHANGE_FEE_PCT: '1', SIM_TX_FEE_USDC: '0.5' });
    const q = await provider.getQuote({ amountUsdc: '100', rail: 'bre-b' });
    expect(q).toMatchObject({ ok: true, feeTotalUsdc: '1.5', estimatedCop: '394000', exchangeRate: '4000', minAmountUsdc: '1' });
  });

  it('reports a quote expiry from SIM_QUOTE_TTL_SECONDS', async () => {
    const { provider, clock } = setup({ SIM_QUOTE_TTL_SECONDS: '30' });
    const q = await provider.getQuote({ amountUsdc: '10', rail: 'bre-b' });
    expect(q.ok && q.expiresAt).toBe(clock.now() + 30_000);
  });
});

describe('idempotency', () => {
  it('same key and body returns the same payout without duplicating', async () => {
    const { provider } = setup();
    const input = payoutInput();
    const a = await provider.createPayout(input);
    const b = await provider.createPayout(input);
    expect(b.id).toBe(a.id);
    await provider.executePayout(a.id);
    expect((await provider.getAccount()).balanceUsdc).toBe('94.33');
  });

  it('same key with a different body is a conflict', async () => {
    const { provider } = setup();
    const input = payoutInput();
    await provider.createPayout(input);
    await expect(provider.createPayout({ ...input, amountUsdc: '9' })).rejects.toBeInstanceOf(IdempotencyConflictError);
  });
});

describe('magic Bre-B keys', () => {
  it('@sim-invalid → invalid key', async () => {
    const { provider } = setup();
    expect(await provider.validateRecipientKey('@sim-invalid')).toMatchObject({ valid: false });
    expect(await provider.validateRecipientKey('@CBANY')).toMatchObject({ valid: true });
  });

  it('@sim-fail → fiat failed with a reason', async () => {
    const { provider, clock } = setup();
    const id = await createAndExecute(provider, '@sim-fail');
    clock.advance(DELAY);
    const p = await provider.getPayout(id);
    expect(p.payouts[0].status).toBe('failed');
    expect(p.payouts[0].failureReason).toBeTruthy();
  });

  it('@sim-hold → fiat on hold', async () => {
    const { provider, clock } = setup();
    const id = await createAndExecute(provider, '@sim-hold');
    clock.advance(DELAY);
    expect((await provider.getPayout(id)).payouts[0].status).toBe('on_hold');
  });

  it('@sim-complete → pending, then completed (NOT real sandbox behaviour)', async () => {
    const { provider, clock } = setup();
    const id = await createAndExecute(provider, '@sim-complete');
    clock.advance(DELAY);
    expect((await provider.getPayout(id)).payouts[0].status).toBe('pending');
    clock.advance(DELAY);
    expect((await provider.getPayout(id)).payouts[0].status).toBe('completed');
  });

  it('@sim-refund → refund in progress, then refunded and the USDC come back', async () => {
    const { provider, clock } = setup();
    const id = await createAndExecute(provider, '@sim-refund', '10');
    expect((await provider.getAccount()).balanceUsdc).toBe('90');
    clock.advance(DELAY);
    expect((await provider.getPayout(id)).payouts[0].status).toBe('refund_in_progress');
    clock.advance(DELAY);
    expect((await provider.getAccount()).balanceUsdc).toBe('100');
    expect((await provider.getPayout(id)).payouts[0].status).toBe('refunded');
    expect((await provider.getAccount()).balanceUsdc).toBe('100'); // el reembolso se aplica una sola vez
  });
});

describe('SIM_SCENARIO', () => {
  it('quote_error → quote error item', async () => {
    const { provider } = setup({ SIM_SCENARIO: 'quote_error' });
    expect(await provider.getQuote({ amountUsdc: '10', rail: 'bre-b' })).toMatchObject({
      ok: false,
      reason: 'temporarily_unavailable',
    });
  });

  it('quote_expired → STRICT throws QuoteExpiredError with rate details', async () => {
    const { provider } = setup({ SIM_SCENARIO: 'quote_expired' });
    const created = await provider.createPayout(payoutInput({ amountUsdc: '10' }));
    const err = await provider.executePayout(created.id, { rateTolerance: 'strict' }).catch((e) => e);
    expect(err).toBeInstanceOf(QuoteExpiredError);
    const [q] = (err as QuoteExpiredError).expiredQuotes;
    expect(q.payoutId).toBe(created.payouts[0].id);
    expect(Number(q.newRate)).toBeGreaterThan(Number(q.previousRate));
    expect(Number(q.newCop)).toBeGreaterThan(Number(q.previousCop));
    expect((await provider.getAccount()).balanceUsdc).toBe('100'); // no se debitó
  });

  it('quote_expired → FLEXIBLE executes with the new rate', async () => {
    const { provider } = setup({ SIM_SCENARIO: 'quote_expired' });
    const created = await provider.createPayout(payoutInput({ amountUsdc: '10' }));
    const executed = await provider.executePayout(created.id, { rateTolerance: 'flexible' });
    expect(Number(executed.payouts[0].exchangeRate)).toBeGreaterThan(Number(created.payouts[0].exchangeRate));
  });

  it('quote TTL elapsing also makes STRICT fail', async () => {
    const { provider, clock } = setup({ SIM_QUOTE_TTL_SECONDS: '60' });
    const created = await provider.createPayout(payoutInput());
    clock.advance(61_000);
    await expect(provider.executePayout(created.id, { rateTolerance: 'strict' })).rejects.toBeInstanceOf(QuoteExpiredError);
  });

  it('tos_required → AgreementRequiredError with the organization id', async () => {
    const { provider } = setup({ SIM_SCENARIO: 'tos_required' });
    const err = await provider.createPayout(payoutInput()).catch((e) => e);
    expect(err).toBeInstanceOf(AgreementRequiredError);
    expect((err as AgreementRequiredError).organizationId).toBeTruthy();
  });

  it('supporting_details → fails without them, works when resent with them', async () => {
    const { provider } = setup({ SIM_SCENARIO: 'supporting_details' });
    const input = payoutInput();
    await expect(provider.createPayout(input)).rejects.toBeInstanceOf(SupportingDetailsRequiredError);
    const created = await provider.createPayout({
      ...payoutInput(),
      supportingDetails: { purpose: 'family_support', documentDataUri: 'data:application/pdf;base64,JVBERi0xLjQK' },
    });
    expect(created.status).toBe('awaiting_execution');
  });
});

describe('validation and funds', () => {
  it('insufficient funds → error, and a simulated deposit fixes it', async () => {
    const { provider } = setup({ SIM_STARTING_BALANCE_USDC: '5' });
    const created = await provider.createPayout(payoutInput({ amountUsdc: '10' }));
    await expect(provider.executePayout(created.id)).rejects.toBeInstanceOf(InsufficientFundsError);
    await provider.simulateDeposit('5');
    expect((await provider.executePayout(created.id)).status).toBe('pending');
    expect((await provider.getAccount()).balanceUsdc).toBe('0');
  });

  it('below the minimum → AmountBelowMinimumError', async () => {
    const { provider } = setup({ SIM_MIN_AMOUNT_USDC: '2' });
    const err = await provider.createPayout(payoutInput({ amountUsdc: '1.99' })).catch((e) => e);
    expect(err).toBeInstanceOf(AmountBelowMinimumError);
    expect((err as AmountBelowMinimumError).minAmountUsdc).toBe('2');
  });

  it('rejects amounts with more than 2 decimals before calling the provider', async () => {
    const { provider } = setup();
    await expect(provider.createPayout(payoutInput({ amountUsdc: '5.675' }))).rejects.toThrow();
  });
});
