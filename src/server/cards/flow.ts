import 'server-only';
import { formatUnits, verifyMessage, type Hex } from 'viem';
import { USDC_DECIMALS } from '@/lib/usdc';
import { withAdvisoryLock } from '@/server/db';
import { accessToken, CardError, guard, sealSession, UNAVAILABLE, type CardDeps, type CardUser } from './session';
import { getAccount, saveSession, updateAccount, type CardAccount } from './store';
import { CardProviderError } from './types';
import { refreshMirror, spendableUnits } from './payments';

/**
 * Alta y administración de la tarjeta virtual (specs/004-virtual-card-immersve).
 * Login con la wallet de Privy del usuario (SIWE) → verificación de identidad en la pantalla del
 * proveedor → una sola tarjeta por usuario → PIN, congelar, apodo, datos seguros.
 */

/** login_required: ya empezó (o tiene tarjeta) pero la sesión con el proveedor venció: firma el login otra vez. */
export type CardStage = 'not_started' | 'login_required' | 'kyc_required' | 'kyc_pending' | 'kyc_rejected' | 'ready' | 'active';

export type CardView = {
  last4: string;
  expiry: string;
  holderName: string | null;
  nickname: string | null;
  frozen: boolean;
  pinSet: boolean;
};

export type CardState = {
  stage: CardStage;
  /** Enlace a la verificación de identidad (nuevo en cada consulta; vence a los ~5 minutos). */
  kycUrl: string | null;
  needsPhone: boolean;
  card: CardView | null;
  /** "Available to spend" = USDC de la wallet (espejo). null si no se pudo leer la red. */
  availableUsdc: string | null;
  /** off: espejo apagado; synced: la tarjeta tiene el mismo saldo; pending: quedó para la próxima consulta. */
  mirror: 'off' | 'synced' | 'pending';
};

// Gasto mensual esperado que se declara al proveedor (requisito de Immersve), en dólares.
const EXPECTED_MONTHLY_SPEND_USD = 500n;
const NICKNAME_MAX = 20;

const empty = (stage: CardStage): CardState => ({ stage, kycUrl: null, needsPhone: false, card: null, availableUsdc: null, mirror: 'off' });

// --------------------------------------------------------------------------- login con la wallet

export async function startLogin(user: CardUser, deps: CardDeps) {
  return guard(() => deps.provider.loginInit(user.walletAddress));
}

/**
 * Completa el login. La firma tiene que ser de la wallet de Privy del usuario (la del servidor) sobre
 * un mensaje que nombra esa misma wallet: así nadie puede atar a su cuenta la sesión de otra wallet.
 */
export async function completeLogin(user: CardUser, input: { requestId: string; message: string; signature: string }, deps: CardDeps): Promise<CardState> {
  const { requestId, message, signature } = input;
  const namesWallet = message.toLowerCase().includes(user.walletAddress.toLowerCase());
  let valid = false;
  if (namesWallet && /^0x[0-9a-fA-F]+$/.test(signature)) {
    valid = await verifyMessage({ address: user.walletAddress, message, signature: signature as Hex }).catch(() => false);
  }
  if (!valid) throw new CardError('invalid_signature', 'The signature does not match your wallet');

  const session = await guard(() => deps.provider.loginComplete(requestId, signature));
  const now = deps.now();
  await saveSession({ userId: user.id, wallet: user.walletAddress, providerAccountId: session.accountId, now, ...sealSession(session, now) });

  // Un solo fondeo por usuario: bajo el lock y adoptando uno existente (dos pestañas, o un corte
  // entre crearlo y guardarlo, no dejan fondeos huérfanos).
  await withAdvisoryLock(`card:${user.id}`, () =>
    guard(async () => {
      const current = await getAccount(user.id);
      if (current?.fundingSourceId) return;
      const fundingSourceId =
        (await deps.provider.findFundingSource(session.accessToken, session.accountId)) ??
        (await deps.provider.createFundingSource(session.accessToken, session.accountId));
      await updateAccount(user.id, { fundingSourceId }, deps.now());
    }),
  );
  // El email y el gasto esperado los manda `getCardState` (y los reintenta en cada consulta si faltan).
  return getCardState(user, deps);
}

