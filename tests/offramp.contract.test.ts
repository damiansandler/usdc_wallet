/**
 * Contract tests: describen el comportamiento que la app espera de CUALQUIER OffRampProvider.
 * Corren contra el simulador por defecto; con OFFRAMP_PROVIDER=mural corren contra Mural real.
 *
 *   npm test                                   → simulador
 *   OFFRAMP_PROVIDER=mural OFFRAMP_TEST_BREB_KEY=@... npm test -- contract   → sandbox real
 *
 * No usan llaves mágicas ni nada específico del simulador.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { createOffRampProvider } from '@/server/offramp/factory';
import { MemorySimStore } from '@/server/offramp/mural/simulated/store';
import { OffRampError, PayoutNotFoundError } from '@/server/offramp/errors';
import type { OffRampProvider } from '@/server/offramp/types';
import { usdcToOnchainUnits } from '@/server/offramp/amounts';
import { payoutInput, waitFor } from './helpers';

const DECIMAL = /^\d+(\.\d+)?$/;
const providerName = process.env.OFFRAMP_PROVIDER || 'simulated';
const validKey = process.env.OFFRAMP_TEST_BREB_KEY || '@CBSIMTEST01';

let provider: OffRampProvider;

beforeAll(async () => {
  provider = await createOffRampProvider({
    env: { SIM_PENDING_DELAY_MS: '50', ...process.env },
    simStore: new MemorySimStore(),
  });
});

describe(`OffRampProvider contract (${providerName})`, () => {
  it('validates an existing Bre-B key and returns the holder', async () => {
    const r = await provider.validateRecipientKey(validKey);
    expect(r.valid).toBe(true);
    if (r.valid) expect(r.holderName.length).toBeGreaterThan(0);
  });

  it('lists banks for the ACH rail', async () => {
    const banks = await provider.listBanks();
    expect(Array.isArray(banks)).toBe(true);
    banks.forEach((b) => expect(typeof b.name).toBe('string'));
  });

  it('returns a quote with decimal strings for both rails', async () => {
    for (const rail of ['bre-b', 'ach'] as const) {
      const q = await provider.getQuote({ amountUsdc: '10', rail });
      expect(q.rail).toBe(rail);
      if (!q.ok) continue; // un error de cotización es un resultado válido que la UI debe manejar
      for (const v of [q.exchangeRate, q.exchangeFeePercent, q.transactionFeeUsdc, q.feeTotalUsdc, q.estimatedCop]) {
        expect(v).toMatch(DECIMAL);
      }
      expect(Number(q.estimatedCop)).toBeGreaterThan(0);
    }
  });

  it('exposes the account deposit address and USDC balance', async () => {
    const a = await provider.getAccount();
    expect(a.walletAddress).toMatch(/^0x[0-9a-fA-F]{40}$/);
    expect(a.balanceUsdc).toMatch(DECIMAL);
  });

  it('happy path: create → idempotent replay → execute → fiat pending', async () => {
    const before = await provider.getAccount();
    const input = payoutInput({ keyValue: validKey, amountUsdc: '5.67' });

    const created = await provider.createPayout(input);
    expect(created.status).toBe('awaiting_execution');
    expect(created.reference).toBe(input.reference);
    expect(created.payouts).toHaveLength(1);
    expect(created.payouts[0]).toMatchObject({ amountUsdc: '5.67', rail: 'bre-b', status: 'created' });

    const replay = await provider.createPayout(input);
    expect(replay.id).toBe(created.id);

    const executed = await provider.executePayout(created.id);
    expect(['pending', 'executed']).toContain(executed.status);

    const after = await provider.getAccount();
    expect(usdcToOnchainUnits(before.balanceUsdc) - usdcToOnchainUnits(after.balanceUsdc)).toBe(usdcToOnchainUnits('5.67'));

    const settled = await waitFor(
      () => provider.getPayout(created.id),
      (p) => p.payouts[0].status !== 'created',
    );
    expect(settled.payouts[0].status).toBe('pending');
    expect(settled.payouts[0].copAmount).toMatch(DECIMAL);
  });

  it('rejects executing the same payout twice', async () => {
    const created = await provider.createPayout(payoutInput({ keyValue: validKey, amountUsdc: '2' }));
    await provider.executePayout(created.id);
    await expect(provider.executePayout(created.id)).rejects.toBeInstanceOf(OffRampError);
  });

  it('throws PayoutNotFoundError for unknown ids', async () => {
    await expect(provider.getPayout('00000000-0000-4000-8000-000000000000')).rejects.toBeInstanceOf(PayoutNotFoundError);
  });
});
