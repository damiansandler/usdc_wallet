/**
 * Flujo de retiro de punta a punta con el simulador de Mural, una base SQLite en memoria
 * y una "red" falsa. Las firmas EIP-3009 son reales (claves locales de viem).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { keccak256, toHex, type Hash, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { readSimConfig } from '@/server/offramp/mural/simulated/config';
import { SimulatedMuralProvider } from '@/server/offramp/mural/simulated/provider';
import { MemorySimStore } from '@/server/offramp/mural/simulated/store';
import type { SendResult } from '@/server/treasury';
import { isValidAuthorizationSignature, typedDataFor, type TransferAuthorization } from '@/server/withdrawals/deposit';
import { advanceWithdrawal, recipientFromHolder, startWithdrawal, submitDeposit, WithdrawalError, type WithdrawalDeps } from '@/server/withdrawals/flow';
import { getWithdrawal } from '@/server/withdrawals/store';
import { fakeClock } from './helpers';

const DELAY = 1_000;
const DEPOSIT_ADDRESS = '0x64Aa32E78CaAa86B6154dB5895C6465c38CFeDD5';

function setup(opts: { env?: Record<string, string>; pendingIsSuccess?: boolean; onchainBalance?: bigint } = {}) {
  const clock = fakeClock(Date.now());
  const userKey = generatePrivateKey();
  const userAccount = privateKeyToAccount(userKey);
  const provider = new SimulatedMuralProvider(
    new MemorySimStore(),
    readSimConfig({ SIM_PENDING_DELAY_MS: String(DELAY), SIM_DEPOSIT_ADDRESS: DEPOSIT_ADDRESS, ...opts.env }),
    { now: clock.now },
  );
  const chain = {
    txState: 'confirmed' as 'confirmed' | 'reverted' | 'pending' | 'not_found',
    /** The network's answer when the deposit is sent: an error, before or after the transaction is signed. */
    rejection: null as { signed: boolean; error: string } | null,
    /** Whether the USDC contract already used the deposit's authorization. */
    nonceUsed: false as boolean | 'error',
    submitted: [] as { auth: TransferAuthorization; signature: Hex }[],
    async usdcBalanceOf() {
      return opts.onchainBalance ?? 50_000_000n;
    },
    async submitAuthorization(auth: TransferAuthorization, signature: Hex, onSigned: (h: Hash) => void | Promise<void>): Promise<SendResult> {
      if (chain.rejection && !chain.rejection.signed) return { state: 'rejected', hash: null, error: chain.rejection.error };
      chain.submitted.push({ auth, signature });
      const hash = keccak256(toHex(`${auth.nonce}${signature}`));
      await onSigned(hash);
      if (chain.rejection) return { state: 'rejected', hash, error: chain.rejection.error };
      return { state: 'broadcast', hash };
    },
    async authorizationUsed() {
      if (chain.nonceUsed === 'error') throw new Error('RPC down');
      return chain.nonceUsed;
    },
    async txStatus() {
      return chain.txState;
    },
  };
  const deps: WithdrawalDeps = {
    provider,
    chain,
    pendingIsSuccess: opts.pendingIsSuccess ?? true,
    authorizationTtlSeconds: 900,
    now: clock.now,
  };
  const user = { id: `user_${Math.random()}`, email: 'user@example.com', walletAddress: userAccount.address };
  const sign = (auth: TransferAuthorization, key = userKey) => {
    const td = typedDataFor(auth);
    return privateKeyToAccount(key).signTypedData({
      ...td,
      message: { ...auth, value: BigInt(auth.value), validAfter: BigInt(auth.validAfter), validBefore: BigInt(auth.validBefore) },
    });
  };
  return { clock, provider, chain, deps, user, sign };
}

