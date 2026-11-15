/**
 * Adaptador de Transak (spec 003, notas técnicas): estados, órdenes, cotización y parámetros del widget.
 * Los nombres de Transak no salen de src/server/offramp/transak/.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { orderFromTransak, quoteFromTransak, statusFromTransak, summarizeForLog, widgetParams } from '@/server/offramp/transak/mapping';

const ORDER = {
  id: 'a1b2c3',
  status: 'AWAITING_PAYMENT_FROM_USER',
  isBuyOrSell: 'SELL',
  partnerOrderId: '0f8b2a7c-1111-4222-8333-444455556666',
  cryptoAmount: 20,
  cryptoCurrency: 'USDC',
  network: 'polygon',
  fiatCurrency: 'MXN',
  walletAddress: '0x1111111111111111111111111111111111111111',
  fiatAmount: 287.15,
  totalFeeInFiat: 83.65,
  conversionPrice: 0.0539476,
};

describe('Transak statuses → app', () => {
  it('maps every off-ramp status', () => {
    expect(statusFromTransak('AWAITING_PAYMENT_FROM_USER')).toBe('awaiting_payment');
    expect(statusFromTransak('PAYMENT_DONE_MARKED_BY_USER')).toBe('payment_sent');
    expect(statusFromTransak('PENDING_DELIVERY_FROM_TRANSAK')).toBe('processing');
    expect(statusFromTransak('PROCESSING')).toBe('processing');
    expect(statusFromTransak('ON_HOLD_PENDING_DELIVERY_FROM_TRANSAK')).toBe('on_hold');
    expect(statusFromTransak('COMPLETED')).toBe('completed');
    expect(statusFromTransak('CANCELLED')).toBe('cancelled');
    expect(statusFromTransak('EXPIRED')).toBe('expired');
    expect(statusFromTransak('FAILED')).toBe('failed');
    expect(statusFromTransak('REFUNDED')).toBe('refunded');
    expect(statusFromTransak('SOMETHING_NEW')).toBe('unknown');
  });
});

describe('order', () => {
  it('reads a sell order with exact amounts (no floats)', () => {
    const o = orderFromTransak(ORDER);
    expect(o).toMatchObject({
      id: 'a1b2c3',
      status: 'awaiting_payment',
      isSell: true,
      reference: ORDER.partnerOrderId,
      cryptoUnits: 20_000_000n,
      crypto: 'USDC',
      network: 'polygon',
      fiat: 'MXN',
      depositAddress: '0x1111111111111111111111111111111111111111',
      receiveCents: 28715n,
      feeCents: 8365n,
      cardLast4: null,
    });
  });

  it('keeps decimals that floats would break', () => {
    expect(orderFromTransak({ ...ORDER, cryptoAmount: 0.1 + 0.2 }).cryptoUnits).toBe(300_000n);
    expect(orderFromTransak({ ...ORDER, cryptoAmount: 19.99 }).cryptoUnits).toBe(19_990_000n);
  });

  it('missing or invalid fields become null, never a guess', () => {
    const o = orderFromTransak({ id: 'x', status: 'COMPLETED', isBuyOrSell: 'BUY', walletAddress: 'not-an-address' });
    expect(o).toMatchObject({ isSell: false, cryptoUnits: null, depositAddress: null, receiveCents: null, reference: null });
  });

  it('takes the deposit address from cryptoPaymentData.paymentAddress (real staging sell order shape)', () => {
    const { walletAddress: _omit, ...rest } = ORDER;
    void _omit;
    const o = orderFromTransak({ ...rest, cryptoPaymentData: { paymentAddress: '0x3b1e000000000000000000000000000000001679' } });
    expect(o.depositAddress?.toLowerCase()).toBe('0x3b1e000000000000000000000000000000001679');
  });

  it('reads the card last 4 from cardDetails and nothing else of the card', () => {
    const o = orderFromTransak({ ...ORDER, cardDetails: { last4: '5119', expiry_month: '10', expiry_year: '33', issuer: 'X', scheme: 'visa' } });
    expect(o.cardLast4).toBe('5119');
    expect(Object.values(o).map(String)).not.toContain('visa');
    expect(orderFromTransak({ ...ORDER, cardDetails: { last4: 'abcd' } }).cardLast4).toBe(null);
  });

  it('reads the card last 4 digits only if Transak sends them', () => {
    expect(orderFromTransak({ ...ORDER, cardPaymentData: { cardLast4: '1519' } }).cardLast4).toBe('1519');
    expect(orderFromTransak({ ...ORDER, cardPaymentData: { cardNumber: '4024764449971519' } }).cardLast4).toBe(null);
  });
});

describe('quote', () => {
  it('turns the SELL quote into cents and a 2-decimal rate', () => {
    // 50 USDC: recibe 769.46 MXN, comisión 157.37 → bruto 926.83 → 18.54 MXN por USDC
    const q = quoteFromTransak({ cryptoAmount: 50, fiatAmount: 769.46, totalFee: 157.37 }, 50_000_000n);
    expect(q).toEqual({ amountUnits: 50_000_000n, rateMxn: '18.54', feeCents: 15737n, receiveCents: 76946n });
  });
});

describe('widget parameters', () => {
  const base = {
    apiKey: 'pk',
    referrerDomain: 'localhost',
    withdrawalId: ORDER.partnerOrderId,
    userId: 'did:privy:abc',
    email: 'juan.perez@example.com',
    amountUnits: 20_000_000n,
  };

  it('sells exactly the reserved amount, locked, to a card in MXN on Polygon', () => {
    const p = widgetParams({ ...base, details: null });
    expect(p).toMatchObject({
      apiKey: 'pk',
      referrerDomain: 'localhost',
      productsAvailed: 'SELL',
      fiatCurrency: 'MXN',
      cryptoCurrencyCode: 'USDC',
      network: 'polygon',
      cryptoAmount: 20,
      paymentMethod: 'credit_debit_card',
      walletRedirection: true,
      partnerOrderId: ORDER.partnerOrderId,
      partnerCustomerId: 'did:privy:abc',
      email: 'juan.perez@example.com',
      hideMenu: true,
    });
    expect(p).not.toHaveProperty('userData');
  });

  it('passes the details as userData (Mexico, +52)', () => {
    const p = widgetParams({
      ...base,
      details: {
        firstName: 'Juan',
        lastName: 'Pérez López',
        mobile: '3312345678',
        dob: '1990-05-17',
        addressLine1: 'Av. Chapultepec 123, Int. 4',
        addressLine2: 'Americana',
        city: 'Guadalajara',
        state: 'Jalisco',
        postCode: '44160',
      },
    });
    expect(p.userData).toEqual({
      firstName: 'Juan',
      lastName: 'Pérez López',
      email: 'juan.perez@example.com',
      mobileNumber: '+523312345678',
      dob: '1990-05-17',
      address: { addressLine1: 'Av. Chapultepec 123, Int. 4', addressLine2: 'Americana', city: 'Guadalajara', state: 'Jalisco', postCode: '44160', countryCode: 'MX' },
    });
  });
});

describe('logging', () => {
  it('records only the response keys, never values (no personal or card data)', () => {
    const s = summarizeForLog({ data: { userData: { firstName: 'Juan' }, widgetUrl: 'https://…' } });
    expect(JSON.stringify(s)).not.toContain('Juan');
    expect(JSON.stringify(s)).not.toContain('https://');
    expect(s).toEqual(['data']);
  });
});

describe('Transak names stay in the adapter', () => {
  const TRANSAK_ONLY = ['AWAITING_PAYMENT_FROM_USER', 'PENDING_DELIVERY_FROM_TRANSAK', 'isBuyOrSell', 'walletRedirection', 'productsAvailed', 'partnerOrderId', 'cryptoCurrencyCode', 'totalFeeInFiat'];
  const root = path.resolve(import.meta.dirname, '../src');
  const adapterDir = path.join(root, 'server/offramp/transak');
  function files(dir: string): string[] {
    return readdirSync(dir).flatMap((f) => {
      const p = path.join(dir, f);
      return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(f) ? [p] : [];
    });
  }

  it('no Transak field or status names outside src/server/offramp/transak/', () => {
    const offenders = files(root)
      .filter((f) => !f.startsWith(adapterDir))
      .flatMap((f) => TRANSAK_ONLY.filter((n) => readFileSync(f, 'utf8').includes(n)).map((n) => `${path.relative(root, f)}: ${n}`));
    expect(offenders).toEqual([]);
  });
});
