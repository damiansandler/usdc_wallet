import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { Address, Hash } from 'viem';
import type { CheckoutLinkInput, CoinflowApi, CoinflowTotals } from '@/server/onramp/coinflow/api';
import type { CoinflowPayment } from '@/server/onramp/coinflow/mapping';
import {
  advancePurchase,
  applyWebhook,
  bindPayment,
  DELAY_AFTER_MS,
  listUserPurchases,
  LINK_COUNTS_MS,
  parseAmount,
  PurchaseError,
  quotePurchase,
  startPurchase,
  webhookAuthorized,
  type PurchaseDeps,
  type SessionUser,
  type TransferCheck,
} from '@/server/purchases/flow';
import { getPurchase } from '@/server/purchases/store';
import type { SendResult } from '@/server/treasury';
import { toPublic } from '@/server/purchases/http';
import { fakeClock } from './helpers';

const TREASURY = '0x64Aa32E78CaAa86B6154dB5895C6465c38CFeDD5' as Address;
const usdc = (n: number) => BigInt(Math.round(n * 100)) * 10_000n;

class FakeCoinflow implements CoinflowApi {
  links: CheckoutLinkInput[] = [];
  payments = new Map<string, CoinflowPayment>();
  async getTotals({ subtotalCents }: { subtotalCents: number }): Promise<CoinflowTotals> {
    return { subtotalCents, cardCents: 75, chargebackProtectionCents: 48, gasCents: 4, networkCents: 0, fxCents: 0, totalCents: subtotalCents + 127 };
  }
  async createCheckoutLink(input: CheckoutLinkInput) {
    this.links.push(input);
    return `https://sandbox.coinflow.cash/checkout/${input.purchaseId}`;
  }
  async getPayment(id: string) {
    return this.payments.get(id) ?? null;
  }
  async listRecentPayments() {
    return [...this.payments.values()];
  }
  /** Simula que el usuario pagó en la pantalla de Coinflow. */
  pay(purchaseId: string, cents: number, status = 'SETTLED', signature: string | null = `0x${randomUUID().replace(/-/g, '').repeat(2)}`) {
    const p: CoinflowPayment = { paymentId: `pay_${randomUUID()}`, status, signature, subtotalCents: cents, purchaseId };
    this.payments.set(p.paymentId, p);
    return p;
  }
}

class FakeChain {
  transfers = new Map<string, TransferCheck>();
  statuses = new Map<string, 'confirmed' | 'reverted' | 'pending' | 'not_found'>();
  sends: { to: Address; amount: bigint; hash: Hash }[] = [];
  sendDelayMs = 0;
  /** Si tiene texto, la red contesta con ese error cuando se transmite. */
  rejection: string | null = null;
  treasuryAddress = () => TREASURY;
  usdcTransferTo = async (hash: Hash, to: Address): Promise<TransferCheck> => {
    expect(to).toBe(TREASURY);
    return this.transfers.get(hash) ?? { state: 'not_found' };
  };
  sendUsdc = async (to: Address, amount: bigint, onSigned: (h: Hash) => void | Promise<void>): Promise<SendResult> => {
    // Único en toda la corrida, como en la red real (la base exige un hash por reenvío).
    const hash = `0x${randomUUID().replace(/-/g, '')}${randomUUID().replace(/-/g, '')}` as Hash;
    await onSigned(hash);
    if (this.rejection) return { state: 'rejected', hash, error: this.rejection };
    if (this.sendDelayMs) await new Promise((r) => setTimeout(r, this.sendDelayMs));
    this.sends.push({ to, amount, hash });
    this.statuses.set(hash, 'pending');
    return { state: 'broadcast', hash };
  };
  txStatus = async (hash: Hash) => this.statuses.get(hash) ?? 'not_found';
}

function setup() {
  const coinflow = new FakeCoinflow();
  const chain = new FakeChain();
  const clock = fakeClock(Date.now());
  const deps: PurchaseDeps = { coinflow, chain, now: clock.now };
  const user: SessionUser = { id: `did:privy:${randomUUID()}`, email: 'ana@example.com', walletAddress: `0x${randomUUID().replace(/-/g, '').padEnd(40, '1')}` as Address };
  return { coinflow, chain, clock, deps, user };
}

