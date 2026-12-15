/** Offramp domain errors. The adapter translates provider errors into these. */

export class OffRampError extends Error {
  constructor(
    message: string,
    /** Original provider error (for logs). */
    public readonly providerError?: unknown,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export type ExpiredQuote = {
  payoutId: string;
  previousRate: string;
  newRate: string;
  previousCop: string;
  newCop: string;
};

/** The rate changed and execution was strict. Re-quote or execute in flexible mode. */
export class QuoteExpiredError extends OffRampError {
  constructor(public readonly expiredQuotes: ExpiredQuote[], providerError?: unknown) {
    super('The exchange rate changed since the quote', providerError);
  }
}

/** The organization must accept the provider's terms before operating. */
export class AgreementRequiredError extends OffRampError {
  constructor(public readonly organizationId: string, providerError?: unknown) {
    super('The organization must accept the provider terms of service', providerError);
  }
}

/** The payout requires supporting documentation (purpose + document). */
export class SupportingDetailsRequiredError extends OffRampError {}

export class InsufficientFundsError extends OffRampError {}

export class AmountBelowMinimumError extends OffRampError {
  constructor(public readonly minAmountUsdc: string, providerError?: unknown) {
    super(`Amount is below the minimum of ${minAmountUsdc} USDC`, providerError);
  }
}

/** An idempotency key was reused with a different body. */
export class IdempotencyConflictError extends OffRampError {}

export class PayoutNotFoundError extends OffRampError {}

/** The request is not in a state that allows the operation (e.g. executing twice). */
export class InvalidPayoutStateError extends OffRampError {}

export class ProviderRequestError extends OffRampError {}

/** The provider couldn't answer (timeout, 5xx, too many requests): the operation may or may not have happened. */
export class ProviderUnavailableError extends OffRampError {}
