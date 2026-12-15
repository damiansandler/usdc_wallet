import { createHash, randomUUID } from 'node:crypto';
import {
  centsStringToUsdc,
  fromScaled,
  mulDecimal,
  numberToDecimalString,
  toScaled,
  usdcToOnchainUnits,
} from '@/server/amounts';
import { MURAL_ERRORS, MuralApiError, type MuralApi } from '@/server/providers/mural/api';
import type {
  MuralAccount,
  MuralBanksInfo,
  MuralBreBValidation,
  MuralExecutePayoutRequest,
  MuralFiatAndRailCode,
  MuralFiatPayoutStatus,
  MuralNewPayoutRequest,
  MuralPayoutRequest,
  MuralTokenFeeResult,
  MuralTokenFeesRequest,
} from '@/server/providers/mural/wire';
import type { SimConfig } from './config';
import { MAGIC_KEYS, outcomeForKey, type FiatOutcome } from './scenarios';
import type { SimStore } from './store';

/**
 * Mimics Mural's payouts API (sandbox) for COP. It is faithful to the sandbox: it does not "improve" its
 * behavior. By default the fiat payout stays `pending` forever and delivers no funds.
 *
 * Statuses advance by lazy evaluation: they are computed from timestamps every time they
 * are queried, without timers. That way it works even if the process restarts.
 */

type SimPayoutItem = {
  id: string;
  amountCents: string;
  rail: MuralFiatAndRailCode;
  outcome: FiatOutcome;
  exchangeRate: string;
  exchangeFeePercent: string;
  transactionFeeUsdc: string;
};

type SimPayoutRecord = {
  id: string;
  createdAt: number;
  updatedAt: number;
  sourceAccountId: string;
  memo?: string;
  items: SimPayoutItem[];
  status: 'awaitingExecution' | 'pending' | 'canceled';
  executedAt?: number;
  refundApplied?: boolean;
};

type SimAccountState = { balanceUnits: string };

const ACCOUNT_ID = '00000000-0000-4000-8000-00000000a11c';
const ORGANIZATION_ID = '00000000-0000-4000-8000-0000000000e9';
const SIM_COP_BANKS = ['Bancolombia', 'Banco de Bogotá', 'Davivienda', 'BBVA Colombia', 'Banco de Occidente'];
const RATE_DRIFT = '1.015'; // how much the rate "moves" when a quote expires (simulated)
const PAYOUT_PURPOSES = [
  'VENDOR_PAYMENT', 'PAYROLL', 'TAX_PAYMENT', 'RENT_LEASE_PAYMENT', 'SUPPLIER_PAYMENT', 'PERSONAL_GIFT',
  'FAMILY_SUPPORT', 'CHARITABLE_DONATION', 'EXPENSE_REIMBURSEMENT', 'BILL_UTILITY_PAYMENT', 'TRAVEL_EXPENSES',
  'INVESTMENT_CONTRIBUTION', 'CASH_WITHDRAWAL', 'REAL_ESTATE_PURCHASE', 'OTHER',
];

export type SimulatedMuralApiOptions = { now?: () => number };

export class SimulatedMuralApi implements MuralApi {
  static readonly ACCOUNT_ID = ACCOUNT_ID;
  static readonly ORGANIZATION_ID = ORGANIZATION_ID;

  constructor(
    private readonly store: SimStore,
    private readonly config: SimConfig,
    private readonly options: SimulatedMuralApiOptions = {},
  ) {}

  private now() {
    return this.options.now?.() ?? Date.now();
  }

  // ------------------------------------------------------------------ endpoints

  async validateBreBKey(keyValue: string): Promise<MuralBreBValidation> {
    const key = keyValue.trim();
    if (!key || key.toLowerCase() === MAGIC_KEYS.invalid) return { type: 'failure' };
    return { type: 'success', holderName: 'Simulated Holder', holderIdNumber: '1000000000' };
  }

  async getBankDetails(rail: MuralFiatAndRailCode): Promise<MuralBanksInfo> {
    // Bre-B identifies the recipient by the key: no bank required.
    return { bankDetails: { [rail]: { bankNames: rail === 'cop' ? SIM_COP_BANKS : [] } } };
  }