const settled = (pay: CoinflowPayment, cents: number) => ({
  eventType: 'Settled',
  category: 'Purchase',
  data: { id: pay.paymentId, signature: pay.signature, subtotal: { cents }, webhookInfo: { purchaseId: pay.purchaseId } },
});

describe('Add funds: montos y tope (criterio 2)', () => {
  it('valida el monto', () => {
    expect(() => parseAmount('4.99')).toThrow(PurchaseError);
    expect(() => parseAmount('5.001')).toThrow(/2 decimals/);
    expect(() => parseAmount('abc')).toThrow(PurchaseError);
    expect(parseAmount('5')).toEqual({ amount: usdc(5), cents: 500 });
    expect(parseAmount('10.50')).toEqual({ amount: usdc(10.5), cents: 1050 });
  });

  it('máximo por compra: 100 USDC por defecto (límite del sandbox de Coinflow), configurable', () => {
    const saved = process.env.PURCHASE_MAX_USDC;
    try {
      delete process.env.PURCHASE_MAX_USDC;
      expect(parseAmount('100')).toEqual({ amount: usdc(100), cents: 10000 });
      expect(() => parseAmount('100.01')).toThrow('The maximum per purchase is 100.00 USDC');
      process.env.PURCHASE_MAX_USDC = '150';
      expect(parseAmount('150').cents).toBe(15000);
      expect(() => parseAmount('150.01')).toThrow(PurchaseError);
    } finally {
      if (saved === undefined) delete process.env.PURCHASE_MAX_USDC;
      else process.env.PURCHASE_MAX_USDC = saved;
    }
  });

  it('un monto por encima del máximo no crea la compra ni ocupa cupo', async () => {
    const { deps, user } = setup();
    await expect(startPurchase(user, '200', deps)).rejects.toThrow('The maximum per purchase is 100.00 USDC');
    expect((await quotePurchase(user, '10', deps)).remainingTodayUsdc).toBe('200.00');
  });

  it('cotiza con los fees de Coinflow y respeta el tope de 200 USDC en 24 h', async () => {
    const { deps, user, coinflow } = setup();
    const q = await quotePurchase(user, '10', deps);
    expect(q).toMatchObject({ amountUsdc: '10.00', totalUsd: '11.27', remainingTodayUsdc: '200.00', fees: { total: '1.27', card: '0.75' } });

    // Compras pagadas de 100 y 50 (máximo 100 por compra): queda cupo de 50.
    for (const [amount, cents] of [['100', 10000], ['50', 5000]] as const) {
      const { purchase } = await startPurchase(user, amount, deps);
      const pay = coinflow.pay(purchase.id, cents, 'AUTHORIZED', null);
      await applyWebhook({ eventType: 'Card Payment Authorized', data: { id: pay.paymentId, webhookInfo: { purchaseId: purchase.id } } }, deps);
      expect((await getPurchase(purchase.id))?.status).toBe('processing');
    }

    await expect(quotePurchase(user, '60', deps)).rejects.toThrow('You can add up to 50.00 USDC more today');
    await expect(startPurchase(user, '60', deps)).rejects.toThrow(PurchaseError);
    expect((await quotePurchase(user, '50', deps)).remainingTodayUsdc).toBe('50.00');
  });

  it('un link de pago vigente cuenta para el tope; uno vencido no', async () => {
    const { deps, user, clock } = setup();
    await startPurchase(user, '100', deps);
    await startPurchase(user, '50', deps);
    // Abrir otro link por encima del tope no se permite mientras los anteriores siguen vigentes.
    await expect(startPurchase(user, '100', deps)).rejects.toThrow('You can add up to 50.00 USDC more today');
    clock.advance(LINK_COUNTS_MS + 1000);
    expect((await quotePurchase(user, '100', deps)).remainingTodayUsdc).toBe('200.00');
  });

  it('si Coinflow no crea el link, la compra no ocupa cupo', async () => {
    const { deps, user, coinflow } = setup();
    coinflow.createCheckoutLink = async () => {
      const { CoinflowHttpError } = await import('@/server/onramp/coinflow/http');
      throw new CoinflowHttpError(502, null);
    };
    await expect(startPurchase(user, '100', deps)).rejects.toMatchObject({ httpStatus: 502 });
    expect((await quotePurchase(user, '100', deps)).remainingTodayUsdc).toBe('200.00');
  });
});

