/**
 * Fake Immersve and fake network for the card tests. They mimic what was observed in the sandbox
 * (docs/providers/immersve.md): signed login, KYC, card, simulated funding and simulated payments.
 */
import { randomUUID } from 'node:crypto';
import { keccak256, toHex, type Address, type Hash, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import type { CardDeps } from '@/server/cards/session';
import { CardProviderError, type CardProvider, type FullCardData, type KycStatus } from '@/server/cards/types';
import type { TransferAuthorization } from '@/server/withdrawals/deposit';

export const TREASURY: Address = '0x64Aa32E78CaAa86B6154dB5895C6465c38CFeDD5';

/** An unsigned JWT with `exp` (only so the server can read the expiry). */
export function jwt(expSeconds: number) {
  const b = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b({ alg: 'none' })}.${b({ exp: expSeconds, jti: randomUUID() })}.sig`;
}

export function fakeProvider(clock: { now: () => number }) {
  const state = {
    down: false,
    kyc: 'required' as KycStatus,
    needsPhone: true,
    balance: 0n,
    blocked: false,
    pins: [] as string[],
    contact: {} as { email?: string; phone?: string },
    expectedSpend: null as bigint | null,
    cards: [] as string[],
    charges: [] as { kind: 'purchase' | 'refund'; units: bigint; card: FullCardData }[],
    deposits: [] as bigint[],
    withdrawals: [] as bigint[],
    refreshCalls: 0,
    usedRefresh: new Set<string>(),
    declineNext: null as string | null,
    loginRequests: new Map<string, string>(),
    /** Error to throw on the next call to `charge` (simulates an outage). */
    failNextCharge: false,
    /** Methods that fail once (simulates an outage in the middle of login). */
    failOnce: new Set<string>(),
    fundingSources: [] as string[],
  };
  const pan = '5288540000003768';
  const check = (method?: string) => {
    if (state.down) throw new CardProviderError(0, null);
    if (method && state.failOnce.delete(method)) throw new CardProviderError(0, null);
  };
  const session = () => ({ accessToken: jwt(Math.floor(clock.now() / 1000) + 20 * 60), refreshToken: `r_${randomUUID()}` });

  const provider: CardProvider = {
    async loginInit(address) {
      check();
      const requestId = randomUUID();
      const message = `localhost wants you to sign in with your Ethereum account:\n${address}\n\nNonce: ${requestId}`;
      state.loginRequests.set(requestId, message);
      return { requestId, message };
    },
    async loginComplete(requestId) {
      check();
      if (!state.loginRequests.has(requestId)) throw new CardProviderError(403, 'FORBIDDEN');
      return { ...session(), accountId: 'acct_1' };
    },
    async refresh(refreshToken) {
      check();
      state.refreshCalls++;
      if (state.usedRefresh.has(refreshToken)) throw new CardProviderError(403, 'INVALID_REFRESH_TOKEN');
      state.usedRefresh.add(refreshToken);
      return session();
    },
    async createFundingSource() {
      check('createFundingSource');
      const id = `fs_${state.fundingSources.length + 1}`;
      state.fundingSources.push(id);
      return id;
    },
    async findFundingSource() {
      check();
      return state.fundingSources[0] ?? null;
    },
    async kycInfo() {
      check();
      return {
        kyc: state.kyc,
        kycUrl: state.kyc === 'required' || state.kyc === 'rejected' ? `https://verify.test.immersve.com/kyc/session/s1?code=${randomUUID()}` : null,
        needsPhone: state.needsPhone,
        needsEmail: !state.contact.email,
        needsExpectedSpend: state.expectedSpend === null,
      };
    },
    async setContact(_t, _a, contact) {
      check();
      Object.assign(state.contact, contact);
      if (contact.phone) state.needsPhone = false;
    },
    async setExpectedSpend(_t, _a, usd) {
      check('setExpectedSpend');
      state.expectedSpend = usd;
    },
    async createCard() {
      check();
      if (state.kyc !== 'approved') throw new CardProviderError(403, 'KYC_REQUIRED');
      const id = `card_${randomUUID()}`;
      state.cards.push(id);
      return id;
    },
    async listCards() {
      check();
      return [...state.cards];
    },
    async getCard(_t, id) {
      check();
      return { id, last4: '3768', expiry: '10/31', holderName: 'JUAN PEREZ', blocked: state.blocked, active: true };
    },
    async secureDetailsUrl() {
      check();
      return `https://test-sec.immersve.com/api/cards/secure?tokenId=${randomUUID()}`;
    },
    async readFullCard() {
      check('readFullCard');
      return { pan, expiryYYYYMM: '203110', cvv: '417' };
    },
    async setPin(_t, _c, pin) {
      check();
      if (pin === '1963') throw new CardProviderError(400, 'INVALID_REQUEST_INPUT');
      // What the real sandbox answers to a PIN that breaks its rules (seen on 2026-11-15).
      if (pin === '4826') throw new CardProviderError(403, 'INVALID_PIN_FORMAT');
      state.pins.push(pin);
    },
    async setFrozen(_t, _c, frozen) {
      check();
      state.blocked = frozen;
    },
    async billingAddress() {
      check();
      return '12 Queen Street, Auckland, 1010, NZ';
    },
    async fundingBalance() {
      check();
      return state.balance;
    },
    async deposit(_t, _f, units) {
      check();
      state.deposits.push(units);
      state.balance += units;
    },
    async withdraw(_t, _f, units) {
      check();
      if (units > state.balance) throw new CardProviderError(400, 'INSUFFICIENT_FUNDS');
      state.withdrawals.push(units);
      state.balance -= units;
    },
    async charge(_t, kind, units, card) {
      check();
      if (state.failNextCharge) {
        state.failNextCharge = false;
        throw new CardProviderError(0, null);
      }
      state.charges.push({ kind, units, card });
      if (kind === 'purchase') {
        if (state.declineNext) {
          const reason = state.declineNext;
          state.declineNext = null;
          return { approved: false, reason };
        }
        if (state.blocked) return { approved: false, reason: 'Card frozen' };
        if (units > state.balance) return { approved: false, reason: 'Insufficient funds' };
        state.balance -= units;
      } else state.balance += units;
      return { approved: true, reference: String(state.charges.length) };
    },
  };
  return { provider, state };
}

