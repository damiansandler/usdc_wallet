import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ProviderRequestError, ProviderUnavailableError } from '@/server/offramp/errors';
import { MuralApiError } from '@/server/providers/mural/api';
import { DEFAULT_RECIPIENT_ADDRESS, errorFromMural, payoutInputToMural } from '@/server/providers/mural/mapping';
import { payoutInput } from './helpers';

describe('payout request body sent to Mural', () => {
  it('uses amountV2 in cents and never the legacy amount field', () => {
    const body = payoutInputToMural(payoutInput({ amountUsdc: '5.67' }), 'POLYGON');
    expect(body.amountV2).toEqual({
      type: 'sourceAmount',
      value: '567',
      sourceCurrency: { type: 'stablecoin', token: { symbol: 'USDC', blockchain: 'POLYGON' } },
    });
    expect(body).not.toHaveProperty('amount');
  });

  it('sends a generic physicalAddress when the recipient has none (Bre-B)', () => {
    const input = payoutInput();
    const { address: _omit, ...withoutAddress } = input.recipient;
    void _omit;
    const body = payoutInputToMural({ ...input, recipient: withoutAddress }, 'POLYGON');
    expect(body.recipientInfo.physicalAddress).toEqual(DEFAULT_RECIPIENT_ADDRESS);
    expect(body.recipientInfo.physicalAddress.country).toBe('CO');
  });

  it('uses the recipient address when provided', () => {
    const body = payoutInputToMural(payoutInput(), 'POLYGON');
    expect(body.recipientInfo.physicalAddress).toMatchObject({ address1: 'Calle 100 # 10-20', city: 'Bogotá' });
  });

  it('maps Bre-B and ACH destinations', () => {
    const breb = payoutInputToMural(payoutInput({ keyValue: '@CB123' }), 'POLYGON');
    expect(breb.payoutDetails.fiatAndRailDetails).toEqual({ type: 'cop-bre-b', symbol: 'COP', keyValue: '@CB123' });

    const ach = payoutInputToMural(
      payoutInput({
        destination: {
          rail: 'ach',
          bankName: 'Bancolombia',
          phoneNumber: '+573001234567',
          accountType: 'savings',
          accountNumber: '123456789',
          documentNumber: '1020304050',
          documentType: 'national_id',
        },
      }),
      'POLYGON',
    );
    expect(ach.payoutDetails).toMatchObject({
      bankName: 'Bancolombia',
      fiatAndRailDetails: { type: 'cop', accountType: 'SAVINGS', documentType: 'NATIONAL_ID', bankAccountNumber: '123456789' },
    });
  });
});

describe('Mural names stay inside the adapter', () => {
  const MURAL_ONLY = ['amountV2', 'fiatAndRailCode', 'fiatPayoutStatus', 'statusV2', 'AWAITING_EXECUTION', 'exchangeRateToleranceMode', 'tokenAmount', 'refundInProgress', 'sourceAccountId'];
  const root = path.resolve(import.meta.dirname, '../src');
  const adapterDir = path.join(root, 'server/providers/mural');

  function files(dir: string): string[] {
    return readdirSync(dir).flatMap((f) => {
      const p = path.join(dir, f);
      return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(f) ? [p] : [];
    });
  }

  it('no Mural field or status names outside src/server/providers/mural/', () => {
    const offenders = files(root)
      .filter((f) => !f.startsWith(adapterDir))
      .flatMap((f) => {
        const src = readFileSync(f, 'utf8');
        return MURAL_ONLY.filter((name) => src.includes(name)).map((name) => `${path.relative(root, f)}: ${name}`);
      });
    expect(offenders).toEqual([]);
  });
});

describe('errors that leave the result unknown', () => {
  const error = (status: number) => errorFromMural(new MuralApiError(status, { name: 'Whatever', message: 'x' } as never));
  it.each([500, 503, 408, 429])('%i: the operation may have happened', (status) => {
    expect(error(status)).toBeInstanceOf(ProviderUnavailableError);
  });
  it('400 is a refusal', () => {
    expect(error(400)).toBeInstanceOf(ProviderRequestError);
  });
});
