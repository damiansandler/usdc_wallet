/**
 * Tarjeta virtual (specs/004-virtual-card-immersve): alta y administración, con Immersve falso
 * (tests/cards.fakes.ts) y la base de tests real. Las firmas de login son reales (claves locales).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { query } from '@/server/db';
import {
  billingAddress,
  completeLogin,
  createCard,
  detailsUrl,
  getCardState,
  setFrozen,
  setNickname,
  setPin,
  startLogin,
} from '@/server/cards/flow';
import { CardError, type CardDeps } from '@/server/cards/session';
import { fakeChain, fakeProvider, newUser } from './cards.fakes';
import { fakeClock } from './helpers';

vi.stubEnv('CARD_TOKEN_ENCRYPTION_KEY', 'b'.repeat(64));

function setup() {
  const clock = fakeClock(Date.now());
  const { provider, state } = fakeProvider(clock);
  const { chain, deps: chainDeps } = fakeChain();
  const deps: CardDeps = { provider, chain: chainDeps, mirrorEnabled: () => false, authorizationTtlSeconds: 900, now: clock.now };
  const u = newUser();
  chain.set(u.user.walletAddress, 42_500_000n);
  return { clock, state, chain, deps, ...u };
}

async function login(s: ReturnType<typeof setup>) {
  const { requestId, message } = await startLogin(s.user, s.deps);
  const signature = await s.account.signMessage({ message });
  return completeLogin(s.user, { requestId, message, signature }, s.deps);
}

async function approvedWithCard(s: ReturnType<typeof setup>, opts: { nickname?: string } = {}) {
  await login(s);
  s.state.kyc = 'approved';
  return createCard(s.user, { phone: '+64211234567', nickname: opts.nickname ?? '' }, s.deps);
}

let s: ReturnType<typeof setup>;
beforeEach(() => {
  s = setup();
});

describe('sign in to the card provider with the wallet (criterion 2)', () => {
  it('starts with no card and asks for a login signature', async () => {
    expect((await getCardState(s.user, s.deps)).stage).toBe('not_started');
    const { message } = await startLogin(s.user, s.deps);
    expect(message).toContain(s.user.walletAddress);
  });

  it('stores the session sealed, creates the funding source and sends email and expected spend', async () => {
    const state = await login(s);
    expect(state.stage).toBe('kyc_required');
    expect(s.state.contact.email).toBe('juan@example.com');
    expect(s.state.expectedSpend).toBe(500n);
    const [row] = await query<Record<string, string>>(`SELECT * FROM card_accounts WHERE user_id = $1`, [s.user.id]);
    expect(row.funding_source_id).toBe('fs_1');
    expect(row.refresh_token_sealed).not.toMatch(/^r_/);
    expect(JSON.stringify(row)).not.toMatch(/"r_[0-9a-f-]{36}"/);
  });

  it('rejects a signature from another wallet or a message for another address', async () => {
    const { requestId, message } = await startLogin(s.user, s.deps);
    const other = newUser('other@example.com');
    const badSig = await other.account.signMessage({ message });
    await expect(completeLogin(s.user, { requestId, message, signature: badSig }, s.deps)).rejects.toMatchObject({ code: 'invalid_signature' });
    const otherMessage = message.replace(s.user.walletAddress, other.user.walletAddress);
    const sig = await other.account.signMessage({ message: otherMessage });
    await expect(completeLogin(s.user, { requestId, message: otherMessage, signature: sig }, s.deps)).rejects.toMatchObject({ code: 'invalid_signature' });
    expect((await getCardState(s.user, s.deps)).stage).toBe('not_started');
  });
});

describe('interrupted login (criteria 2, 4)', () => {
  it('creates a single funding source even with two logins at once', async () => {
    const a = await startLogin(s.user, s.deps);
    const b = await startLogin(s.user, s.deps);
    await Promise.all([a, b].map(async (l) => completeLogin(s.user, { ...l, signature: await s.account.signMessage({ message: l.message }) }, s.deps)));
    expect(s.state.fundingSources).toEqual(['fs_1']);
  });

  it('adopts the funding source created before a crash instead of creating another', async () => {
    s.state.fundingSources.push('fs_1'); // creado en Immersve, pero el servidor se cayó antes de guardarlo
    await login(s);
    expect(s.state.fundingSources).toEqual(['fs_1']);
    const [row] = await query<{ funding_source_id: string }>(`SELECT funding_source_id FROM card_accounts WHERE user_id = $1`, [s.user.id]);
    expect(row.funding_source_id).toBe('fs_1');
  });

  it('sends the missing contact requirements on the next read if the login was cut halfway', async () => {
    s.state.failOnce.add('setExpectedSpend');
    await expect(login(s)).rejects.toMatchObject({ code: 'card_unavailable' });
    expect(s.state.expectedSpend).toBeNull();
    expect((await getCardState(s.user, s.deps)).stage).toBe('kyc_required');
    expect(s.state.expectedSpend).toBe(500n);
    s.state.kyc = 'approved';
    expect((await createCard(s.user, { phone: '+64211234567', nickname: '' }, s.deps)).stage).toBe('active');
  });
});

describe('identity verification (criteria 2, 3)', () => {
  it('always offers a fresh verification link while KYC is required', async () => {
    await login(s);
    const a = await getCardState(s.user, s.deps);
    const b = await getCardState(s.user, s.deps);
    expect(a.kycUrl).toMatch(/^https:\/\/verify\.test\.immersve\.com\//);
    expect(b.kycUrl).not.toBe(a.kycUrl);
  });

  it('maps pending, rejected and approved', async () => {
    await login(s);
    s.state.kyc = 'pending';
    expect(await getCardState(s.user, s.deps)).toMatchObject({ stage: 'kyc_pending', kycUrl: null });
    s.state.kyc = 'rejected';
    const rejected = await getCardState(s.user, s.deps);
    expect(rejected.stage).toBe('kyc_rejected');
    expect(rejected.kycUrl).toBeTruthy();
    s.state.kyc = 'approved';
    expect(await getCardState(s.user, s.deps)).toMatchObject({ stage: 'ready', needsPhone: true, card: null });
  });
});

describe('create the card (criteria 2, 4, 13, 17)', () => {
  it('refuses before the identity is approved', async () => {
    await login(s);
    await expect(createCard(s.user, { phone: '+64211234567', nickname: '' }, s.deps)).rejects.toMatchObject({ code: 'kyc_not_approved', httpStatus: 409 });
    expect(s.state.cards).toHaveLength(0);
  });

  it('requires a valid mobile number when the provider asks for one', async () => {
    await login(s);
    s.state.kyc = 'approved';
    await expect(createCard(s.user, { phone: '12345', nickname: '' }, s.deps)).rejects.toMatchObject({ code: 'invalid_phone' });
    await expect(createCard(s.user, { phone: '', nickname: '' }, s.deps)).rejects.toMatchObject({ code: 'invalid_phone' });
  });

  it('creates one active card with the nickname, and repeating returns the same card', async () => {
    const state = await approvedWithCard(s, { nickname: '  Online ' });
    expect(state).toMatchObject({ stage: 'active', card: { last4: '3768', expiry: '10/31', holderName: 'JUAN PEREZ', nickname: 'Online', frozen: false, pinSet: false } });
    expect(s.state.contact.phone).toBe('+64211234567');
    const again = await createCard(s.user, { phone: '+64211234567', nickname: 'Other' }, s.deps);
    expect(again.card?.nickname).toBe('Online');
    expect(s.state.cards).toHaveLength(1);
  });

  it('creates only one card when two requests arrive at once', async () => {
    await login(s);
    s.state.kyc = 'approved';
    await Promise.all([1, 2, 3].map(() => createCard(s.user, { phone: '+64211234567', nickname: '' }, s.deps).catch(() => null)));
    expect(s.state.cards).toHaveLength(1);
  });

  it('adopts a card the provider already has (crash after creating it) instead of creating a second one', async () => {
    await login(s);
    s.state.kyc = 'approved';
    const orphan = `card_orphan_${s.user.id}`;
    s.state.cards.push(orphan);
    const state = await createCard(s.user, { phone: '+64211234567', nickname: '' }, s.deps);
    expect(state.stage).toBe('active');
    expect(s.state.cards).toEqual([orphan]);
  });

  it('resumes where the user left off (criterion 4)', async () => {
    await login(s);
    expect((await getCardState(s.user, s.deps)).stage).toBe('kyc_required');
    // Volver a firmar el login no crea otra cuenta ni pierde la tarjeta.
    s.state.kyc = 'approved';
    await createCard(s.user, { phone: '+64211234567', nickname: '' }, s.deps);
    await login(s);
    expect((await getCardState(s.user, s.deps)).stage).toBe('active');
    expect(s.state.cards).toHaveLength(1);
    expect((await query(`SELECT 1 FROM card_accounts WHERE user_id = $1`, [s.user.id])).length).toBe(1);
  });
});

describe('session renewal', () => {
  it('renews an expired access token once, even with concurrent reads', async () => {
    await approvedWithCard(s);
    s.clock.advance(25 * 60 * 1000);
    await Promise.all([getCardState(s.user, s.deps), getCardState(s.user, s.deps), getCardState(s.user, s.deps)]);
    expect(s.state.refreshCalls).toBe(1);
    s.clock.advance(25 * 60 * 1000);
    await getCardState(s.user, s.deps);
    expect(s.state.refreshCalls).toBe(2);
  });

  it('asks to sign in again (keeping the card visible) when the refresh token no longer works', async () => {
    await approvedWithCard(s);
    s.clock.advance(25 * 60 * 1000);
    s.state.usedRefresh = { has: () => true, add: () => undefined } as unknown as Set<string>;
    expect(await getCardState(s.user, s.deps)).toMatchObject({ stage: 'login_required', card: { last4: '3768' } });
    // Al firmar de nuevo, la misma tarjeta vuelve a estar activa.
    s.state.usedRefresh = new Set();
    expect((await login(s)).stage).toBe('active');
  });
});

describe('manage the card (criteria 7, 8, 9, 17)', () => {
  it('edits the nickname (max 20 characters)', async () => {
    await approvedWithCard(s);
    expect((await setNickname(s.user, 'Groceries', s.deps)).card?.nickname).toBe('Groceries');
    await expect(setNickname(s.user, 'x'.repeat(21), s.deps)).rejects.toMatchObject({ code: 'invalid_nickname' });
    expect((await setNickname(s.user, '', s.deps)).card?.nickname).toBeNull();
  });

  it('applies the PIN rules, explains a refusal and never stores the PIN', async () => {
    await approvedWithCard(s);
    await expect(setPin(s.user, '12a4', s.deps)).rejects.toMatchObject({ code: 'invalid_pin' });
    await expect(setPin(s.user, '1111', s.deps)).rejects.toMatchObject({ code: 'invalid_pin' });
    await expect(setPin(s.user, '3768', s.deps)).rejects.toMatchObject({ code: 'invalid_pin' });
    const refused = (await setPin(s.user, '1963', s.deps).catch((e: unknown) => e)) as CardError;
    expect(refused.code).toBe('invalid_pin');
    expect(refused.message).toMatch(/birth|phone/i);
    // El sandbox real rechaza con 403 INVALID_PIN_FORMAT: es un PIN no permitido, no un servicio caído.
    const formatRefused = (await setPin(s.user, '4826', s.deps).catch((e: unknown) => e)) as CardError;
    expect(formatRefused.code).toBe('invalid_pin');
    expect(formatRefused.httpStatus).toBe(400);
    expect(s.state.pins).toEqual([]);
    expect((await setPin(s.user, '2580', s.deps)).card?.pinSet).toBe(true);
    expect(s.state.pins).toEqual(['2580']);
    const [row] = await query(`SELECT * FROM card_accounts WHERE user_id = $1`, [s.user.id]);
    expect(JSON.stringify(row)).not.toContain('2580');
  });

  it('quick freeze / unfreeze taps leave the app and the provider in the same state', async () => {
    await approvedWithCard(s);
    await Promise.all([setFrozen(s.user, true, s.deps), setFrozen(s.user, false, s.deps), setFrozen(s.user, true, s.deps)]);
    const [row] = await query<{ frozen: boolean }>(`SELECT frozen FROM card_accounts WHERE user_id = $1`, [s.user.id]);
    expect(row.frozen).toBe(s.state.blocked);
  });

  it('freezes and unfreezes', async () => {
    await approvedWithCard(s);
    expect((await setFrozen(s.user, true, s.deps)).card?.frozen).toBe(true);
    expect(s.state.blocked).toBe(true);
    expect((await setFrozen(s.user, false, s.deps)).card?.frozen).toBe(false);
    expect(s.state.blocked).toBe(false);
  });

  it('returns a one-time details link and the billing address', async () => {
    await approvedWithCard(s);
    expect(await detailsUrl(s.user, s.deps)).toMatch(/^https:\/\/test-sec\.immersve\.com\//);
    expect(await billingAddress(s.user, s.deps)).toBe('12 Queen Street, Auckland, 1010, NZ');
  });

  it('refuses card actions when there is no card', async () => {
    await login(s);
    await expect(setPin(s.user, '2580', s.deps)).rejects.toMatchObject({ code: 'no_card', httpStatus: 409 });
    await expect(detailsUrl(s.user, s.deps)).rejects.toMatchObject({ code: 'no_card' });
  });
});

describe('provider down (criterion 14)', () => {
  it('every card action answers card_unavailable and the frozen flag does not change', async () => {
    await approvedWithCard(s);
    s.state.down = true;
    for (const action of [
      () => setPin(s.user, '2580', s.deps),
      () => setFrozen(s.user, true, s.deps),
      () => detailsUrl(s.user, s.deps),
      () => billingAddress(s.user, s.deps),
      () => startLogin(s.user, s.deps),
    ]) {
      await expect(action()).rejects.toMatchObject({ code: 'card_unavailable', httpStatus: 503, message: expect.stringContaining('Nothing was charged or moved') });
    }
    const [row] = await query<{ frozen: boolean; pin_set_at: Date | null }>(`SELECT frozen, pin_set_at FROM card_accounts WHERE user_id = $1`, [s.user.id]);
    expect(row).toEqual({ frozen: false, pin_set_at: null });
  });

  it('a login cannot be completed while the provider is down', async () => {
    const { requestId, message } = await startLogin(s.user, s.deps);
    s.state.down = true;
    await expect(completeLogin(s.user, { requestId, message, signature: await s.account.signMessage({ message }) }, s.deps)).rejects.toMatchObject({ code: 'card_unavailable' });
    s.state.down = false;
    expect((await getCardState(s.user, s.deps)).stage).toBe('not_started');
  });

  it('answers card_unavailable and changes nothing', async () => {
    await login(s);
    s.state.kyc = 'approved';
    s.state.down = true;
    await expect(getCardState(s.user, s.deps)).rejects.toMatchObject({ code: 'card_unavailable', httpStatus: 503 });
    await expect(createCard(s.user, { phone: '+64211234567', nickname: '' }, s.deps)).rejects.toMatchObject({ code: 'card_unavailable' });
    expect(s.state.cards).toHaveLength(0);
  });
});