  async getTokenToFiatFees(body: MuralTokenFeesRequest): Promise<MuralTokenFeeResult[]> {
    return body.tokenFeeRequests.map(({ amount, fiatAndRailCode }) => {
      if (fiatAndRailCode !== 'cop' && fiatAndRailCode !== 'cop-bre-b') {
        return { type: 'error', fiatAndRailCode, tokenAmount: amount, reason: 'UNSUPPORTED_PAYOUT_RAIL', message: 'Unsupported payout rail' };
      }
      if (this.config.scenario === 'quote_error') {
        return {
          type: 'error',
          fiatAndRailCode,
          tokenAmount: amount,
          reason: 'TEMPORARILY_UNAVAILABLE',
          message: 'Payouts for this rail are temporarily unavailable (simulated)',
        };
      }
      const amountUsdc = numberToDecimalString(amount.tokenAmount);
      const fees = this.fees(amountUsdc, this.config.fxRateCopPerUsd);
      return {
        type: 'success',
        fiatAndRailCode,
        exchangeRate: Number(this.config.fxRateCopPerUsd),
        exchangeFeePercentage: Number(this.config.exchangeFeePercent),
        transactionFee: { tokenAmount: Number(this.config.transactionFeeUsdc), tokenSymbol: 'USDC' },
        feeTotal: { tokenAmount: Number(fees.feeTotalUsdc), tokenSymbol: 'USDC' },
        estimatedFiatAmount: { fiatAmount: Number(fees.cop), fiatCurrencyCode: 'COP' },
        tokenAmount: amount,
        minTransactionValue: { tokenAmount: Number(this.config.minAmountUsdc), tokenSymbol: 'USDC' },
      };
    });
  }

  async getAccount(accountId: string): Promise<MuralAccount> {
    if (accountId !== ACCOUNT_ID) this.fail(404, MURAL_ERRORS.notFound, `Account ${accountId} not found`);
    for (const p of await this.listPayouts()) await this.advance(p); // applies pending refunds
    const { balanceUnits } = await this.account();
    return {
      id: ACCOUNT_ID,
      name: 'Simulated account',
      status: 'ACTIVE',
      accountDetails: {
        walletDetails: { blockchain: this.config.blockchain, walletAddress: this.config.depositAddress },
        balancesV2: [
          { type: 'blockchain', tokenSymbol: 'USDC', exponent: 6, value: balanceUnits, blockchain: this.config.blockchain },
        ],
      },
    };
  }

  async createPayoutRequest(body: MuralNewPayoutRequest, idempotencyKey?: string): Promise<MuralPayoutRequest> {
    // Idempotency (`idempotency-key` header): same key + same body = same original response.
    const bodyHash = createHash('sha256').update(JSON.stringify(body)).digest('hex');
    if (idempotencyKey) {
      const cached = await this.read<{ bodyHash: string; response: MuralPayoutRequest }>(`idem:${idempotencyKey}`);
      if (cached) {
        if (cached.bodyHash !== bodyHash) {
          // UNVERIFIED: Mural does not document what happens if the key is reused with another body.
          this.fail(422, MURAL_ERRORS.idempotencyConflict, 'Idempotency key was already used with a different request body');
        }
        return cached.response;
      }
    }

    if (this.config.scenario === 'tos_required') {
      this.fail(403, MURAL_ERRORS.agreementRequired, 'The organization must accept the terms of service', {
        organizationId: ORGANIZATION_ID,
      });
    }
    if (body.sourceAccountId !== ACCOUNT_ID) this.fail(404, MURAL_ERRORS.notFound, `Account ${body.sourceAccountId} not found`);
    if (body.memo && body.memo.length > 500) this.fail(400, 'BadRequestException', 'memo must be at most 500 characters');
    if (!body.payouts?.length || body.payouts.length > 350) this.fail(400, 'BadRequestException', 'payouts must have 1 to 350 items');

    const minCents = toScaled(this.config.minAmountUsdc, 2, 'down');
    const items: SimPayoutItem[] = body.payouts.map((p) => {
      if ('amount' in p) this.fail(400, 'BadRequestException', 'Provide exactly one of amount or amountV2');
      const v = p.amountV2;
      if (v?.type !== 'sourceAmount' || !/^\d+$/.test(v.value) || BigInt(v.value) <= 0n) {
        this.fail(400, 'BadRequestException', 'amountV2.value must be a positive integer string in hundredths');
      }
      if (v.sourceCurrency.type !== 'stablecoin' || v.sourceCurrency.token.symbol !== 'USDC') {
        this.fail(400, 'BadRequestException', 'Only USDC stablecoin source is supported by the simulator');
      }
      if (BigInt(v.value) < minCents) {
        // UNVERIFIED: shape and name of the minimum-amount error.
        this.fail(400, MURAL_ERRORS.belowMinimum, `Minimum payout is ${this.config.minAmountUsdc} USDC`, {
          minAmountCents: minCents.toString(),
        });
      }
      if (this.config.scenario === 'supporting_details') this.requireSupportingDetails(p.supportingDetails);

      const rail = p.payoutDetails.fiatAndRailDetails;
      return {
        id: randomUUID(),
        amountCents: v.value,
        rail: rail.type,
        outcome: rail.type === 'cop-bre-b' ? outcomeForKey(rail.keyValue) : 'pending',
        exchangeRate: this.config.fxRateCopPerUsd,
        exchangeFeePercent: this.config.exchangeFeePercent,
        transactionFeeUsdc: this.config.transactionFeeUsdc,
      };
    });

    const now = this.now();
    const record: SimPayoutRecord = {
      id: randomUUID(),
      createdAt: now,
      updatedAt: now,
      sourceAccountId: body.sourceAccountId,
      memo: body.memo,
      items,
      status: 'awaitingExecution',
    };
    await this.savePayout(record);
    const response = this.render(record);
    if (idempotencyKey) await this.write(`idem:${idempotencyKey}`, { bodyHash, response });
    return response;
  }

