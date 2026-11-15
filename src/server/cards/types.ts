/**
 * Contrato del proveedor de tarjetas (specs/004-virtual-card-immersve). El resto de la app usa solo
 * estos tipos: los nombres y formatos de Immersve viven en `cards/immersve/`.
 * Todos los montos son `bigint`: USDC en unidades de 6 decimales.
 */

export type KycStatus = 'required' | 'pending' | 'approved' | 'rejected';

export type ProviderSession = { accessToken: string; refreshToken: string; accountId: string };

export type KycInfo = {
  kyc: KycStatus;
  /** Enlace a la pantalla de verificación del proveedor (vence a los ~5 minutos). */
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

/** Datos completos de la tarjeta. Solo existen en memoria, para el simulador de pagos (sandbox). */
export type FullCardData = { pan: string; expiryYYYYMM: string; cvv: string };

export type ChargeResult = { approved: true; reference: string | null } | { approved: false; reason: string };

export interface CardProvider {
  /** Inicia el login con la wallet: devuelve el mensaje que la wallet tiene que firmar. */
  loginInit(walletAddress: string): Promise<{ requestId: string; message: string }>;
  loginComplete(requestId: string, signature: string): Promise<ProviderSession>;
  /** Renueva la sesión. El refresh token es de un solo uso: siempre se guarda el nuevo. */
  refresh(refreshToken: string): Promise<{ accessToken: string; refreshToken: string }>;

  createFundingSource(token: string, accountId: string): Promise<string>;
  /** Fondeo ya creado para este titular en nuestro canal (para no crear un segundo tras un corte). */
  findFundingSource(token: string, accountId: string): Promise<string | null>;
  kycInfo(token: string, fundingSourceId: string): Promise<KycInfo>;
  setContact(token: string, accountId: string, contact: { email?: string; phone?: string }): Promise<void>;
  /** Gasto mensual esperado en dólares enteros (requisito de Immersve). */
  setExpectedSpend(token: string, accountId: string, usd: bigint): Promise<void>;

  createCard(token: string, fundingSourceId: string): Promise<string>;
  /** Tarjetas que el titular ya tiene en el proveedor (para no crear una segunda tras un corte). */
  listCards(token: string, accountId: string): Promise<string[]>;
  getCard(token: string, cardId: string): Promise<ProviderCard>;
  /** Enlace de un solo uso (~60 s) con los datos de la tarjeta, para que lo abra el navegador. */
  secureDetailsUrl(token: string, cardId: string): Promise<string>;
  /** Solo para el simulador de pagos del sandbox: lee los datos completos (nunca se guardan ni registran). */
  readFullCard(token: string, cardId: string): Promise<FullCardData>;
  setPin(token: string, cardId: string, pin: string): Promise<void>;
  setFrozen(token: string, cardId: string, frozen: boolean): Promise<void>;
  billingAddress(token: string, accountId: string): Promise<string | null>;

  /** Saldo del fondeo de la tarjeta (unidades USDC). */
  fundingBalance(token: string, accountId: string, fundingSourceId: string): Promise<bigint>;
  /** Fondeo simulado (sandbox): sube o baja el saldo de la tarjeta. */
  deposit(token: string, fundingSourceId: string, units: bigint): Promise<void>;
  withdraw(token: string, fundingSourceId: string, units: bigint): Promise<void>;

  /** Pago o devolución simulados en la red de tarjetas (autorización + liquidación). */
  charge(token: string, kind: 'purchase' | 'refund', units: bigint, card: FullCardData): Promise<ChargeResult>;
}

/** Error del proveedor con estado HTTP (0 = inalcanzable) y código propio. */
export class CardProviderError extends Error {
  constructor(
    public status: number,
    public code: string | null,
    message?: string,
    /** true si el pedido pudo haberse procesado (timeout): el resultado es desconocido. */
    public uncertain = false,
  ) {
    super(message ?? `Card provider error ${status}${code ? ` ${code}` : ''}`);
  }
}