describe('Add funds: flujo completo', () => {
  it('pago aprobado → tesorería recibe → reenvío a la wallet de Privy → depositado (criterios 5 y 12)', async () => {
    const { deps, user, coinflow, chain } = setup();
    const { purchase, checkoutUrl } = await startPurchase(user, '10', deps);
    expect(checkoutUrl).toContain(purchase.id);
    expect(coinflow.links[0]).toMatchObject({ purchaseId: purchase.id, wallet: user.walletAddress, email: user.email, subtotalCents: 1000 });

    const pay = coinflow.pay(purchase.id, 1000);
    expect(await applyWebhook(settled(pay, 1000), deps)).toBe('processed');
    // La liquidación todavía no está en la red: queda pagada, sin reenvío.
    expect((await getPurchase(purchase.id))?.status).toBe('paid');
    expect(chain.sends).toHaveLength(0);

    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 3 });
    let p = await advancePurchase(purchase.id, deps);
    expect(p.status).toBe('forwarding');
    expect(chain.sends).toEqual([{ to: user.walletAddress, amount: usdc(10), hash: p.forwardTxHash }]);

    chain.statuses.set(p.forwardTxHash!, 'confirmed');
    p = await advancePurchase(purchase.id, deps);
    expect(p.status).toBe('deposited');
    expect(p.depositedAt).not.toBeNull();
  });

  it('tarjeta rechazada → failed con uno de los 4 mensajes (criterio 6)', async () => {
    const { deps, user } = setup();
    const { purchase } = await startPurchase(user, '25', deps);
    await applyWebhook(
      { eventType: 'Card Payment Declined', data: { id: 'pay_declined_' + purchase.id, webhookInfo: { purchaseId: purchase.id }, declineCode: '51', declineDescription: 'Insufficient funds' } },
      deps,
    );
    const p = await getPurchase(purchase.id);
    expect(p).toMatchObject({ status: 'failed', failureCategory: 'insufficient_funds' });
  });

  it('autorizado y en revisión no son fallas (criterio 7)', async () => {
    const { deps, user, coinflow } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000, 'AUTHORIZED', null);
    await applyWebhook({ eventType: 'Card Payment Authorized', data: { id: pay.paymentId, webhookInfo: { purchaseId: purchase.id } } }, deps);
    expect((await getPurchase(purchase.id))?.status).toBe('processing');
    await applyWebhook({ eventType: 'Payment Pending Review', data: { id: pay.paymentId } }, deps);
    expect((await getPurchase(purchase.id))?.status).toBe('in_review');
  });

  it('reembolso después de depositar → refunded, sin tocar el saldo', async () => {
    const { deps, user, coinflow, chain } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000);
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 2 });
    await applyWebhook(settled(pay, 1000), deps);
    chain.statuses.set((await getPurchase(purchase.id))!.forwardTxHash!, 'confirmed');
    expect((await advancePurchase(purchase.id, deps)).status).toBe('deposited');

    await applyWebhook({ eventType: 'Refund', data: { id: 'refund_1', paymentId: pay.paymentId } }, deps);
    expect((await getPurchase(purchase.id))?.status).toBe('refunded');
    expect(chain.sends).toHaveLength(1);
  });
});