  async executePayoutRequest(id: string, body: MuralExecutePayoutRequest): Promise<MuralPayoutRequest> {
    const record = await this.getRecord(id);
    if (record.status !== 'awaitingExecution') {
      this.fail(409, MURAL_ERRORS.invalidState, `Payout request ${id} cannot be executed (status: ${this.render(record).statusV2.type})`);
    }

    // The quote is an estimate. If it "expired" (simulated TTL), the rate moved.
    const quoteExpired =
      this.config.scenario === 'quote_expired' || this.now() - record.createdAt > this.config.quoteTtlSeconds * 1000;
    if (quoteExpired) {
      const changed = record.items.map((it) => ({ it, newRate: mulDecimal(it.exchangeRate, RATE_DRIFT, 6) }));
      if (body.exchangeRateToleranceMode === 'STRICT') {
        this.fail(409, MURAL_ERRORS.quoteExpired, 'Exchange rate changed since the payout was created', {
          expiredQuotes: changed.map(({ it, newRate }) => ({
            payoutId: it.id,
            fiatCurrencyCode: 'COP',
            previousRate: Number(it.exchangeRate),
            newRate: Number(newRate),
            previousFiatAmount: Number(this.fees(centsStringToUsdc(it.amountCents), it.exchangeRate).cop),
            newFiatAmount: Number(this.fees(centsStringToUsdc(it.amountCents), newRate).cop),
          })),
        });
      }
      changed.forEach(({ it, newRate }) => (it.exchangeRate = newRate)); // FLEXIBLE: executes with the new rate
    }

    const totalUnits = record.items.reduce((sum, it) => sum + usdcToOnchainUnits(centsStringToUsdc(it.amountCents)), 0n);
    const account = await this.account();
    if (BigInt(account.balanceUnits) < totalUnits) {
      // UNVERIFIED: shape and name of the insufficient-funds error.
      this.fail(400, MURAL_ERRORS.insufficientFunds, 'Insufficient balance in source account', {
        requiredAmount: fromScaled(totalUnits, 6),
        availableAmount: fromScaled(BigInt(account.balanceUnits), 6),
      });
    }
    await this.saveAccount({ balanceUnits: (BigInt(account.balanceUnits) - totalUnits).toString() });

    record.status = 'pending';
    record.executedAt = this.now();
    record.updatedAt = record.executedAt;
    await this.savePayout(record);
    return this.render(record);
  }

  async getPayoutRequest(id: string): Promise<MuralPayoutRequest> {
    const record = await this.getRecord(id);
    await this.advance(record);
    return this.render(record);
  }

