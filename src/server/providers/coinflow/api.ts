import 'server-only';
import { config } from '@/server/config';
import { coinflowRequest, CoinflowHttpError } from './http';
import { normalizePayment, type CoinflowPayment } from './mapping';

/** Fees and total of a purchase, in USD cents. */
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
  /** User id in the app (Privy). Coinflow uses it as the customer. */
  userId: string;
  email: string | null;
  wallet: string;
  subtotalCents: number;
};

/** What the app needs from Coinflow. Replaced by a fake in tests. */
export interface CoinflowApi {
  getTotals(input: { subtotalCents: number; wallet: string }): Promise<CoinflowTotals>;
  createCheckoutLink(input: CheckoutLinkInput): Promise<string>;
  getPayment(paymentId: string): Promise<CoinflowPayment | null>;
  /** Payments from the last `sinceMs` (to recover lost webhooks). */
  listRecentPayments(sinceMs: number): Promise<CoinflowPayment[]>;
}

type Cents = { cents?: number } | undefined;
const cents = (v: Cents) => (typeof v?.cents === 'number' ? v.cents : 0);

/**
 * HTTP implementation. No `destinationAuthKey`: the sandbox account has it disabled, so
 * Coinflow settles to the account's address (the treasury) and the app forwards to the user.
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
        // Coinflow requires it for card payments even though the dashboard shows chargeback
        // protection as "not enabled". The sandbox partnerId is "test" (the production one is given by
        // Coinflow after completing its protection form).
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
      // With an idempotency key it is safe to retry.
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
    // An unexpected answer is not "no payments": taking it as such would allow charging the card again.
    if (!Array.isArray(raw)) throw new CoinflowHttpError(502, 'Payment list response without a list');
    return raw.map(normalizePayment).filter((p): p is CoinflowPayment => !!p);
  }
}
