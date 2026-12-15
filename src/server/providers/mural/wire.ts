/**
 * Mural Pay API formats (subset used for COP payouts).
 * Source: https://developers.muralpay.com/openapi/open-api-spec.json
 * These names must NOT be used outside src/server/providers/mural/.
 */

export type MuralBlockchain = 'ETHEREUM' | 'POLYGON' | 'BASE' | 'CELO' | 'PLASMA' | 'TRON';
export type MuralFiatAndRailCode = 'cop' | 'cop-bre-b';

/** Old amount format: `number` with up to 2 decimals. Used in quotes and responses. */
export type MuralTokenAmount = { tokenAmount: number; tokenSymbol: 'USDC' };
export type MuralSimpleFiatAmount = { fiatAmount: number; fiatCurrencyCode: 'COP' };

/** API error. */
export type MuralErrorBody = {
  errorInstanceId: string;
  name: string;
  message: string;
  params?: Record<string, unknown>;
};

// ---- Bre-B ----
export type MuralBreBValidation =
  | { type: 'success'; holderName: string; holderIdNumber: string }
  | { type: 'failure' };

// ---- Banks ----
export type MuralBanksInfo = { bankDetails: Partial<Record<MuralFiatAndRailCode, { bankNames: string[] }>> };

// ---- Quote (POST /api/payouts/fees/token-to-fiat) ----
export type MuralTokenFeesRequest = {
  tokenFeeRequests: { amount: MuralTokenAmount; fiatAndRailCode: MuralFiatAndRailCode }[];
};
export type MuralTokenFeeResult =
  | {
      type: 'success';
      exchangeRate: number;
      exchangeFeePercentage: number;
      fiatAndRailCode: MuralFiatAndRailCode;
      transactionFee: MuralTokenAmount;
      feeTotal: MuralTokenAmount;
      estimatedFiatAmount: MuralSimpleFiatAmount;
      tokenAmount: MuralTokenAmount;
      minTransactionValue?: MuralTokenAmount;
    }
  | {
      type: 'error';
      fiatAndRailCode: MuralFiatAndRailCode;
      tokenAmount: MuralTokenAmount;
      message: string;
      reason: 'UNSUPPORTED_PAYOUT_RAIL' | 'TEMPORARILY_UNAVAILABLE';
    };

// ---- Account (GET /api/accounts/{id}) ----
export type MuralAccount = {
  id: string;
  name: string;
  status: 'INITIALIZING' | 'ACTIVE';
  accountDetails?: {
    walletDetails: { blockchain: MuralBlockchain; walletAddress: string };
    balancesV2: (
      | { type: 'blockchain'; tokenSymbol: 'USDC' | 'USDT'; exponent: number; value: string; blockchain: MuralBlockchain }
      | { type: 'fiat'; [k: string]: unknown }
    )[];
  };
};

// ---- Create payout (POST /api/payouts/payout) ----
export type MuralPhysicalAddress = {
  address1: string;
  address2?: string;
  city: string;
  state: string;
  country: string;
  zip: string;
};

export type MuralCopDetails = {
  type: 'cop';
  symbol: 'COP';
  phoneNumber: string;
  accountType: 'CHECKING' | 'SAVINGS';
  bankAccountNumber: string;
  documentNumber: string;
  documentType: 'NATIONAL_ID' | 'PASSPORT' | 'RESIDENT_ID' | 'RUC' | 'TAX_ID';
};
export type MuralCopBreBDetails = { type: 'cop-bre-b'; symbol: 'COP'; keyValue: string };

export type MuralPayoutInfoInput = {
  amountV2: {
    type: 'sourceAmount';
    /** USDC cents (hundredths), as a string: "567" = 5.67. */
    value: string;
    sourceCurrency: { type: 'stablecoin'; token: { symbol: 'USDC'; blockchain: MuralBlockchain } };
  };
  payoutDetails: {
    type: 'fiat';
    bankName?: string;
    bankAccountOwner?: string;
    fiatAndRailDetails: MuralCopDetails | MuralCopBreBDetails;
  };
  recipientInfo: {
    type: 'individual';
    firstName: string;
    lastName: string;
    email?: string;
    dateOfBirth?: string; // UNVERIFIED: the IndividualRecipientInfo schema does not list it.
    physicalAddress: MuralPhysicalAddress;
  };
  supportingDetails?: { payoutPurpose?: string; supportingDocument?: string };
};

export type MuralNewPayoutRequest = {
  sourceAccountId: string;
  memo?: string;
  payouts: MuralPayoutInfoInput[];
};

// ---- Payout response ----
export type MuralFiatPayoutStatus =
  | { type: 'created' }
  | { type: 'pending'; initiatedAt: string }
  | { type: 'on-hold'; initiatedAt: string }
  | { type: 'completed'; initiatedAt: string; completedAt: string }
  | { type: 'failed'; initiatedAt?: string; reason?: string; errorCode?: string }
  | { type: 'canceled' }
  | { type: 'refundInProgress'; initiatedAt?: string; failureReason?: string; errorCode?: string }
  | { type: 'refunded'; initiatedAt?: string; failureReason?: string; errorCode?: string };

export type MuralPayoutRequestStatusV2 =
  | { type: 'awaitingExecution' }
  | { type: 'pending' }
  | { type: 'executed' }
  | { type: 'failed'; errorDescription: string }
  | { type: 'canceled' };

export type MuralPayoutRequest = {
  id: string;
  createdAt: string;
  updatedAt: string;
  sourceAccountId: string;
  memo?: string;
  /** Deprecated by Mural: use statusV2. */
  status: 'AWAITING_EXECUTION' | 'PENDING' | 'EXECUTED' | 'FAILED' | 'CANCELED';
  statusV2: MuralPayoutRequestStatusV2;
  payouts: {
    id: string;
    createdAt: string;
    updatedAt: string;
    amount: MuralTokenAmount;
    details: {
      type: 'fiat';
      fiatAndRailCode: MuralFiatAndRailCode;
      fiatPayoutStatus: MuralFiatPayoutStatus;
      fiatAmount?: MuralSimpleFiatAmount;
      exchangeRate?: number;
      exchangeFeePercentage?: number;
      feeTotal?: MuralTokenAmount;
    };
  }[];
};

export type MuralExecutePayoutRequest = { exchangeRateToleranceMode?: 'FLEXIBLE' | 'STRICT' };