  // ------------------------------------------------------------------ simulator only

  /** Equivalent to `POST /api/sandbox/simulate/payin`: adds USDC to the account. */
  async simulateDeposit(amountUsdc: string): Promise<void> {
    const units = usdcToOnchainUnits(amountUsdc);
    const { balanceUnits } = await this.account();
    await this.saveAccount({ balanceUnits: (BigInt(balanceUnits) + units).toString() });
  }

  // ------------------------------------------------------------------ internals

  /** Time phase of an already executed payout. */
  private elapsed(record: SimPayoutRecord) {
    return record.executedAt === undefined ? null : this.now() - record.executedAt;
  }

  private fiatStatus(record: SimPayoutRecord, item: SimPayoutItem): MuralFiatPayoutStatus {
    if (record.status === 'canceled') return { type: 'canceled' };
    const t = this.elapsed(record);
    const delay = this.config.pendingDelayMs;
    if (t === null || t < delay) return { type: 'created' };
    const initiatedAt = new Date(record.executedAt! + delay).toISOString();
    switch (item.outcome) {
      case 'hold':
        return { type: 'on-hold', initiatedAt };
      case 'fail':
        return { type: 'failed', initiatedAt, errorCode: 'REJECTED_BY_BANK', reason: 'Rejected by bank (simulated)' };
      case 'refund':
        return t < 2 * delay
          ? { type: 'refundInProgress', initiatedAt, errorCode: 'ACCOUNT_CLOSED', failureReason: 'Account closed (simulated)' }
          : { type: 'refunded', initiatedAt, errorCode: 'ACCOUNT_CLOSED', failureReason: 'Account closed (simulated)' };
      case 'complete':
        // NOT real: the sandbox never completes. Only for testing the UI.
        return t < 2 * delay
          ? { type: 'pending', initiatedAt }
          : { type: 'completed', initiatedAt, completedAt: new Date(record.executedAt! + 2 * delay).toISOString() };
      default:
        return { type: 'pending', initiatedAt }; // the real sandbox stays here forever
    }
  }

  /** Time-dependent effects (e.g. returning funds from a refund), applied only once. */
  private async advance(record: SimPayoutRecord) {
    if (record.refundApplied) return;
    const refunded = record.items.filter((it) => this.fiatStatus(record, it).type === 'refunded');
    if (!refunded.length) return;
    const units = refunded.reduce((s, it) => s + usdcToOnchainUnits(centsStringToUsdc(it.amountCents)), 0n);
    const { balanceUnits } = await this.account();
    await this.saveAccount({ balanceUnits: (BigInt(balanceUnits) + units).toString() });
    record.refundApplied = true;
    await this.savePayout(record);
  }

  private render(record: SimPayoutRecord): MuralPayoutRequest {
    const t = this.elapsed(record);
    // UNVERIFIED: when the request goes from PENDING to EXECUTED (blockchain part). We use the same delay.
    const statusV2: MuralPayoutRequest['statusV2'] =
      record.status === 'canceled'
        ? { type: 'canceled' }
        : t === null
          ? { type: 'awaitingExecution' }
          : t < this.config.pendingDelayMs
            ? { type: 'pending' }
            : { type: 'executed' };
    const legacy = { awaitingExecution: 'AWAITING_EXECUTION', pending: 'PENDING', executed: 'EXECUTED', failed: 'FAILED', canceled: 'CANCELED' } as const;

    return {
      id: record.id,
      createdAt: new Date(record.createdAt).toISOString(),
      updatedAt: new Date(record.updatedAt).toISOString(),
      sourceAccountId: record.sourceAccountId,
      ...(record.memo !== undefined ? { memo: record.memo } : {}),
      status: legacy[statusV2.type],
      statusV2,
      payouts: record.items.map((it) => {
        const usdc = centsStringToUsdc(it.amountCents);
        const fees = this.fees(usdc, it.exchangeRate, it);
        return {
          id: it.id,
          createdAt: new Date(record.createdAt).toISOString(),
          updatedAt: new Date(record.updatedAt).toISOString(),
          amount: { tokenAmount: Number(usdc), tokenSymbol: 'USDC' as const },
          details: {
            type: 'fiat' as const,
            fiatAndRailCode: it.rail,
            fiatPayoutStatus: this.fiatStatus(record, it),
            fiatAmount: { fiatAmount: Number(fees.cop), fiatCurrencyCode: 'COP' as const },
            exchangeRate: Number(it.exchangeRate),
            exchangeFeePercentage: Number(it.exchangeFeePercent),
            feeTotal: { tokenAmount: Number(fees.feeTotalUsdc), tokenSymbol: 'USDC' as const },
          },
        };
      }),
    };
  }

