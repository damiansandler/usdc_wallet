import {
  AmountError,
  centsStringToUsdc,
  decimalStringToNumber,
  numberToDecimalString,
  onchainUnitsToUsdc,
  toScaled,
  fromScaled,
  usdcToCentsString,
} from '@/server/amounts';
import {
  AgreementRequiredError,
  AmountBelowMinimumError,
  IdempotencyConflictError,
  InsufficientFundsError,
  InvalidPayoutStateError,
  PayoutNotFoundError,
  ProviderRequestError,
  ProviderUnavailableError,
  QuoteExpiredError,
  SupportingDetailsRequiredError,
} from '@/server/offramp/errors';
import type {
  CopRail,
  CreatePayoutInput,
  DocumentType,
  FiatPayoutStatus,
  PayoutRequest,
  PayoutRequestStatus,
  Quote,
} from '@/server/offramp/types';
import { MURAL_ERRORS, MuralApiError } from './api';
import type {
  MuralAccount,
  MuralBlockchain,
  MuralFiatAndRailCode,
  MuralFiatPayoutStatus,
  MuralPayoutInfoInput,
  MuralPayoutRequest,
  MuralTokenAmount,
  MuralTokenFeeResult,
} from './wire';

// ---- Rails ----
export const railToMural = (rail: CopRail): MuralFiatAndRailCode => (rail === 'bre-b' ? 'cop-bre-b' : 'cop');
export const railFromMural = (code: MuralFiatAndRailCode): CopRail => (code === 'cop-bre-b' ? 'bre-b' : 'ach');

// ---- Amounts in the old format (number) ----
/** Mural allows at most 2 decimals in `tokenAmount`. */
export function toMuralTokenAmount(usdc: string): MuralTokenAmount {
  const twoDecimals = fromScaled(toScaled(usdc, 2, 'reject'), 2);
  return { tokenAmount: decimalStringToNumber(twoDecimals), tokenSymbol: 'USDC' };
}
export const fromMuralTokenAmount = (a: MuralTokenAmount) => numberToDecimalString(a.tokenAmount);

// ---- Quote ----
export function quoteFromMural(r: MuralTokenFeeResult, amountUsdc: string, expiresAt: number | null): Quote {
  const rail = railFromMural(r.fiatAndRailCode);
  if (r.type === 'error') {
    return {
      ok: false,
      rail,
      amountUsdc,
      reason: r.reason === 'UNSUPPORTED_PAYOUT_RAIL' ? 'unsupported_rail' : 'temporarily_unavailable',
      message: r.message,
    };
  }
  return {
    ok: true,
    rail,
    amountUsdc,
    exchangeRate: numberToDecimalString(r.exchangeRate),
    exchangeFeePercent: numberToDecimalString(r.exchangeFeePercentage),
    transactionFeeUsdc: fromMuralTokenAmount(r.transactionFee),
    feeTotalUsdc: fromMuralTokenAmount(r.feeTotal),
    estimatedCop: numberToDecimalString(r.estimatedFiatAmount.fiatAmount),
    minAmountUsdc: r.minTransactionValue ? fromMuralTokenAmount(r.minTransactionValue) : null,
    expiresAt,
  };
}

// ---- Account ----
export function accountFromMural(a: MuralAccount, blockchain: MuralBlockchain) {
  if (a.status !== 'ACTIVE' || !a.accountDetails) {
    throw new ProviderRequestError(`Provider account ${a.id} is not active yet (${a.status})`);
  }
  const usdc = a.accountDetails.balancesV2.find(
    (b) => b.type === 'blockchain' && b.tokenSymbol === 'USDC' && b.blockchain === blockchain,
  );
  let balanceUsdc = '0';
  if (usdc && usdc.type === 'blockchain') {
    if (usdc.exponent !== 6) throw new AmountError(`Unexpected USDC exponent ${usdc.exponent}`);
    balanceUsdc = onchainUnitsToUsdc(usdc.value);
  }
  return { id: a.id, walletAddress: a.accountDetails.walletDetails.walletAddress, balanceUsdc };
}

