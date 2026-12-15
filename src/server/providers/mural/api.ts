import type {
  MuralAccount,
  MuralBanksInfo,
  MuralBreBValidation,
  MuralErrorBody,
  MuralExecutePayoutRequest,
  MuralFiatAndRailCode,
  MuralNewPayoutRequest,
  MuralPayoutRequest,
  MuralTokenFeeResult,
  MuralTokenFeesRequest,
} from './wire';

/**
 * Mural endpoints used by the offramp, with their formats as-is.
 * Implementations: SimulatedMuralApi (now) and an HTTP client (once there is a sandbox).
 */
export interface MuralApi {
  /** GET /api/utilities/validations/bre-b?keyValue= */
  validateBreBKey(keyValue: string): Promise<MuralBreBValidation>;
  /** GET /api/payouts/bank-details?fiatCurrencyAndRail= */
  getBankDetails(rail: MuralFiatAndRailCode): Promise<MuralBanksInfo>;
  /** POST /api/payouts/fees/token-to-fiat */
  getTokenToFiatFees(body: MuralTokenFeesRequest): Promise<MuralTokenFeeResult[]>;
  /** GET /api/accounts/{id} */
  getAccount(accountId: string): Promise<MuralAccount>;
  /** POST /api/payouts/payout (header idempotency-key) */
  createPayoutRequest(body: MuralNewPayoutRequest, idempotencyKey?: string): Promise<MuralPayoutRequest>;
  /** POST /api/payouts/payout/{id}/execute (header transfer-api-key) */
  executePayoutRequest(id: string, body: MuralExecutePayoutRequest): Promise<MuralPayoutRequest>;
  /** GET /api/payouts/payout/{id} */
  getPayoutRequest(id: string): Promise<MuralPayoutRequest>;
}

/** Mural HTTP error with its body `{ errorInstanceId, name, message, params }`. */
export class MuralApiError extends Error {
  constructor(public readonly httpStatus: number, public readonly body: MuralErrorBody) {
    super(`${body.name}: ${body.message}`);
    this.name = 'MuralApiError';
  }
}

/**
 * Error names documented in Mural's OpenAPI.
 * Those marked UNVERIFIED are invented by the simulator: the real name may differ.
 */
export const MURAL_ERRORS = {
  quoteExpired: 'PayoutQuoteExpiredException',
  agreementRequired: 'SignedAgreementRequiredException',
  supportingDetailsRequired: 'PayoutSupportingDetailsRequiredException', // UNVERIFIED
  insufficientFunds: 'InsufficientBalanceException', // UNVERIFIED
  belowMinimum: 'PayoutAmountBelowMinimumException', // UNVERIFIED
  idempotencyConflict: 'IdempotencyKeyConflictException', // UNVERIFIED
  notFound: 'NotFoundException', // UNVERIFIED
  invalidState: 'PayoutRequestInvalidStatusException', // UNVERIFIED
} as const;