  /** feeTotal = amount × fee% + flat fee; COP = (amount − feeTotal) × rate. All in exact decimals. */
  private fees(amountUsdc: string, rate: string, item?: Pick<SimPayoutItem, 'exchangeFeePercent' | 'transactionFeeUsdc'>) {
    const pct = item?.exchangeFeePercent ?? this.config.exchangeFeePercent;
    const fixed = item?.transactionFeeUsdc ?? this.config.transactionFeeUsdc;
    // amount × pct with 8 decimals; divide by 100 (percent) and by 100 (8 → 6 decimals).
    const variable = toScaled(mulDecimal(amountUsdc, pct, 8), 8, 'down') / 10_000n;
    const feeUnits = variable + toScaled(fixed, 6, 'down');
    const netUnits = toScaled(amountUsdc, 6, 'down') - feeUnits;
    const feeTotalUsdc = fromScaled(toScaled(fromScaled(feeUnits, 6), 2, 'half-up'), 2);
    const cop = netUnits > 0n ? mulDecimal(fromScaled(netUnits, 6), rate, 2) : '0';
    return { feeTotalUsdc, cop };
  }

  private requireSupportingDetails(d: MuralNewPayoutRequest['payouts'][number]['supportingDetails']) {
    const docOk = !!d?.supportingDocument && /^data:[\w/+.-]+;base64,[A-Za-z0-9+/=]+$/.test(d.supportingDocument);
    const purposeOk = !!d?.payoutPurpose && PAYOUT_PURPOSES.includes(d.payoutPurpose);
    if (!docOk || !purposeOk) {
      // UNVERIFIED: real amount threshold and error name.
      this.fail(400, MURAL_ERRORS.supportingDetailsRequired, 'This payout requires supportingDetails (payoutPurpose and supportingDocument)', {
        missing: [...(purposeOk ? [] : ['payoutPurpose']), ...(docOk ? [] : ['supportingDocument'])],
      });
    }
  }

  private fail(httpStatus: number, name: string, message: string, params?: Record<string, unknown>): never {
    throw new MuralApiError(httpStatus, { errorInstanceId: randomUUID(), name, message, ...(params ? { params } : {}) });
  }

  // ---- persistence ----
  private async read<T>(key: string): Promise<T | undefined> {
    const raw = await this.store.get(key);
    return raw === undefined ? undefined : (JSON.parse(raw) as T);
  }
  private async write(key: string, value: unknown) {
    await this.store.set(key, JSON.stringify(value));
  }
  private async account(): Promise<SimAccountState> {
    const a = await this.read<SimAccountState>('account');
    if (a) return a;
    const initial = { balanceUnits: usdcToOnchainUnits(this.config.startingBalanceUsdc).toString() };
    await this.write('account', initial);
    return initial;
  }
  private async saveAccount(a: SimAccountState) {
    await this.write('account', a);
  }
  private async getRecord(id: string): Promise<SimPayoutRecord> {
    const r = await this.read<SimPayoutRecord>(`payout:${id}`);
    if (!r) this.fail(404, MURAL_ERRORS.notFound, `Payout request ${id} not found`);
    return r;
  }
  private async savePayout(r: SimPayoutRecord) {
    const isNew = (await this.store.get(`payout:${r.id}`)) === undefined;
    await this.write(`payout:${r.id}`, r);
    if (isNew) await this.write('payouts', [...((await this.read<string[]>('payouts')) ?? []), r.id]);
  }
  private async listPayouts(): Promise<SimPayoutRecord[]> {
    const ids = (await this.read<string[]>('payouts')) ?? [];
    const records = await Promise.all(ids.map((id) => this.read<SimPayoutRecord>(`payout:${id}`)));
    return records.filter((r): r is SimPayoutRecord => !!r);
  }
}