describe('EIP-3009 authorization', () => {
  it('accepts the owner signature and rejects anyone else', async () => {
    const { deps, user, sign } = setup();
    const { withdrawal } = await startWithdrawal(user, { amountUsdc: '5', keyValue: '@CBTEST' }, deps);
    const auth = withdrawal.authorization!;
    expect(await isValidAuthorizationSignature(auth, await sign(auth))).toBe(true);
    expect(await isValidAuthorizationSignature(auth, await sign(auth, generatePrivateKey()))).toBe(false);
    expect(await isValidAuthorizationSignature({ ...auth, value: '1' }, await sign(auth))).toBe(false); // monto alterado
  });

  it('authorizes exactly the amount to the provider deposit address from the user wallet', async () => {
    const { deps, user } = setup();
    const { withdrawal, typedData } = await startWithdrawal(user, { amountUsdc: '5.67', keyValue: '@CBTEST' }, deps);
    expect(withdrawal.authorization).toMatchObject({ from: user.walletAddress, to: DEPOSIT_ADDRESS, value: '5670000' });
    expect(typedData.domain).toMatchObject({ name: 'USDC', version: '2', chainId: 80002 });
  });
});

describe('recipient from the Bre-B holder', () => {
  it('splits first name and the rest as last name', () => {
    expect(recipientFromHolder('Juan Pérez Gómez')).toEqual({ firstName: 'Juan', lastName: 'Pérez Gómez' });
    expect(recipientFromHolder('  Simulated   Holder ')).toEqual({ firstName: 'Simulated', lastName: 'Holder' });
  });

  it('handles a single-word holder', () => {
    expect(recipientFromHolder('Madonna')).toEqual({ firstName: 'Madonna', lastName: 'Madonna' });
  });

  it('the payout uses the holder, not data from the client', async () => {
    const { deps, user } = setup();
    const { withdrawal } = await startWithdrawal(user, { amountUsdc: '5', keyValue: '@CBTEST' }, deps);
    expect(withdrawal.recipient).toEqual({ firstName: 'Simulated', lastName: 'Holder' });
  });
});

describe('withdrawal flow', () => {
  beforeEach(() => undefined);

  it('happy path: quoted → payout created → deposit → executed → sent (sandbox)', async () => {
    const { deps, user, sign, clock, provider } = setup();
    const { withdrawal } = await startWithdrawal(user, { amountUsdc: '10', keyValue: '@CBTEST' }, deps);
    expect(withdrawal.status).toBe('payout_created');
    expect(withdrawal.holderName).toBe('Simulated Holder');

    const afterDeposit = await submitDeposit(user, withdrawal.id, await sign(withdrawal.authorization!), deps);
    // Depósito confirmado al instante en la red falsa → se ejecuta el payout en la misma llamada.
    expect(afterDeposit.status).toBe('executed_pending');
    expect(afterDeposit.depositTxHash).toMatch(/^0x/);
    // Cuenta del proveedor: 100 iniciales + 10 depositados − 10 del payout.
    expect((await provider.getAccount()).balanceUsdc).toBe('100');

    clock.advance(DELAY);
    const done = await advanceWithdrawal(withdrawal.id, deps);
    expect(done).toMatchObject({ status: 'completed', sandbox: true, fiatStatus: 'pending' });
    expect(Number(done.copAmount)).toBeGreaterThan(0);
  });

  it('without PENDING_IS_SUCCESS the withdrawal stays executed_pending', async () => {
    const { deps, user, sign, clock } = setup({ pendingIsSuccess: false });
    const { withdrawal } = await startWithdrawal(user, { amountUsdc: '10', keyValue: '@CBTEST' }, deps);
    await submitDeposit(user, withdrawal.id, await sign(withdrawal.authorization!), deps);
    clock.advance(DELAY * 100);
    expect((await advanceWithdrawal(withdrawal.id, deps)).status).toBe('executed_pending');
  });

  it('waits while the deposit is not confirmed on-chain', async () => {
    const { deps, user, sign, chain } = setup();
    chain.txState = 'pending';
    const { withdrawal } = await startWithdrawal(user, { amountUsdc: '10', keyValue: '@CBTEST' }, deps);
    expect((await submitDeposit(user, withdrawal.id, await sign(withdrawal.authorization!), deps)).status).toBe('awaiting_deposit');
    chain.txState = 'confirmed';
    expect((await advanceWithdrawal(withdrawal.id, deps)).status).toBe('executed_pending');
  });

  it('a reverted deposit fails without executing the payout', async () => {
    const { deps, user, sign, chain, provider } = setup();
    chain.txState = 'reverted';
    const { withdrawal } = await startWithdrawal(user, { amountUsdc: '10', keyValue: '@CBTEST' }, deps);
    const w = await submitDeposit(user, withdrawal.id, await sign(withdrawal.authorization!), deps);
    expect(w.status).toBe('failed');
    expect(w.failureReason).toMatch(/No funds were moved/);
    expect((await provider.getAccount()).balanceUsdc).toBe('100');
  });

  it('@sim-fail ends as failed with the provider reason', async () => {
    const { deps, user, sign, clock } = setup();
    const { withdrawal } = await startWithdrawal(user, { amountUsdc: '10', keyValue: '@sim-fail' }, deps);
    await submitDeposit(user, withdrawal.id, await sign(withdrawal.authorization!), deps);
    clock.advance(DELAY);
    const w = await advanceWithdrawal(withdrawal.id, deps);
    expect(w.status).toBe('failed');
    expect(w.failureReason).toBeTruthy();
  });

  it('concurrent advances execute the payout only once', async () => {
    const { deps, user, sign, chain, provider } = setup();
    chain.txState = 'pending';
    const { withdrawal } = await startWithdrawal(user, { amountUsdc: '10', keyValue: '@CBTEST' }, deps);
    await submitDeposit(user, withdrawal.id, await sign(withdrawal.authorization!), deps);
    chain.txState = 'confirmed';
    await Promise.all([advanceWithdrawal(withdrawal.id, deps), advanceWithdrawal(withdrawal.id, deps), advanceWithdrawal(withdrawal.id, deps)]);
    expect((await provider.getAccount()).balanceUsdc).toBe('100'); // depósito acreditado y debitado una sola vez
  });
});