describe('Add funds: webhooks (criterio 13)', () => {
  it('valida la clave en tiempo constante', () => {
    expect(webhookAuthorized('secret-key', 'secret-key')).toBe(true);
    expect(webhookAuthorized('secret-kez', 'secret-key')).toBe(false);
    expect(webhookAuthorized('short', 'secret-key')).toBe(false);
    expect(webhookAuthorized(null, 'secret-key')).toBe(false);
    expect(webhookAuthorized('anything', null)).toBe(false);
  });

  it('un webhook repetido no cambia el resultado ni reenvía dos veces', async () => {
    const { deps, user, coinflow, chain } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000);
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 5 });
    expect(await applyWebhook(settled(pay, 1000), deps)).toBe('processed');
    expect(await applyWebhook(settled(pay, 1000), deps)).toBe('duplicate');
    expect(chain.sends).toHaveLength(1);
  });

  it('un cobro sin monto en el webhook se verifica contra Coinflow antes de vincularlo', async () => {
    const { deps, user, coinflow } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const wrong = coinflow.pay(purchase.id, 999);
    expect(await applyWebhook({ eventType: 'Settled', data: { id: wrong.paymentId, webhookInfo: { purchaseId: purchase.id } } }, deps)).toBe('ignored');
    expect((await getPurchase(purchase.id))?.coinflowPaymentId).toBeNull();
  });

  it('un signature que no es hash (id interno de Coinflow) no se usa: el hash real sale de la API', async () => {
    const { deps, user, coinflow, chain } = setup();
    const { purchase } = await startPurchase(user, '50', deps);
    const pay = coinflow.pay(purchase.id, 5000);
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(50), confirmations: 3 });
    const webhook = settled(pay, 5000);
    webhook.data.signature = '3bcc842f-fecd-4008-abc8-4c393a239e6e';
    expect(await applyWebhook(webhook, deps)).toBe('processed');
    const p = await getPurchase(purchase.id);
    expect(p?.settleTxHash).toBe(pay.signature);
    expect(chain.sends).toHaveLength(1);
  });

  it('una compra con un signature inválido ya guardado se repara al consultarla', async () => {
    const { updatePurchase } = await import('@/server/purchases/store');
    const { deps, user, coinflow, chain } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000);
    await bindPayment(user, purchase.id, pay.paymentId, deps);
    // Estado que dejó la versión anterior: id interno guardado como hash.
    await updatePurchase(purchase.id, { settleTxHash: 'not-a-hash-uuid' }, Date.now());
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 3 });
    const fixed = await advancePurchase(purchase.id, deps);
    expect(fixed.settleTxHash).toBe(pay.signature);
    expect(chain.sends).toHaveLength(1);
  });

  it('ignora pagos desconocidos y cuerpos inválidos', async () => {
    const { deps } = setup();
    expect(await applyWebhook({ eventType: 'Settled', data: { id: `pay_${randomUUID()}` } }, deps)).toBe('ignored');
    expect(await applyWebhook({ hello: 'world' }, deps)).toBe('invalid');
  });
});

describe('Add funds: el reenvío (criterios 14 y 15)', () => {
  it('no reenvía si la tesorería recibió otro monto', async () => {
    const { deps, user, coinflow, chain } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000);
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(9.5), confirmations: 5 });
    await applyWebhook(settled(pay, 1000), deps);
    const p = await advancePurchase(purchase.id, deps);
    expect(p.status).toBe('delayed');
    expect(p.notice).toMatch(/^Mismatch/);
    expect(chain.sends).toHaveLength(0);
    // The screen must not promise that it goes on by itself, nor show the internal difference.
    expect(toPublic(p)).toMatchObject({ held: true, notice: expect.not.stringMatching(/Mismatch|9\.5/) });
  });

  it('no reenvía dos compras con la misma liquidación on-chain', async () => {
    const { deps, user, coinflow, chain } = setup();
    const a = (await startPurchase(user, '10', deps)).purchase;
    const b = (await startPurchase(user, '10', deps)).purchase;
    const payA = coinflow.pay(a.id, 1000);
    const payB = coinflow.pay(b.id, 1000, 'SETTLED', payA.signature);
    chain.transfers.set(payA.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 3 });
    await applyWebhook(settled(payA, 1000), deps);
    await applyWebhook(settled(payB, 1000), deps);
    expect(chain.sends).toHaveLength(1);
    expect((await getPurchase(b.id))?.notice).toMatch(/already used/);
  });

  it('no reenvía con menos de 2 confirmaciones', async () => {
    const { deps, user, coinflow, chain } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000);
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 1 });
    await applyWebhook(settled(pay, 1000), deps);
    expect((await advancePurchase(purchase.id, deps)).status).toBe('paid');
    expect(chain.sends).toHaveLength(0);
  });

  it('no reenvía si el pago informado por el navegador es de otra compra', async () => {
    const { deps, user, coinflow } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const other = coinflow.pay(randomUUID(), 1000);
    await expect(bindPayment(user, purchase.id, other.paymentId, deps)).rejects.toMatchObject({ httpStatus: 409 });
    const wrongAmount = coinflow.pay(purchase.id, 999);
    await expect(bindPayment(user, purchase.id, wrongAmount.paymentId, deps)).rejects.toMatchObject({ httpStatus: 409 });
  });

  it('consultas simultáneas reenvían una sola vez', async () => {
    const { deps, user, coinflow, chain } = setup();
    chain.sendDelayMs = 30;
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000);
    await bindPayment(user, purchase.id, pay.paymentId, deps);
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 4 });
    await Promise.all(Array.from({ length: 6 }, () => advancePurchase(purchase.id, deps)));
    expect(chain.sends).toHaveLength(1);
  });
});

