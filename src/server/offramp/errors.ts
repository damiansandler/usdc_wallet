/** Errores de dominio del offramp. El adaptador traduce los errores del proveedor a estos. */

export class OffRampError extends Error {
  constructor(
    message: string,
    /** Error original del proveedor (para logs). */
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

/** La tasa cambió y la ejecución era estricta. Hay que re-cotizar o ejecutar en modo flexible. */
export class QuoteExpiredError extends OffRampError {
  constructor(public readonly expiredQuotes: ExpiredQuote[], providerError?: unknown) {
    super('The exchange rate changed since the quote', providerError);
  }
}

/** La organización debe aceptar los términos del proveedor antes de operar. */
export class AgreementRequiredError extends OffRampError {
  constructor(public readonly organizationId: string, providerError?: unknown) {
    super('The organization must accept the provider terms of service', providerError);
  }
}

/** El payout requiere documentación de respaldo (propósito + documento). */
export class SupportingDetailsRequiredError extends OffRampError {}

export class InsufficientFundsError extends OffRampError {}

export class AmountBelowMinimumError extends OffRampError {
  constructor(public readonly minAmountUsdc: string, providerError?: unknown) {
    super(`Amount is below the minimum of ${minAmountUsdc} USDC`, providerError);
  }
}

/** Se reutilizó una clave de idempotencia con un cuerpo distinto. */
export class IdempotencyConflictError extends OffRampError {}

export class PayoutNotFoundError extends OffRampError {}

/** El pedido no está en un estado que permita la operación (ej. ejecutar dos veces). */
export class InvalidPayoutStateError extends OffRampError {}

export class ProviderRequestError extends OffRampError {}

/** The provider couldn't answer (timeout, 5xx, too many requests): the operation may or may not have happened. */
export class ProviderUnavailableError extends OffRampError {}
