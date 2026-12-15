/**
 * Offramp domain types. They contain no Mural names or formats:
 * the adapter translates between these and the provider's API.
 * All amounts are decimal strings ("5.67").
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
      /** COP per USDC. It is an estimate: the rate is locked at execution. */
      exchangeRate: string;
      exchangeFeePercent: string;
      transactionFeeUsdc: string;
      feeTotalUsdc: string;
      estimatedCop: string;
      minAmountUsdc: string | null;
      /** Estimated quote expiry (ms). null if the provider does not report it. */
      expiresAt: number | null;
    }
  | { ok: false; rail: CopRail; amountUsdc: string; reason: 'unsupported_rail' | 'temporarily_unavailable'; message: string };

export type ProviderAccount = {
  id: string;
  /** On-chain address where the USDC to sell is deposited. */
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
   * Optional: Bre-B identifies the recipient by the key, so the app does not ask for it.
   * If the provider requires it, the adapter fills in a generic one.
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
  /** UUID to retry without duplicating. */
  idempotencyKey: string;
  amountUsdc: string;
  recipient: Recipient;
  destination: CopDestination;
  /** Transfer id in our app; stored in the provider's memo. */
  reference: string;
  supportingDetails?: { purpose: PayoutPurpose; documentDataUri: string };
};

/** Status of the whole request. `executed` = the blockchain part went out; it does NOT guarantee the fiat arrived. */
export type PayoutRequestStatus = 'awaiting_execution' | 'pending' | 'executed' | 'failed' | 'canceled';

/** Status of the individual fiat payment to the recipient. */
export type FiatPayoutStatus =
  | 'created'
  | 'pending'
  | 'on_hold'
  | 'completed'
  | 'failed' // deprecated by the provider; replaced by the refund flow
  | 'canceled'
  | 'refund_in_progress'
  | 'refunded';

export type FiatPayout = {
  id: string;
  amountUsdc: string;
  rail: CopRail;
  status: FiatPayoutStatus;
  /** Reason, if it failed or was refunded. */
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
  /** strict: fails if the rate changed since the quote. flexible (default): executes anyway. */
  rateTolerance?: 'flexible' | 'strict';
};

export interface OffRampProvider {
  /** Validates a Bre-B key and returns the holder. Use before quoting. */
  validateRecipientKey(keyValue: string): Promise<RecipientKeyValidation>;
  /** Banks for the ACH rail ('cop'). Empty list = the bank is not required. */
  listBanks(): Promise<Bank[]>;
  getQuote(input: { amountUsdc: string; rail: CopRail }): Promise<Quote>;
  getAccount(): Promise<ProviderAccount>;
  createPayout(input: CreatePayoutInput): Promise<PayoutRequest>;
  executePayout(id: string, opts?: ExecuteOptions): Promise<PayoutRequest>;
  getPayout(id: string): Promise<PayoutRequest>;
}

/** Only available in the simulator. */
export interface SimulatedOffRampProvider extends OffRampProvider {
  simulateDeposit(amountUsdc: string): Promise<void>;
}