// ADR 0009: "No funds were moved" invites the user to try again, so saying it by mistake means paying twice.
describe('a deposit is declared failed only with certainty', () => {
  async function submitted(prepare: (chain: ReturnType<typeof setup>['chain']) => void) {
    const s = setup();
    prepare(s.chain);
    const { withdrawal } = await startWithdrawal(s.user, { amountUsdc: '10', keyValue: '@CBTEST' }, s.deps);
    const result = await submitDeposit(s.user, withdrawal.id, await s.sign(withdrawal.authorization!), s.deps).catch((e: unknown) => e);
    return { ...s, id: withdrawal.id, result, advance: () => advanceWithdrawal(withdrawal.id, s.deps) };
  }

  it('a rejection without certainty keeps waiting: the deposit may have gone out', async () => {
    const { chain, result, advance } = await submitted((c) => {
      c.rejection = { signed: true, error: 'nonce too low: next nonce 6, tx nonce 5' };
      c.txState = 'not_found';
    });
    expect(result).toMatchObject({ status: 'awaiting_deposit', depositTxHash: expect.stringMatching(/^0x/), failureReason: null });
    chain.txState = 'confirmed';
    expect((await advance()).status).toBe('executed_pending');
  });

  it.each([
    ['the network refuses it when validating it', { signed: true, error: 'insufficient funds for gas * price + value: balance 0' }],
    ['it fails before the transaction is signed', { signed: false, error: 'The request timed out.' }],
  ])('%s: no funds were moved, in plain words', async (_name, rejection) => {
    const { id, result } = await submitted((c) => void (c.rejection = rejection));
    expect(result).toMatchObject({ code: 'deposit_rejected', message: 'The deposit could not be sent. No funds were moved.' });
    expect(await getWithdrawal(id)).toMatchObject({ status: 'failed', depositTxHash: null, failureReason: 'The deposit could not be sent.' });
  });

  it('a deposit the network does not show fails only after its authorization expired unused', async () => {
    const { clock, advance } = await submitted((c) => void (c.txState = 'not_found'));
    clock.advance(11 * 60 * 1000); // the authorization lasts 15 minutes: it can still be mined
    expect((await advance()).status).toBe('awaiting_deposit');
    clock.advance(5 * 60 * 1000); // just expired: margin for clocks and blocks
    expect((await advance()).status).toBe('awaiting_deposit');
    clock.advance(2 * 60 * 1000);
    expect(await advance()).toMatchObject({ status: 'failed', failureReason: expect.stringMatching(/No funds were moved/) });
  });

  it('if the contract says the authorization was used, the dollars did leave and the payout goes on', async () => {
    const { clock, chain, advance } = await submitted((c) => void (c.txState = 'not_found'));
    chain.nonceUsed = true;
    clock.advance(18 * 60 * 1000);
    expect((await advance()).status).toBe('executed_pending');
  });

  it('if the contract cannot be asked, it keeps waiting', async () => {
    const { clock, chain, advance } = await submitted((c) => void (c.txState = 'not_found'));
    chain.nonceUsed = 'error';
    clock.advance(60 * 60 * 1000);
    expect((await advance()).status).toBe('awaiting_deposit');
  });
});

