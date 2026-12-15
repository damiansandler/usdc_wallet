import 'server-only';
import { formatUnits, verifyMessage, type Hex } from 'viem';
import { USDC_DECIMALS } from '@/lib/usdc';
import { withAdvisoryLock } from '@/server/db';
import { accessToken, CardError, guard, sealSession, UNAVAILABLE, type CardDeps, type CardUser } from './session';
import { getAccount, saveSession, updateAccount, type CardAccount } from './store';
import { CardProviderError } from './types';
import { refreshMirror, spendableUnits } from './payments';

/**
 * Creation and management of the virtual card (specs/004-virtual-card-immersve).
 * Login with the user's Privy wallet (SIWE) → identity verification on the
 * provider's screen → a single card per user → PIN, freeze, nickname, secure details.
 */

/** login_required: it already started (or has a card) but the provider session expired: sign the login again. */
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
  /** Link to the identity verification (new on every read; expires in about 5 minutes). */
  kycUrl: string | null;
  needsPhone: boolean;
  card: CardView | null;
  /** "Available to spend" = the wallet's USDC (mirror). null if the chain could not be read. */
  availableUsdc: string | null;
  /** off: mirror disabled; synced: the card has the same balance; pending: left for the next read. */
  mirror: 'off' | 'synced' | 'pending';
};

// Expected monthly spend declared to the provider (an Immersve requirement), in dollars.
const EXPECTED_MONTHLY_SPEND_USD = 500n;
const NICKNAME_MAX = 20;

const empty = (stage: CardStage): CardState => ({ stage, kycUrl: null, needsPhone: false, card: null, availableUsdc: null, mirror: 'off' });

// --------------------------------------------------------------------------- wallet login

export async function startLogin(user: CardUser, deps: CardDeps) {
  return guard(() => deps.provider.loginInit(user.walletAddress));
}

/**
 * Completes the login. The signature must come from the user's Privy wallet (the server's) over
 * a message that names that same wallet: this way nobody can tie another wallet's session to their account.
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

  // One funding source per user: under the lock and adopting an existing one (two tabs, or a cut
  // between creating it and saving it, do not leave orphaned funding sources).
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
  // The email and the expected spend are sent by `getCardState` (and retried on every read while missing).
  return getCardState(user, deps);
}

// --------------------------------------------------------------------------- estado

/** Where the user is in the signup, or their active card with the available balance (= their USDC). */
export async function getCardState(user: CardUser, deps: CardDeps): Promise<CardState> {
  const session = await guard(() => accessToken(user, deps));
  if (!session) {
    // No valid session: if they had already started (or have a card) they must sign the login again.
    const known = await getAccount(user.id);
    if (!known) return empty('not_started');
    return { ...empty('login_required'), card: known.cardId ? cardView(known) : null };
  }
  const { token, account } = session;

  if (account.cardId) {
    // Confirms the provider responds: if Immersve is down, the card is shown as unavailable.
    await guard(() => deps.provider.getCard(token, account.cardId!));
    const mirror = await refreshMirror(user, deps);
    let availableUsdc: string | null = null;
    try {
      // What can still be spent: on-chain USDC minus approved payments that have not been collected yet.
      availableUsdc = formatUnits(await spendableUnits(user, deps), USDC_DECIMALS);
    } catch {
      availableUsdc = null;
    }
    return { ...empty('active'), card: cardView((await getAccount(user.id)) ?? account), availableUsdc, mirror };
  }

  if (!account.fundingSourceId) return empty('login_required');
  const kyc = await guard(async () => {
    const info = await deps.provider.kycInfo(token, account.fundingSourceId!);
    // Immersve contact requirements: sent (or retried) while they are missing.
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

// --------------------------------------------------------------------------- create the card

/** Creates the user's only card. Repeating (double tap, retry) returns the same card. */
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
      // If a previous call created the card and was cut off before saving it, that one is adopted.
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
  // If Immersve does not respond nothing is saved: the user sees the error and the nickname stays the same.
  await guard(() => deps.provider.getCard(token, account.cardId));
  await updateAccount(user.id, { nickname }, deps.now());
  return getCardState(user, deps);
}

/** 4-digit PIN. We validate what we can here and the provider validates the rest. Never stored or logged. */
export async function setPin(user: CardUser, pin: string, deps: CardDeps): Promise<CardState> {
  const { token, account } = await requireCard(user, deps);
  if (!/^\d{4}$/.test(pin)) throw new CardError('invalid_pin', 'The PIN must be 4 digits');
  if (/^(\d)\1{3}$/.test(pin)) throw new CardError('invalid_pin', "The PIN can't be four equal digits");
  if (pin === account.cardLast4) throw new CardError('invalid_pin', "The PIN can't be the card's last 4 digits");
  try {
    await deps.provider.setPin(token, account.cardId, pin);
  } catch (e) {
    // The sandbox rejects a PIN that breaks its rules with 403 INVALID_PIN_FORMAT (not 400): it is a
    // problem with the chosen PIN, not a service outage.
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
  // Under the user's lock: two quick taps (freeze / unfreeze) do not leave the database and the
  // provider in different states, and a test payment never sees a half-changed value.
  await withAdvisoryLock(`card:${user.id}`, async () => {
    const { token, account } = await requireCard(user, deps);
    await guard(() => deps.provider.setFrozen(token, account.cardId, frozen));
    await updateAccount(user.id, { frozen }, deps.now());
  });
  return getCardState(user, deps);
}

/** One-time link with the card details; the browser opens it (our server never sees them). */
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