/** Fake network: on-chain USDC balances, treasury sends and EIP-3009 authorizations. */
export function fakeChain() {
  const chain = {
    balances: new Map<string, bigint>(),
    txs: new Map<Hash, 'pending' | 'confirmed' | 'reverted' | 'not_found'>(),
    /** What happens to the next transactions: they confirm on their own or stay pending. */
    autoConfirm: true,
    gasOk: true,
    usedNonces: new Set<Hex>(),
    submitted: [] as TransferAuthorization[],
    sent: [] as { to: Address; amount: bigint }[],
    mode: 'broadcast' as 'broadcast' | 'prepare_rejected',
    /** Broadcast attempts (including those that fail while preparing). */
    attempts: 0,
    /** Treasury sends: normal, or rejected by the node on validation (with a hash). */
    sendMode: 'ok' as 'ok' | 'rejected_deterministic',
    balanceOf(a: string) {
      return chain.balances.get(a.toLowerCase()) ?? 0n;
    },
    set(a: string, v: bigint) {
      chain.balances.set(a.toLowerCase(), v);
    },
    move(from: string, to: string, v: bigint) {
      chain.set(from, chain.balanceOf(from) - v);
      chain.set(to, chain.balanceOf(to) + v);
    },
  };
  const deps: CardDeps['chain'] = {
    async usdcBalanceOf(a) {
      return chain.balanceOf(a);
    },
    async submitAuthorization(auth, signature, onSigned) {
      chain.attempts++;
      if (chain.mode === 'prepare_rejected') return { state: 'rejected', hash: null, error: 'prepare failed' };
      const hash = keccak256(toHex(`${auth.nonce}${signature}`));
      await onSigned(hash);
      chain.submitted.push(auth);
      if (chain.autoConfirm) {
        chain.usedNonces.add(auth.nonce);
        chain.move(auth.from, auth.to, BigInt(auth.value));
        chain.txs.set(hash, 'confirmed');
      } else chain.txs.set(hash, 'pending');
      return { state: 'broadcast', hash };
    },
    async sendUsdc(to, amount, onSigned) {
      const hash = keccak256(toHex(`send-${randomUUID()}`));
      await onSigned(hash);
      if (chain.sendMode === 'rejected_deterministic') {
        chain.sendMode = 'ok';
        return { state: 'rejected', hash, error: 'insufficient funds for gas * price + value' };
      }
      chain.sent.push({ to, amount });
      if (chain.autoConfirm) {
        chain.move(TREASURY, to, amount);
        chain.txs.set(hash, 'confirmed');
      } else chain.txs.set(hash, 'pending');
      return { state: 'broadcast', hash };
    },
    async txStatus(hash) {
      return chain.txs.get(hash) ?? 'not_found';
    },
    async authorizationUsed(_a, nonce) {
      return chain.usedNonces.has(nonce);
    },
    treasuryAddress: () => TREASURY,
    async treasuryHasGas() {
      return chain.gasOk;
    },
  };
  return { chain, deps };
}

export function newUser(email = 'juan@example.com') {
  const key = generatePrivateKey();
  const account = privateKeyToAccount(key);
  return { key, account, user: { id: `did:privy:${randomUUID()}`, email, walletAddress: account.address } };
}