describe('rejections before moving funds', () => {
  it('an unexpected provider error fails the withdrawal before the deposit and is logged', async () => {
    const { deps, user, chain } = setup();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    deps.provider.createPayout = async () => {
      throw new TypeError("Cannot read properties of undefined (reading 'line1')");
    };
    const err = await startWithdrawal(user, { amountUsdc: '10', keyValue: '@CBTEST' }, deps).catch((e) => e);
    expect(err).toMatchObject({ code: 'provider_rejected' });
    expect(spy).toHaveBeenCalledWith('Unexpected offramp provider error', expect.any(TypeError));
    expect(chain.submitted).toHaveLength(0);
    spy.mockRestore();
  });

  it('invalid Bre-B key', async () => {
    const { deps, user } = setup();
    await expect(startWithdrawal(user, { amountUsdc: '10', keyValue: '@sim-invalid' }, deps)).rejects.toMatchObject({ code: 'invalid_key' });
  });

  it('amount with more than 2 decimals or not positive', async () => {
    const { deps, user } = setup();
    for (const amountUsdc of ['1.005', '0', '-1', 'abc']) {
      await expect(startWithdrawal(user, { amountUsdc, keyValue: '@CBTEST' }, deps)).rejects.toMatchObject({ code: 'invalid_amount' });
    }
  });

  it('below the provider minimum', async () => {
    const { deps, user } = setup({ env: { SIM_MIN_AMOUNT_USDC: '5' } });
    await expect(startWithdrawal(user, { amountUsdc: '4.99', keyValue: '@CBTEST' }, deps)).rejects.toMatchObject({ code: 'below_minimum' });
  });

  it('more than the on-chain balance', async () => {
    const { deps, user } = setup({ onchainBalance: 1_000_000n });
    await expect(startWithdrawal(user, { amountUsdc: '2', keyValue: '@CBTEST' }, deps)).rejects.toMatchObject({ code: 'insufficient_balance' });
  });

  it('provider rejection (terms of service) fails before the deposit', async () => {
    const { deps, user, chain } = setup({ env: { SIM_SCENARIO: 'tos_required' } });
    const err = await startWithdrawal(user, { amountUsdc: '10', keyValue: '@CBTEST' }, deps).catch((e) => e);
    expect(err).toBeInstanceOf(WithdrawalError);
    expect(err.code).toBe('provider_rejected');
    expect(chain.submitted).toHaveLength(0);
  });

  it('a signature from another wallet is rejected and nothing is sent', async () => {
    const { deps, user, sign, chain } = setup();
    const { withdrawal } = await startWithdrawal(user, { amountUsdc: '10', keyValue: '@CBTEST' }, deps);
    await expect(submitDeposit(user, withdrawal.id, await sign(withdrawal.authorization!, generatePrivateKey()), deps)).rejects.toMatchObject({
      code: 'invalid_signature',
    });
    expect(chain.submitted).toHaveLength(0);
    expect((await getWithdrawal(withdrawal.id))!.status).toBe('payout_created');
  });

  it('an expired authorization cannot be used', async () => {
    const { deps, user, sign, clock } = setup();
    const { withdrawal } = await startWithdrawal(user, { amountUsdc: '10', keyValue: '@CBTEST' }, deps);
    clock.advance(16 * 60 * 1000);
    await expect(submitDeposit(user, withdrawal.id, await sign(withdrawal.authorization!), deps)).rejects.toMatchObject({
      code: 'authorization_expired',
    });
  });

  it('another user cannot see or deposit into a withdrawal', async () => {
    const { deps, user, sign } = setup();
    const { withdrawal } = await startWithdrawal(user, { amountUsdc: '10', keyValue: '@CBTEST' }, deps);
    const other = { ...user, id: 'someone_else' };
    await expect(submitDeposit(other, withdrawal.id, await sign(withdrawal.authorization!), deps)).rejects.toMatchObject({ code: 'not_found' });
  });
});