// --------------------------------------------------------------------------- estado

/** Dónde está el usuario en el alta, o su tarjeta activa con el saldo disponible (= su USDC). */
export async function getCardState(user: CardUser, deps: CardDeps): Promise<CardState> {
  const session = await guard(() => accessToken(user, deps));
  if (!session) {
    // Sin sesión vigente: si ya había empezado (o tiene tarjeta) tiene que volver a firmar el login.
    const known = await getAccount(user.id);
    if (!known) return empty('not_started');
    return { ...empty('login_required'), card: known.cardId ? cardView(known) : null };
  }
  const { token, account } = session;

  if (account.cardId) {
    // Confirma que el proveedor responde: si Immersve no está, la tarjeta se muestra como no disponible.
    await guard(() => deps.provider.getCard(token, account.cardId!));
    const mirror = await refreshMirror(user, deps);
    let availableUsdc: string | null = null;
    try {
      // Lo que todavía se puede gastar: el USDC on-chain menos los pagos aprobados que aún no se cobraron.
      availableUsdc = formatUnits(await spendableUnits(user, deps), USDC_DECIMALS);
    } catch {
      availableUsdc = null;
    }
    return { ...empty('active'), card: cardView((await getAccount(user.id)) ?? account), availableUsdc, mirror };
  }

  if (!account.fundingSourceId) return empty('login_required');
  const kyc = await guard(async () => {
    const info = await deps.provider.kycInfo(token, account.fundingSourceId!);
    // Requisitos de contacto de Immersve: se mandan (o se reintentan) mientras falten.
    if (info.needsEmail && user.email) await deps.provider.setContact(token, account.providerAccountId, { email: user.email });
    if (info.needsExpectedSpend) await deps.provider.setExpectedSpend(token, account.providerAccountId, EXPECTED_MONTHLY_SPEND_USD);
    return info;
  });
  const stage: CardStage = { required: 'kyc_required', pending: 'kyc_pending', rejected: 'kyc_rejected', approved: 'ready' }[kyc.kyc] as CardStage;
  return { ...empty(stage), kycUrl: kyc.kyc === 'required' || kyc.kyc === 'rejected' ? kyc.kycUrl : null, needsPhone: kyc.needsPhone };
}

function cardView(a: CardAccount): CardView {
  return { last4: a.cardLast4 ?? '', expiry: a.cardExpiry ?? '', holderName: a.holderName, nickname: a.nickname, frozen: a.frozen, pinSet: a.pinSetAt !== null };
}

// --------------------------------------------------------------------------- crear la tarjeta

/** Crea la única tarjeta del usuario. Repetir (doble toque, reintento) devuelve la misma tarjeta. */
export async function createCard(user: CardUser, input: { phone: string; nickname: string }, deps: CardDeps): Promise<CardState> {
  const nickname = parseNickname(input.nickname);
  const phone = String(input.phone ?? '').replace(/[\s()-]/g, '');

  await withAdvisoryLock(`card:${user.id}`, async () => {
    const session = await guard(() => accessToken(user, deps));
    if (!session) throw new CardError('login_required', 'Sign in to the card service again', 409);
    const { token, account } = session;
    if (account.cardId) return;
    if (!account.fundingSourceId) throw new CardError('login_required', 'Sign in to the card service again', 409);

    const kyc = await guard(() => deps.provider.kycInfo(token, account.fundingSourceId!));
    if (kyc.kyc !== 'approved') throw new CardError('kyc_not_approved', 'Your identity is not verified yet', 409);
    if (phone || kyc.needsPhone) {
      if (!/^\+[1-9]\d{7,14}$/.test(phone)) throw new CardError('invalid_phone', 'Enter your mobile number with country code, e.g. +1 555 123 4567');
    }

    await guard(async () => {
      if (phone) await deps.provider.setContact(token, account.providerAccountId, { phone });
      // Si una llamada anterior creó la tarjeta y se cortó antes de guardarla, se adopta esa.
      const existing = await deps.provider.listCards(token, account.providerAccountId);
      const cardId = existing[0] ?? (await deps.provider.createCard(token, account.fundingSourceId!));
      const card = await deps.provider.getCard(token, cardId);
      await updateAccount(
        user.id,
        { cardId, cardLast4: card.last4, cardExpiry: card.expiry, holderName: card.holderName, nickname, frozen: card.blocked },
        deps.now(),
      );
    });
  });
  return getCardState(user, deps);
}

