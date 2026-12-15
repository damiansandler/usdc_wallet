/**
 * Card provider contract (specs/004-virtual-card-immersve). The rest of the app only uses
 * these types: Immersve's names and formats live in `providers/immersve/`.
 * All amounts are `bigint`: USDC in 6-decimal units.
 */

export type KycStatus = 'required' | 'pending' | 'approved' | 'rejected';

export type ProviderSession = { accessToken: string; refreshToken: string; accountId: string };

export type KycInfo = {
  kyc: KycStatus;
  /** Link to the provider's verification screen (expires in about 5 minutes). */
  kycUrl: string | null;
  needsPhone: boolean;
  needsEmail: boolean;
  needsExpectedSpend: boolean;
};

export type ProviderCard = {
  id: string;
  last4: string;
  /** "MM/YY" */
  expiry: string;
  holderName: string | null;
  blocked: boolean;
  active: boolean;
};

/** Full card details. They exist only in memory, for the payment simulator (sandbox). */
export type FullCardData = { pan: string; expiryYYYYMM: string; cvv: string };

export type ChargeResult = { approved: true; reference: string | null } | { approved: false; reason: string };

export interface CardProvider {
  /** Starts the wallet login: returns the message the wallet has to sign. */
  loginInit(walletAddress: string): Promise<{ requestId: string; message: string }>;
  loginComplete(requestId: string, signature: string): Promise<ProviderSession>;
  /** Refreshes the session. The refresh token is single-use: the new one is always stored. */
  refresh(refreshToken: string): Promise<{ accessToken: string; refreshToken: string }>;

  createFundingSource(token: string, accountId: string): Promise<string>;
  /** Funding source already created for this holder on our channel (so a second one is not created after a cut). */
  findFundingSource(token: string, accountId: string): Promise<string | null>;
  kycInfo(token: string, fundingSourceId: string): Promise<KycInfo>;
  setContact(token: string, accountId: string, contact: { email?: string; phone?: string }): Promise<void>;
  /** Expected monthly spend in whole dollars (Immersve requirement). */
  setExpectedSpend(token: string, accountId: string, usd: bigint): Promise<void>;

  createCard(token: string, fundingSourceId: string): Promise<string>;
  /** Cards the holder already has at the provider (so a second one is not created after a cut). */
  listCards(token: string, accountId: string): Promise<string[]>;
  getCard(token: string, cardId: string): Promise<ProviderCard>;
  /** One-time link (~60 s) with the card details, for the browser to open. */
  secureDetailsUrl(token: string, cardId: string): Promise<string>;
  /** Only for the sandbox payment simulator: reads the full details (never stored or logged). */
  readFullCard(token: string, cardId: string): Promise<FullCardData>;
  setPin(token: string, cardId: string, pin: string): Promise<void>;
  setFrozen(token: string, cardId: string, frozen: boolean): Promise<void>;
  billingAddress(token: string, accountId: string): Promise<string | null>;

  /** Balance of the card's funding source (USDC units). */
  fundingBalance(token: string, accountId: string, fundingSourceId: string): Promise<bigint>;
  /** Simulated funding (sandbox): raises or lowers the card balance. */
  deposit(token: string, fundingSourceId: string, units: bigint): Promise<void>;
  withdraw(token: string, fundingSourceId: string, units: bigint): Promise<void>;

  /** Simulated payment or refund on the card network (authorization + settlement). */
  charge(token: string, kind: 'purchase' | 'refund', units: bigint, card: FullCardData): Promise<ChargeResult>;
}

/** Provider error with an HTTP status (0 = unreachable) and its own code. */
export class CardProviderError extends Error {
  constructor(
    public status: number,
    public code: string | null,
    message?: string,
    /** true if the request may have been processed (timeout): the outcome is unknown. */
    public uncertain = false,
  ) {
    super(message ?? `Card provider error ${status}${code ? ` ${code}` : ''}`);
  }
}