// ---- Create payout ----

/**
 * Mural requires `physicalAddress` on every individual recipient (Bre-B too), but the app
 * does not ask for it for Bre-B. This generic address in Colombia is sent instead.
 * UNVERIFIED: whether Mural validates or rejects this address in Bre-B payouts. Ask once there is a sandbox.
 */
export const DEFAULT_RECIPIENT_ADDRESS = {
  address1: 'Not provided (Bre-B payout)',
  city: 'Bogotá',
  state: 'DC',
  country: 'CO',
  zip: '110111',
} as const;
const DOC_TYPES: Record<DocumentType, 'NATIONAL_ID' | 'PASSPORT' | 'RESIDENT_ID' | 'RUC' | 'TAX_ID'> = {
  national_id: 'NATIONAL_ID',
  passport: 'PASSPORT',
  resident_id: 'RESIDENT_ID',
  ruc: 'RUC',
  tax_id: 'TAX_ID',
};

export function payoutInputToMural(input: CreatePayoutInput, blockchain: MuralBlockchain): MuralPayoutInfoInput {
  const { recipient, destination } = input;
  const fiatAndRailDetails: MuralPayoutInfoInput['payoutDetails']['fiatAndRailDetails'] =
    destination.rail === 'bre-b'
      ? { type: 'cop-bre-b', symbol: 'COP', keyValue: destination.keyValue }
      : {
          type: 'cop',
          symbol: 'COP',
          phoneNumber: destination.phoneNumber,
          accountType: destination.accountType === 'checking' ? 'CHECKING' : 'SAVINGS',
          bankAccountNumber: destination.accountNumber,
          documentNumber: destination.documentNumber,
          documentType: DOC_TYPES[destination.documentType],
        };

  return {
    amountV2: {
      type: 'sourceAmount',
      value: usdcToCentsString(input.amountUsdc),
      sourceCurrency: { type: 'stablecoin', token: { symbol: 'USDC', blockchain } },
    },
    payoutDetails: {
      type: 'fiat',
      ...(destination.rail === 'ach' && destination.bankName ? { bankName: destination.bankName } : {}),
      bankAccountOwner: `${recipient.firstName} ${recipient.lastName}`,
      fiatAndRailDetails,
    },
    recipientInfo: {
      type: 'individual',
      firstName: recipient.firstName,
      lastName: recipient.lastName,
      ...(recipient.email ? { email: recipient.email } : {}),
      ...(recipient.dateOfBirth ? { dateOfBirth: recipient.dateOfBirth } : {}),
      physicalAddress: recipient.address
        ? {
            address1: recipient.address.line1,
            ...(recipient.address.line2 ? { address2: recipient.address.line2 } : {}),
            city: recipient.address.city,
            state: recipient.address.state,
            country: recipient.address.country,
            zip: recipient.address.zip,
          }
        : { ...DEFAULT_RECIPIENT_ADDRESS },
    },
    ...(input.supportingDetails
      ? {
          supportingDetails: {
            payoutPurpose: input.supportingDetails.purpose.toUpperCase(),
            supportingDocument: input.supportingDetails.documentDataUri,
          },
        }
      : {}),
  };
}

// ---- Payout response ----
const REQUEST_STATUS: Record<MuralPayoutRequest['statusV2']['type'], PayoutRequestStatus> = {
  awaitingExecution: 'awaiting_execution',
  pending: 'pending',
  executed: 'executed',
  failed: 'failed',
  canceled: 'canceled',
};

const LEGACY_REQUEST_STATUS: Record<MuralPayoutRequest['status'], PayoutRequestStatus> = {
  AWAITING_EXECUTION: 'awaiting_execution',
  PENDING: 'pending',
  EXECUTED: 'executed',
  FAILED: 'failed',
  CANCELED: 'canceled',
};