// --------------------------------------------------------------------------- administrar

async function requireCard(user: CardUser, deps: CardDeps) {
  const session = await guard(() => accessToken(user, deps));
  if (!session) throw new CardError('login_required', 'Sign in to the card service again', 409);
  if (!session.account.cardId) throw new CardError('no_card', "You don't have a card yet", 409);
  return session as { token: string; account: CardAccount & { cardId: string } };
}

export async function setNickname(user: CardUser, raw: string, deps: CardDeps): Promise<CardState> {
  const nickname = parseNickname(raw);
  const { token, account } = await requireCard(user, deps);
  // Si Immersve no responde no se guarda nada: el usuario ve el error y el apodo sigue igual.
  await guard(() => deps.provider.getCard(token, account.cardId));
  await updateAccount(user.id, { nickname }, deps.now());
  return getCardState(user, deps);
}

/** PIN de 4 dígitos. Se valida lo que podemos acá y el resto lo valida el proveedor. Nunca se guarda ni se registra. */
export async function setPin(user: CardUser, pin: string, deps: CardDeps): Promise<CardState> {
  const { token, account } = await requireCard(user, deps);
  if (!/^\d{4}$/.test(pin)) throw new CardError('invalid_pin', 'The PIN must be 4 digits');
  if (/^(\d)\1{3}$/.test(pin)) throw new CardError('invalid_pin', "The PIN can't be four equal digits");
  if (pin === account.cardLast4) throw new CardError('invalid_pin', "The PIN can't be the card's last 4 digits");
  try {
    await deps.provider.setPin(token, account.cardId, pin);
  } catch (e) {
    // El sandbox rechaza un PIN que rompe sus reglas con 403 INVALID_PIN_FORMAT (no con 400): es un
    // problema del PIN elegido, no un servicio caído.
    if (e instanceof CardProviderError && (e.status === 400 || e.code === 'INVALID_PIN_FORMAT')) {
      throw new CardError('invalid_pin', "This PIN isn't allowed. Try a different one: avoid your birth date, your phone number's digits and the card's last 4 digits");
    }
    if (e instanceof CardProviderError) throw new CardError('card_unavailable', UNAVAILABLE, 503);
    throw e;
  }
  await updateAccount(user.id, { pinSetAt: deps.now() }, deps.now());
  return getCardState(user, deps);
}

export async function setFrozen(user: CardUser, frozen: boolean, deps: CardDeps): Promise<CardState> {
  // Bajo el lock del usuario: dos toques seguidos (congelar / descongelar) no dejan la base y el
  // proveedor en estados distintos, y un pago de prueba nunca ve un valor a medio cambiar.
  await withAdvisoryLock(`card:${user.id}`, async () => {
    const { token, account } = await requireCard(user, deps);
    await guard(() => deps.provider.setFrozen(token, account.cardId, frozen));
    await updateAccount(user.id, { frozen }, deps.now());
  });
  return getCardState(user, deps);
}

/** Enlace de un solo uso con los datos de la tarjeta; lo abre el navegador (nuestro servidor no los ve). */
export async function detailsUrl(user: CardUser, deps: CardDeps): Promise<string> {
  const { token, account } = await requireCard(user, deps);
  return guard(() => deps.provider.secureDetailsUrl(token, account.cardId));
}

export async function billingAddress(user: CardUser, deps: CardDeps): Promise<string | null> {
  const { token, account } = await requireCard(user, deps);
  return guard(() => deps.provider.billingAddress(token, account.providerAccountId));
}

function parseNickname(raw: string): string | null {
  const v = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (v.length > NICKNAME_MAX) throw new CardError('invalid_nickname', `The nickname can have up to ${NICKNAME_MAX} characters`);
  return v || null;
}
