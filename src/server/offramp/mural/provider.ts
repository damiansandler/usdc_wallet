import type {
  Bank,
  CopRail,
  CreatePayoutInput,
  ExecuteOptions,
  OffRampProvider,
  PayoutRequest,
  ProviderAccount,
  Quote,
  RecipientKeyValidation,
} from '../types';
import type { MuralApi } from './api';
import {
  accountFromMural,
  errorFromMural,
  payoutInputToMural,
  payoutRequestFromMural,
  quoteFromMural,
  railToMural,
  toMuralTokenAmount,
} from './mapping';
import type { MuralBlockchain } from './wire';

export type MuralProviderOptions = {
  /** Account de Mural desde la que salen los payouts. */
  accountId: string;
  /** UNVERIFIED: valor para Amoy en el sandbox. El enum de Mural solo tiene POLYGON (no AMOY). */
  blockchain: MuralBlockchain;
  /**
   * Vencimiento a informar en las cotizaciones. Mural no documenta uno: con el proveedor real
   * queda sin definir (expiresAt = null). El simulador lo usa con SIM_QUOTE_TTL_SECONDS.
   */
  quoteTtlSeconds?: number;
  now?: () => number;
};

/**
 * Implementa OffRampProvider sobre la API de Mural. Toda la traducción de nombres,
 * estados y escalas de monto ocurre acá; funciona igual con el simulador o con HTTP real.
 */
export class MuralOffRampProvider implements OffRampProvider {
  constructor(
    protected readonly api: MuralApi,
    protected readonly opts: MuralProviderOptions,
  ) {}

  private now() {
    return this.opts.now?.() ?? Date.now();
  }

  private async call<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      throw errorFromMural(e);
    }
  }

  async validateRecipientKey(keyValue: string): Promise<RecipientKeyValidation> {
    const r = await this.call(() => this.api.validateBreBKey(keyValue));
    return r.type === 'success'
      ? { valid: true, holderName: r.holderName, holderIdNumber: r.holderIdNumber }
      : { valid: false, reason: 'Bre-B key not found' };
  }

  async listBanks(): Promise<Bank[]> {
    const r = await this.call(() => this.api.getBankDetails('cop'));
    return (r.bankDetails.cop?.bankNames ?? []).map((name) => ({ name }));
  }

  async getQuote(input: { amountUsdc: string; rail: CopRail }): Promise<Quote> {
    const [result] = await this.call(() =>
      this.api.getTokenToFiatFees({
        tokenFeeRequests: [{ amount: toMuralTokenAmount(input.amountUsdc), fiatAndRailCode: railToMural(input.rail) }],
      }),
    );
    const expiresAt = this.opts.quoteTtlSeconds ? this.now() + this.opts.quoteTtlSeconds * 1000 : null;
    return quoteFromMural(result, input.amountUsdc, expiresAt);
  }

  async getAccount(): Promise<ProviderAccount> {
    const a = await this.call(() => this.api.getAccount(this.opts.accountId));
    return accountFromMural(a, this.opts.blockchain);
  }

  async createPayout(input: CreatePayoutInput): Promise<PayoutRequest> {
    const body = {
      sourceAccountId: this.opts.accountId,
      memo: input.reference,
      payouts: [payoutInputToMural(input, this.opts.blockchain)],
    };
    const r = await this.call(() => this.api.createPayoutRequest(body, input.idempotencyKey));
    return payoutRequestFromMural(r);
  }

  async executePayout(id: string, opts: ExecuteOptions = {}): Promise<PayoutRequest> {
    const r = await this.call(() =>
      this.api.executePayoutRequest(id, {
        exchangeRateToleranceMode: opts.rateTolerance === 'strict' ? 'STRICT' : 'FLEXIBLE',
      }),
    );
    return payoutRequestFromMural(r);
  }

  async getPayout(id: string): Promise<PayoutRequest> {
    const r = await this.call(() => this.api.getPayoutRequest(id));
    return payoutRequestFromMural(r);
  }
}