describe('Add funds: intento de reenvío reemplazado', () => {
  it('un intento viejo que ya fue liberado no puede guardar su hash ni transmitir', async () => {
    const { saveForwardHash } = await import('@/server/purchases/store');
    const { deps, user, coinflow, chain, clock } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000);
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 3 });
    // Intento 1 reservado; otro proceso lo libera y reserva el intento 2.
    const realSend = chain.sendUsdc;
    chain.sendUsdc = async () => {
      throw new Error('crashed before signing');
    };
    await advancePurchase(purchase.id, deps);
    chain.sendUsdc = realSend;
    clock.advance(4 * 60 * 1000);
    await advancePurchase(purchase.id, deps); // libera el intento 1
    await advancePurchase(purchase.id, deps); // intento 2: transmite
    expect(chain.sends).toHaveLength(1);
    // El intento 1 "revive" e intenta guardar su hash: no puede.
    expect(await saveForwardHash(purchase.id, 1, `0x${'12'.repeat(32)}`, Date.now())).toBe(false);
  });
});

describe('Add funds: demoras y webhooks perdidos (criterios 16 y 17)', () => {
  it('una compra pagada que nadie avisó se encuentra aunque pase más de una hora', async () => {
    const { deps, user, coinflow, chain, clock } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    clock.advance(70 * 60 * 1000);
    const pay = coinflow.pay(purchase.id, 1000);
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 3 });
    const p = await advancePurchase(purchase.id, deps);
    expect(p.coinflowPaymentId).toBe(pay.paymentId);
    expect(chain.sends).toHaveLength(1);
  });

  it('pasado el link, la búsqueda en Coinflow se espacia', async () => {
    const { deps, user, coinflow, clock } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    clock.advance(LINK_COUNTS_MS + 1000);
    let calls = 0;
    const list = coinflow.listRecentPayments.bind(coinflow);
    coinflow.listRecentPayments = async () => {
      calls++;
      return list();
    };
    await advancePurchase(purchase.id, deps);
    await advancePurchase(purchase.id, deps);
    expect(calls).toBe(1);
    clock.advance(5 * 60 * 1000);
    await advancePurchase(purchase.id, deps);
    expect(calls).toBe(2);
  });

  it('a los 10 minutos sin depósito se muestra delayed, y sigue si llega después', async () => {
    const { deps, user, coinflow, chain, clock } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000);
    await applyWebhook(settled(pay, 1000), deps);
    clock.advance(DELAY_AFTER_MS + 1000);
    expect((await advancePurchase(purchase.id, deps)).status).toBe('delayed');

    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 3 });
    const p = await advancePurchase(purchase.id, deps);
    expect(chain.sends).toHaveLength(1);
    chain.statuses.set(p.forwardTxHash!, 'confirmed');
    expect((await advancePurchase(purchase.id, deps)).status).toBe('deposited');
  });

  it('una compra pagada se entrega aunque el usuario vuelva días después', async () => {
    const { deps, user, coinflow, chain, clock } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000);
    await applyWebhook(settled(pay, 1000), deps); // paid, but the USDC isn't in the treasury yet
    clock.advance(3 * 24 * 60 * 60 * 1000);
    // Checkouts opened later and never paid don't push it out of the ones to check.
    for (let n = 0; n < 11; n++) await startPurchase(user, '5', deps);
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 3 });
    await listUserPurchases(user, deps);
    expect(chain.sends).toHaveLength(1);
    expect((await getPurchase(purchase.id))?.forwardStatus).toBe('pending');
  });

  it('sin webhook ni aviso del navegador, la compra llega al final consultando a Coinflow', async () => {
    const { deps, user, coinflow, chain } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000);
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 3 });

    let p = await advancePurchase(purchase.id, deps);
    expect(p.coinflowPaymentId).toBe(pay.paymentId);
    expect(p.status).toBe('forwarding');
    chain.statuses.set(p.forwardTxHash!, 'confirmed');
    p = await advancePurchase(purchase.id, deps);
    expect(p.status).toBe('deposited');
  });

  it('un reenvío que la red no muestra NO se reenvía: queda para revisión', async () => {
    const { deps, user, coinflow, chain, clock } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000);
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 3 });
    const first = await advancePurchase(purchase.id, deps);
    chain.statuses.set(first.forwardTxHash!, 'not_found');
    clock.advance(11 * 60 * 1000);
    const p = await advancePurchase(purchase.id, deps);
    expect(p).toMatchObject({ status: 'delayed', forwardStatus: 'pending' });
    expect(p.notice).toMatch(/^Review/);
    await advancePurchase(purchase.id, deps);
    expect(chain.sends).toHaveLength(1);
    // Si aparece después, se confirma.
    chain.statuses.set(first.forwardTxHash!, 'confirmed');
    expect((await advancePurchase(purchase.id, deps)).status).toBe('deposited');
  });

  it('un rechazo sin certeza NO se reenvía: la transacción pudo haber salido (pago doble)', async () => {
    const { deps, user, coinflow, chain } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000);
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 3 });
    chain.rejection = 'nonce too low: next nonce 6, tx nonce 5';
    const first = await advancePurchase(purchase.id, deps);
    expect(first).toMatchObject({ status: 'forwarding', forwardStatus: 'pending', forwardAttempts: 1 });

    chain.rejection = null; // un segundo envío saldría sin problemas
    await advancePurchase(purchase.id, deps);
    expect(chain.sends).toHaveLength(0);
    // Había salido: se confirma con el mismo hash.
    chain.statuses.set(first.forwardTxHash!, 'confirmed');
    expect(await advancePurchase(purchase.id, deps)).toMatchObject({ status: 'deposited', forwardTxHash: first.forwardTxHash });
  });

  it('un rechazo con certeza (la tesorería sin POL) no movió nada y se reintenta', async () => {
    const { deps, user, coinflow, chain } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000);
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 3 });
    chain.rejection = 'insufficient funds for gas * price + value: balance 0';
    expect(await advancePurchase(purchase.id, deps)).toMatchObject({ status: 'forwarding', forwardStatus: 'failed' });

    chain.rejection = null;
    expect(await advancePurchase(purchase.id, deps)).toMatchObject({ forwardStatus: 'pending', forwardAttempts: 2 });
    expect(chain.sends).toHaveLength(1);
  });

  it('un reenvío revertido (certeza de que no se movió nada) se reintenta', async () => {
    const { deps, user, coinflow, chain } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000);
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 3 });
    const first = await advancePurchase(purchase.id, deps);
    chain.statuses.set(first.forwardTxHash!, 'reverted');
    expect((await advancePurchase(purchase.id, deps)).forwardStatus).toBe('failed');
    const retried = await advancePurchase(purchase.id, deps);
    expect(chain.sends).toHaveLength(2);
    expect(retried.forwardAttempts).toBe(2);
  });

  it('un reenvío reservado que nunca guardó hash (nada se transmitió) se reintenta', async () => {
    const { deps, user, coinflow, chain, clock } = setup();
    const { purchase } = await startPurchase(user, '10', deps);
    const pay = coinflow.pay(purchase.id, 1000);
    chain.transfers.set(pay.signature!, { state: 'confirmed', amount: usdc(10), confirmations: 3 });
    // El primer intento falla al guardar el hash: sendTreasuryTx no transmite si onSigned falla.
    const realSend = chain.sendUsdc;
    chain.sendUsdc = async () => {
      throw new Error('db write failed');
    };
    const stuck = await advancePurchase(purchase.id, deps);
    expect(stuck).toMatchObject({ forwardStatus: 'pending', forwardTxHash: null });
    chain.sendUsdc = realSend;
    // Recién reservado: todavía podría estar en curso, no se libera.
    expect((await advancePurchase(purchase.id, deps)).forwardStatus).toBe('pending');
    expect(chain.sends).toHaveLength(0);
    clock.advance(4 * 60 * 1000);
    await advancePurchase(purchase.id, deps); // pasado el margen, detecta el intento sin hash y lo libera
    const p = await advancePurchase(purchase.id, deps);
    expect(chain.sends).toHaveLength(1);
    expect(p.forwardTxHash).toBe(chain.sends[0].hash);
  });
});
