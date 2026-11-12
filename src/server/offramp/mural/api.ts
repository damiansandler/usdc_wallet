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
 * Endpoints de Mural que usa el offramp, con sus formatos tal cual.
 * Implementaciones: SimulatedMuralApi (ahora) y un cliente HTTP (cuando haya sandbox).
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

/** Error HTTP de Mural con su cuerpo `{ errorInstanceId, name, message, params }`. */
export class MuralApiError extends Error {
  constructor(public readonly httpStatus: number, public readonly body: MuralErrorBody) {
    super(`${body.name}: ${body.message}`);
    this.name = 'MuralApiError';
  }
}

/**
 * Nombres de error documentados en el OpenAPI de Mural.
 * Los marcados UNVERIFIED los inventa el simulador: el nombre real puede ser otro.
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
