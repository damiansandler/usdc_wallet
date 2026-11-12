/**
 * Tipos de dominio del offramp. No contienen nombres ni formatos de Mural:
 * el adaptador traduce entre esto y la API del proveedor.
 * Todos los montos son strings decimales ("5.67").
 */

export type CopRail = 'bre-b' | 'ach';

export type RecipientKeyValidation =
  | { valid: true; holderName: string; holderIdNumber: string }
  | { valid: false; reason: string };

export type Bank = { name: string };

export type Quote =
  | {
      ok: true;
      rail: CopRail;
      amountUsdc: string;
      /** COP por USDC. Es una estimación: la tasa se fija al ejecutar. */
      exchangeRate: string;
      exchangeFeePercent: string;
      transactionFeeUsdc: string;
      feeTotalUsdc: string;
      estimatedCop: string;
      minAmountUsdc: string | null;
      /** Vencimiento estimado de la cotización (ms). null si el proveedor no lo informa. */
      expiresAt: number | null;
    }
  | { ok: false; rail: CopRail; amountUsdc: string; reason: 'unsupported_rail' | 'temporarily_unavailable'; message: string };

export type ProviderAccount = {
  id: string;
  /** Dirección on-chain donde se depositan los USDC a vender. */
  walletAddress: string;
  balanceUsdc: string;
};

export type DocumentType = 'national_id' | 'passport' | 'resident_id' | 'ruc' | 'tax_id';

export type Recipient = {
  firstName: string;
  lastName: string;
  email?: string;
  /** YYYY-MM-DD */
  dateOfBirth?: string;
  /**
   * Opcional: Bre-B identifica al destinatario por la llave, así que la app no la pide.
   * Si el proveedor la exige, el adaptador completa una genérica.
   */
  address?: { line1: string; line2?: string; city: string; state: string; country: string; zip: string };
};

export type CopDestination =
  | { rail: 'bre-b'; keyValue: string }
  | {
      rail: 'ach';
      bankName?: string;
      phoneNumber: string;
      accountType: 'checking' | 'savings';
      accountNumber: string;
      documentNumber: string;
      documentType: DocumentType;
    };

export type PayoutPurpose =
  | 'vendor_payment'
  | 'payroll'
  | 'tax_payment'
  | 'rent_lease_payment'
  | 'supplier_payment'
  | 'personal_gift'
  | 'family_support'
  | 'charitable_donation'
  | 'expense_reimbursement'
  | 'bill_utility_payment'
  | 'travel_expenses'
  | 'investment_contribution'
  | 'cash_withdrawal'
  | 'real_estate_purchase'
  | 'other';

export type CreatePayoutInput = {
  /** UUID para reintentar sin duplicar. */
  idempotencyKey: string;
  amountUsdc: string;
  recipient: Recipient;
  destination: CopDestination;
  /** Id de la transferencia en nuestra app; se guarda en el memo del proveedor. */
  reference: string;
  supportingDetails?: { purpose: PayoutPurpose; documentDataUri: string };
};

/** Estado del pedido completo. `executed` = salió la parte blockchain; NO garantiza que el fiat llegó. */
export type PayoutRequestStatus = 'awaiting_execution' | 'pending' | 'executed' | 'failed' | 'canceled';

/** Estado del pago fiat individual al destinatario. */
export type FiatPayoutStatus =
  | 'created'
  | 'pending'
  | 'on_hold'
  | 'completed'
  | 'failed' // deprecado por el proveedor; reemplazado por el flujo de reembolso
  | 'canceled'
  | 'refund_in_progress'
  | 'refunded';

export type FiatPayout = {
  id: string;
  amountUsdc: string;
  rail: CopRail;
  status: FiatPayoutStatus;
  /** Motivo, si falló o se reembolsó. */
  failureReason: string | null;
  copAmount: string | null;
  exchangeRate: string | null;
};

export type PayoutRequest = {
  id: string;
  reference: string | null;
  status: PayoutRequestStatus;
  failureReason: string | null;
  createdAt: string;
  payouts: FiatPayout[];
};

export type ExecuteOptions = {
  /** strict: falla si la tasa cambió desde la cotización. flexible (default): ejecuta igual. */
  rateTolerance?: 'flexible' | 'strict';
};

export interface OffRampProvider {
  /** Valida una llave Bre-B y devuelve el titular. Usar antes de cotizar. */
  validateRecipientKey(keyValue: string): Promise<RecipientKeyValidation>;
  /** Bancos para el rail ACH ('cop'). Lista vacía = el banco no es obligatorio. */
  listBanks(): Promise<Bank[]>;
  getQuote(input: { amountUsdc: string; rail: CopRail }): Promise<Quote>;
  getAccount(): Promise<ProviderAccount>;
  createPayout(input: CreatePayoutInput): Promise<PayoutRequest>;
  executePayout(id: string, opts?: ExecuteOptions): Promise<PayoutRequest>;
  getPayout(id: string): Promise<PayoutRequest>;
}

/** Solo disponible en el simulador. */
export interface SimulatedOffRampProvider extends OffRampProvider {
  simulateDeposit(amountUsdc: string): Promise<void>;
}
