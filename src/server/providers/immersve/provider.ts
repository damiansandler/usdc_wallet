import 'server-only';
import { config } from '@/server/config';
import { CardProviderError, type CardProvider, type FullCardData, type ProviderCard } from '@/server/cards/types';
import { immersveRequest, ImmersveHttpError } from './http';
import { expiryLabel, kycFromPrerequisites, simulatorExpiry, unitsToCents } from './mapping';

/**
 * Immersve adapter (docs/providers/immersve.md, verified in the sandbox on 2026-11-14).
 * Authenticates as each holder with their wallet (SIWE): public API keys are disabled.
 */

async function call<T>(req: Parameters<typeof immersveRequest>[0]): Promise<T> {
  try {
    return await immersveRequest<T>(req);
  } catch (e) {
    if (e instanceof ImmersveHttpError) throw new CardProviderError(e.status, e.code, undefined, e.uncertain);
    throw e;
  }
}

// Reference amount to request the prerequisites (Immersve requires a non-zero one).
const PREREQ_SPEND_CENTS = '500';

export const immersveProvider: CardProvider = {
  async loginInit(walletAddress) {
    const { clientAppId, loginOrigin, loginNetwork } = config.immersve();
    const r = await call<{ id: string; signingChallenge: { message: string } }>({
      name: 'login-init',
      method: 'POST',
      path: '/auth/login-init',
      body: { loginMethod: 'siwe', network: loginNetwork, clientApplicationId: clientAppId, scopes: ['cardholder-partner'], address: walletAddress, url: loginOrigin, autoSignup: true },
    });
    return { requestId: r.id, message: r.signingChallenge.message };
  },

  async loginComplete(requestId, signature) {
    const r = await call<{ accessToken: string; refreshToken: string; cardholderAccountId: string }>({
      name: 'login-complete',
      method: 'POST',
      path: '/auth/login-complete',
      body: { loginRequestId: requestId, signature },
    });
    return { accessToken: r.accessToken, refreshToken: r.refreshToken, accountId: r.cardholderAccountId };
  },

  async refresh(refreshToken) {
    const r = await call<{ accessToken: string; refreshToken: string }>({
      name: 'token-refresh',
      method: 'POST',
      path: '/auth/token',
      body: { refreshToken, clientApplicationId: config.immersve().clientAppId },
    });
    return { accessToken: r.accessToken, refreshToken: r.refreshToken };
  },

  async createFundingSource(token, accountId) {
    const r = await call<{ id: string }>({
      name: 'create-funding-source',
      method: 'POST',
      path: '/api/funding-sources',
      token,
      body: { accountId, fundingChannelId: config.immersve().fundingChannelId },
    });
    return r.id;
  },

  async findFundingSource(token, accountId) {
    const r = await call<{ items?: { id: string; fundingChannelId?: string }[] }>({ name: 'funding-sources', method: 'GET', path: `/api/accounts/${accountId}/funding-sources`, token, retry: true });
    return r.items?.find((i) => i.fundingChannelId === config.immersve().fundingChannelId)?.id ?? null;
  },

  async kycInfo(token, fundingSourceId) {
    // No `kycRedirectUrl`: with a local URL Immersve responds 403.
    const r = await call<unknown>({
      name: 'spending-prerequisites',
      method: 'POST',
      path: '/api/spending-prerequisites',
      token,
      retry: true,
      body: { cardProgramId: config.immersve().cardProgramId, fundingSourceId, spendableAmount: PREREQ_SPEND_CENTS, spendableCurrency: 'USD', kycType: 'immersve-conducted' },
    });
    return kycFromPrerequisites(r);
  },

  async setContact(token, accountId, contact) {
    await call({
      name: 'contact-details',
      method: 'PATCH',
      path: `/api/accounts/${accountId}/contact-details`,
      token,
      retry: true,
      body: {
        ...(contact.email ? { email: { emailAddress: contact.email } } : {}),
        ...(contact.phone ? { phone: { phoneNumber: contact.phone } } : {}),
      },
    });
  },

  async setExpectedSpend(token, accountId, usd) {
    await call({ name: 'expected-spend', method: 'POST', path: `/api/accounts/${accountId}/expected-spend-amount`, token, retry: true, body: { expectedSpendAmount: usd.toString() } });
  },

  async createCard(token, fundingSourceId) {
    const r = await call<{ cardId: string }>({ name: 'create-card', method: 'POST', path: '/api/cards', token, body: { cardProgramId: config.immersve().cardProgramId, fundingSourceId } });
    return r.cardId;
  },

  async listCards(token, accountId) {
    const r = await call<{ items?: { id: string; status?: string }[] }>({ name: 'list-cards', method: 'GET', path: `/api/accounts/${accountId}/cards`, token, retry: true });
    return (r.items ?? []).filter((c) => c.status !== 'canceled' && c.status !== 'cancelled').map((c) => c.id);
  },

  async getCard(token, cardId) {
    const r = await call<{ id: string; panLast4: string; expiry: string; cardholderName?: string | null; isBlocked?: boolean; status: string }>({
      name: 'get-card',
      method: 'GET',
      path: `/api/cards/${cardId}`,
      token,
      retry: true,
    });
    return toCard(r);
  },

  async secureDetailsUrl(token, cardId) {
    const r = await call<{ callbackUrl: string }>({ name: 'pan-token', method: 'POST', path: `/api/cards/${cardId}/pan-token`, token });
    return r.callbackUrl;
  },

  async readFullCard(token, cardId) {
    const url = await this.secureDetailsUrl(token, cardId);
    const r = await call<{ pan: string; expiry: string; cvv2: string }>({ name: 'secure-details', method: 'GET', path: url });
    return { pan: String(r.pan), expiryYYYYMM: simulatorExpiry(r.expiry), cvv: String(r.cvv2) };
  },

  async setPin(token, cardId, pin) {
    await call({ name: 'set-pin', method: 'POST', path: `/api/cards/${cardId}/set-pin`, token, body: { newPin: pin } });
  },

  async setFrozen(token, cardId, frozen) {
    // `unfreeze` without a body responds 400: an empty object is sent in both.
    await call({ name: frozen ? 'freeze' : 'unfreeze', method: 'POST', path: `/api/cards/${cardId}/${frozen ? 'freeze' : 'unfreeze'}`, token, retry: true, body: {} });
  },

  async billingAddress(token, accountId) {
    const r = await call<{ fullAddress?: string; unitNumber?: string; streetNumber?: string; streetName?: string; suburb?: string; town?: string; state?: string; postalCode?: string; country?: string }[]>({
      name: 'residential-addresses',
      method: 'GET',
      path: `/api/accounts/${accountId}/residential-addresses`,
      token,
      retry: true,
    });
    const a = Array.isArray(r) ? r[0] : null;
    if (!a) return null;
    if (a.fullAddress) return a.fullAddress;
    const street = [a.unitNumber, a.streetNumber, a.streetName].filter(Boolean).join(' ');
    return [street, a.suburb, a.town, a.state, a.postalCode, a.country].filter(Boolean).join(', ') || null;
  },

  async fundingBalance(token, accountId, fundingSourceId) {
    const r = await call<{ items: { id: string; balance: string }[] }>({ name: 'funding-sources', method: 'GET', path: `/api/accounts/${accountId}/funding-sources`, token, retry: true });
    const fs = r.items?.find((i) => i.id === fundingSourceId);
    if (!fs) throw new CardProviderError(404, 'FUNDING_SOURCE_NOT_FOUND');
    return BigInt(fs.balance);
  },

  async deposit(token, fundingSourceId, units) {
    await call({ name: 'simulator-deposit', method: 'POST', path: '/api/simulator/execute-deposit', token, body: { fundingSourceId, amount: units.toString() } });
  },

  async withdraw(token, fundingSourceId, units) {
    // Two steps: the intent lowers the balance; the (simulated) execution confirms it with its exact `payload`.
    const intent = await call<{ execution?: { payload?: Record<string, unknown> } }>({
      name: 'withdrawal-intent',
      method: 'POST',
      path: `/api/funding-sources/${fundingSourceId}/withdraw`,
      token,
      // The API wants a number: sandbox amounts are far below JS's safe limit.
      body: { amount: safeNumber(units) },
    });
    if (!intent.execution?.payload) throw new CardProviderError(502, 'WITHDRAWAL_WITHOUT_EXECUTION');
    await call({ name: 'simulator-withdrawal', method: 'POST', path: '/api/simulator/execute-withdrawal', token, body: intent.execution.payload });
  },

  async charge(token, kind, units, card) {
    const base = { transactionType: kind, transactionAmount: unitsToCents(units).toString(), cardPan: card.pan, cardExpiry: card.expiryYYYYMM, cardCvv: card.cvv };
    let auth: { requestMsg: string; responseMsg: string; transactionId?: number | string };
    try {
      auth = await call({ name: `simulator-authorize-${kind}`, method: 'POST', path: '/api/simulator/authorize', token, body: base });
    } catch (e) {
      // A card-network rejection arrives as a 403 with a known code. Any other 403
      // (permissions, session) is a service error, not a "Declined".
      if (e instanceof CardProviderError && e.status === 403 && e.code && DECLINE_REASONS[e.code]) return { approved: false, reason: DECLINE_REASONS[e.code] };
      throw e;
    }
    const reference = auth.transactionId != null ? String(auth.transactionId) : null;
    try {
      await call({
        name: `simulator-clear-${kind}`,
        method: 'POST',
        path: '/api/simulator/clear',
        token,
        body: { ...base, authorizationRequestMsg: auth.requestMsg, authorizationResponseMsg: auth.responseMsg, clearingMode: 'final' },
      });
    } catch {
      // The balance already moved at authorization (verified in the sandbox); settlement is an
      // accounting step of the simulator. If it fails, the payment stays approved and is recorded in the log.
    }
    return { approved: true, reference };
  },
};

// Card-network decline codes returned by the simulator (403 + code).
const DECLINE_REASONS: Record<string, string> = {
  INSUFFICIENT_FUNDS: 'Insufficient funds',
  CARD_BLOCKED: 'Card frozen',
  CARD_FROZEN: 'Card frozen',
  PAYMENT_DECLINED: 'Declined by the card network',
};

function safeNumber(units: bigint): number {
  if (units > BigInt(Number.MAX_SAFE_INTEGER)) throw new CardProviderError(400, 'AMOUNT_TOO_LARGE');
  return Number(units);
}

function toCard(r: { id: string; panLast4: string; expiry: string; cardholderName?: string | null; isBlocked?: boolean; status: string }): ProviderCard {
  return { id: r.id, last4: r.panLast4, expiry: expiryLabel(r.expiry), holderName: r.cardholderName ?? null, blocked: !!r.isBlocked, active: r.status === 'active' };
}

export type { FullCardData };
