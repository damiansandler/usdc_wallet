import 'server-only';
import { config } from '@/server/config';
import { coinflowRequest, CoinflowHttpError } from './http';
import { normalizePayment, type CoinflowPayment } from './mapping';

/** Fees y total de una compra, en centavos de USD. */
export type CoinflowTotals = {
  subtotalCents: number;
  cardCents: number;
  chargebackProtectionCents: number;
  gasCents: number;
  networkCents: number;
  fxCents: number;
  totalCents: number;
};

export type CheckoutLinkInput = {
  purchaseId: string;
  /** Id del usuario en la app (Privy). Coinflow lo usa como cliente. */
  userId: string;
  email: string | null;
  wallet: string;
  subtotalCents: number;
};

/** Lo que la app necesita de Coinflow. En tests se reemplaza por un falso. */
export interface CoinflowApi {
  getTotals(input: { subtotalCents: number; wallet: string }): Promise<CoinflowTotals>;
  createCheckoutLink(input: CheckoutLinkInput): Promise<string>;
  getPayment(paymentId: string): Promise<CoinflowPayment | null>;
  /** Pagos de las últimas `sinceMs` (para recuperar webhooks perdidos). */
  listRecentPayments(sinceMs: number): Promise<CoinflowPayment[]>;
}

type Cents = { cents?: number } | undefined;
const cents = (v: Cents) => (typeof v?.cents === 'number' ? v.cents : 0);

/**
 * Implementación HTTP. Sin `destinationAuthKey`: la cuenta sandbox lo tiene deshabilitado, así
 * que Coinflow liquida en la dirección de la cuenta (la tesorería) y la app reenvía al usuario.
 */
export class HttpCoinflowApi implements CoinflowApi {
  async getTotals({ subtotalCents, wallet }: { subtotalCents: number; wallet: string }): Promise<CoinflowTotals> {
    const { merchantId } = config.coinflow();
    const res = await coinflowRequest<{ card?: Record<string, Cents> }>({
      name: 'totals',
      method: 'POST',
      path: `/api/checkout/totals/${encodeURIComponent(merchantId)}`,
      headers: { 'x-coinflow-auth-wallet': wallet, 'x-coinflow-auth-blockchain': 'polygon' },
      body: { subtotal: { cents: subtotalCents }, settlementType: 'USDC' },
      retry: true,
    });
    const card = res.card;
    if (!card || !cents(card.total)) throw new CoinflowHttpError(502, 'Totals response without card totals');
    return {
      subtotalCents: cents(card.subtotal) || subtotalCents,
      cardCents: cents(card.creditCardFees),
      chargebackProtectionCents: cents(card.chargebackProtectionFees),
      gasCents: cents(card.gasFees),
      networkCents: cents(card.networkFees),
      fxCents: cents(card.fxFees),
      totalCents: cents(card.total),
    };
  }

  async createCheckoutLink(input: CheckoutLinkInput): Promise<string> {
    const res = await coinflowRequest<{ link?: string }>({
      name: 'checkout-link',
      method: 'POST',
      path: '/api/checkout/link',
      headers: {
        'x-coinflow-auth-user-id': input.userId,
        'x-coinflow-auth-wallet': input.wallet,
        'x-coinflow-auth-blockchain': 'polygon',
      },
      body: {
        subtotal: { cents: input.subtotalCents },
        ...(input.email ? { email: input.email } : {}),
        blockchain: 'polygon',
        settlementType: 'USDC',
        allowedPaymentMethods: ['card'],
        // Coinflow lo exige para pagar con tarjeta aunque el panel muestre la protección contra
        // contracargos como "not enabled". El partnerId de sandbox es "test" (el de producción lo da
        // Coinflow al completar su formulario de protección).
        chargebackProtectionData: [
          {
            productName: 'USDC',
            productType: 'cryptoOnramp',
            quantity: 1,
            ...(config.coinflow().env === 'sandbox' ? { partnerId: 'test' } : {}),
          },
        ],
        webhookInfo: { purchaseId: input.purchaseId },
        idempotencyKey: input.purchaseId,
        expiresIn: { minutes: 30 },
      },
      // Con clave de idempotencia es seguro reintentar.
      retry: true,
    });
    if (!res.link) throw new CoinflowHttpError(502, 'Checkout link response without link');
    return res.link;
  }

  async getPayment(paymentId: string): Promise<CoinflowPayment | null> {
    try {
      const raw = await coinflowRequest<unknown>({
        name: 'get-payment',
        method: 'GET',
        path: `/api/merchant/payments/${encodeURIComponent(paymentId)}`,
        retry: true,
      });
      return normalizePayment(raw);
    } catch (e) {
      if (e instanceof CoinflowHttpError && (e.status === 404 || e.status === 400)) return null;
      throw e;
    }
  }

  async listRecentPayments(sinceMs: number): Promise<CoinflowPayment[]> {
    const now = Date.now();
    const raw = await coinflowRequest<unknown[]>({
      name: 'list-payments',
      method: 'GET',
      path: `/api/merchant/payments?since=${now - sinceMs}&until=${now}&limit=100&page=1`,
      retry: true,
    });
    return (Array.isArray(raw) ? raw : []).map(normalizePayment).filter((p): p is CoinflowPayment => !!p);
  }
}