const FIAT_STATUS: Record<MuralFiatPayoutStatus['type'], FiatPayoutStatus> = {
  created: 'created',
  pending: 'pending',
  'on-hold': 'on_hold',
  completed: 'completed',
  failed: 'failed',
  canceled: 'canceled',
  refundInProgress: 'refund_in_progress',
  refunded: 'refunded',
};

function fiatFailureReason(s: MuralFiatPayoutStatus): string | null {
  if (s.type === 'failed') return s.reason ?? s.errorCode ?? 'Payout failed';
  if (s.type === 'refundInProgress' || s.type === 'refunded') return s.failureReason ?? s.errorCode ?? 'Payout refunded';
  return null;
}

export function payoutRequestFromMural(p: MuralPayoutRequest): PayoutRequest {
  const status = p.statusV2 ? REQUEST_STATUS[p.statusV2.type] : LEGACY_REQUEST_STATUS[p.status];
  return {
    id: p.id,
    reference: p.memo ?? null,
    status,
    failureReason: p.statusV2?.type === 'failed' ? p.statusV2.errorDescription : null,
    createdAt: p.createdAt,
    payouts: p.payouts.map((x) => ({
      id: x.id,
      amountUsdc: fromMuralTokenAmount(x.amount),
      rail: railFromMural(x.details.fiatAndRailCode),
      status: FIAT_STATUS[x.details.fiatPayoutStatus.type],
      failureReason: fiatFailureReason(x.details.fiatPayoutStatus),
      copAmount: x.details.fiatAmount ? numberToDecimalString(x.details.fiatAmount.fiatAmount) : null,
      exchangeRate: x.details.exchangeRate !== undefined ? numberToDecimalString(x.details.exchangeRate) : null,
    })),
  };
}

// ---- Errors ----
const num = (v: unknown) => (typeof v === 'number' ? numberToDecimalString(v) : String(v ?? ''));

export function errorFromMural(e: unknown): unknown {
  if (!(e instanceof MuralApiError)) return e;
  const { name, message, params = {} } = e.body;
  switch (name) {
    case MURAL_ERRORS.quoteExpired: {
      const quotes = (params.expiredQuotes as Record<string, unknown>[] | undefined) ?? [];
      return new QuoteExpiredError(
        quotes.map((q) => ({
          payoutId: String(q.payoutId),
          previousRate: num(q.previousRate),
          newRate: num(q.newRate),
          previousCop: num(q.previousFiatAmount),
          newCop: num(q.newFiatAmount),
        })),
        e,
      );
    }
    case MURAL_ERRORS.agreementRequired:
      return new AgreementRequiredError(String(params.organizationId ?? ''), e);
    case MURAL_ERRORS.supportingDetailsRequired:
      return new SupportingDetailsRequiredError(message, e);
    case MURAL_ERRORS.insufficientFunds:
      return new InsufficientFundsError(message, e);
    case MURAL_ERRORS.belowMinimum:
      return new AmountBelowMinimumError(centsStringToUsdcSafe(params.minAmountCents), e);
    case MURAL_ERRORS.idempotencyConflict:
      return new IdempotencyConflictError(message, e);
    case MURAL_ERRORS.invalidState:
      return new InvalidPayoutStateError(message, e);
  }
  if (e.httpStatus === 404) return new PayoutNotFoundError(message, e);
  // No answer about the operation itself: it may have happened.
  if (e.httpStatus >= 500 || e.httpStatus === 408 || e.httpStatus === 429) return new ProviderUnavailableError(`${name}: ${message}`, e);
  return new ProviderRequestError(`${name}: ${message}`, e);
}

function centsStringToUsdcSafe(v: unknown) {
  try {
    return centsStringToUsdc(String(v));
  } catch {
    return '?';
  }
}

