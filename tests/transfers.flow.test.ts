/**
 * USDC transfers between users (specs/002-send-usdc/spec.md, Send → USDC) against the test database, with a fake user
 * directory and a fake "network". EIP-3009 signatures are real (viem local keys).
 */
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { keccak256, parseUnits, toHex, type Address, type Hash, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { typedDataFor, type TransferAuthorization } from '@/server/eip3009';
import { insertWithdrawal, type Withdrawal } from '@/server/co-withdrawals/store';
import {
  advanceTransfer,
  listUserTransfers,
  reconcileTransfers,
  lookupRecipient,
  recentRecipients,
  startTransfer,
  submitTransfer,
  transferLimits,
  TransferError,
  type DirectoryUser,
  type TransferDeps,
} from '@/server/transfers/flow';
import { transferActivity, transferActivityFor } from '@/server/transfers/activity';
import { getTransfer, transition } from '@/server/transfers/store';
import { fakeClock } from './helpers';

const USDC = (n: number) => parseUnits(String(n), 6);
const MIN = 10 * 60 * 1000;

function setup(opts: { balance?: bigint; min?: bigint; maxPerDay?: bigint } = {}) {
  const clock = fakeClock(Date.now());
  const senderKey = generatePrivateKey();
  const sender = { id: `did:privy:${randomUUID()}`, email: 'carlos@example.com', walletAddress: privateKeyToAccount(senderKey).address };
  const maria: DirectoryUser = {
    id: `did:privy:${randomUUID()}`,
    email: 'maria.gomez@example.com',
    walletAddress: privateKeyToAccount(generatePrivateKey()).address,
    isAdmin: false,
  };
  const users: Record<string, DirectoryUser> = {
    [maria.email]: maria,
    [sender.email]: { id: sender.id, email: sender.email, walletAddress: sender.walletAddress, isAdmin: false },
    'admin@example.com': { id: 'did:privy:admin', email: 'admin@example.com', walletAddress: '0x64Aa32E78CaAa86B6154dB5895C6465c38CFeDD5', isAdmin: true },
    'nowallet@example.com': { id: 'did:privy:nowallet', email: 'nowallet@example.com', walletAddress: null, isAdmin: false },
  };
  const lookups: string[] = [];
  const chain = {
    balance: opts.balance ?? USDC(1000),
    // prepare_rejected = fails while preparing (gas estimate / nonce), before signing: like `sendTreasuryTx`.
    mode: 'broadcast' as 'broadcast' | 'unknown' | 'rejected' | 'prepare_rejected',
    rejectError: 'execution reverted',
    txState: 'pending' as 'confirmed' | 'reverted' | 'pending' | 'not_found' | 'error',
    nonceUsed: false as boolean | 'error',
    /** Status of the send in the database at the moment of broadcasting (to verify the hash was already saved). */
    statusAtBroadcast: [] as (string | null)[],
    beforeSign: null as null | (() => Promise<void>),
    submitted: [] as { auth: TransferAuthorization; signature: Hex }[],
    async usdcBalanceOf() {
      return chain.balance;
    },
    async authorizationUsed() {
      if (chain.nonceUsed === 'error') throw new Error('RPC down');
      return chain.nonceUsed;
    },
    async submitAuthorization(auth: TransferAuthorization, signature: Hex, onSigned: (h: Hash) => void | Promise<void>) {
      if (chain.mode === 'prepare_rejected') return { state: 'rejected' as const, hash: null, error: chain.rejectError };
      const hash = keccak256(toHex(`${auth.nonce}${signature}`));
      await chain.beforeSign?.();
      await onSigned(hash);
      chain.statusAtBroadcast.push((await findByHash(hash))?.status ?? null);
      chain.submitted.push({ auth, signature });
      if (chain.mode === 'rejected') return { state: 'rejected' as const, hash, error: chain.rejectError };
      if (chain.mode === 'unknown') return { state: 'unknown' as const, hash, error: 'timeout' };
      return { state: 'broadcast' as const, hash };
    },
    async txStatus() {
      if (chain.txState === 'error') throw new Error('RPC down');
      return chain.txState;
    },
  };
  const deps: TransferDeps = {
    directory: {
      async findByEmail(email) {
        lookups.push(email);
        return users[email] ?? null;
      },
    },
    chain,
    limits: () => ({ min: opts.min ?? USDC(1), maxPerDay: opts.maxPerDay ?? USDC(500) }),
    authorizationTtlSeconds: 900,
    now: clock.now,
  };
  const sign = (auth: TransferAuthorization, key = senderKey) =>
    privateKeyToAccount(key).signTypedData({
      ...typedDataFor(auth),
      message: { ...auth, value: BigInt(auth.value), validAfter: BigInt(auth.validAfter), validBefore: BigInt(auth.validBefore) },
    });
  const start = (amountUsdc: string, email = maria.email, idempotencyKey = randomUUID()) =>
    startTransfer(sender, { email, amountUsdc, idempotencyKey }, deps);
  return { clock, sender, maria, chain, deps, lookups, sign, start };
}

async function expectError(p: Promise<unknown>, code: TransferError['code']) {
  const e = await p.then(
    () => null,
    (err: unknown) => err,
  );
  expect(e).toBeInstanceOf(TransferError);
  expect((e as TransferError).code).toBe(code);
  return e as TransferError;
}

describe('looking up a recipient by email', () => {
  it('C5: a registered user shows up as found', async () => {
    const { sender, deps } = setup();
    expect(await lookupRecipient(sender, 'maria.gomez@example.com', deps)).toEqual({ status: 'found', email: 'maria.gomez@example.com' });
  });

  it('C6: an unregistered email is not found; neither is a user without a wallet', async () => {
    const { sender, deps } = setup();
    expect((await lookupRecipient(sender, 'nadie@example.com', deps)).status).toBe('not_found');
    expect((await lookupRecipient(sender, 'nowallet@example.com', deps)).status).toBe('not_found');
  });

  it('C7: your own email and an admin account cannot receive', async () => {
    const { sender, deps } = setup();
    expect((await lookupRecipient(sender, 'carlos@example.com', deps)).status).toBe('self');
    expect((await lookupRecipient(sender, 'admin@example.com', deps)).status).toBe('cannot_receive');
  });

  it('C8: a wallet address is not accepted as a recipient', async () => {
    const { sender, deps, lookups } = setup();
    await expectError(lookupRecipient(sender, '0x64Aa32E78CaAa86B6154dB5895C6465c38CFeDD5', deps), 'wallet_address_not_accepted');
    await expectError(lookupRecipient(sender, 'no-es-un-email', deps), 'invalid_email');
    expect(lookups).toEqual([]);
  });

  it('C9: lookup ignores case and whitespace', async () => {
    const { sender, deps, lookups } = setup();
    expect(await lookupRecipient(sender, '  Maria.Gomez@EXAMPLE.com ', deps)).toEqual({ status: 'found', email: 'maria.gomez@example.com' });
    expect(await lookupRecipient(sender, 'maria.gomez @example.com', deps)).toEqual({ status: 'found', email: 'maria.gomez@example.com' });
    expect(lookups).toEqual(['maria.gomez@example.com', 'maria.gomez@example.com']);
  });
});

describe('starting a send', () => {
  it('C15/C16: authorizes the exact amount from the sender wallet to the recipient wallet, looked up on the server', async () => {
    const { sender, maria, start } = setup();
    const { transfer, typedData } = await start('10.5', ' MARIA.GOMEZ@example.com');
    expect(transfer.status).toBe('created');
    expect(transfer.authorization).toMatchObject({ from: sender.walletAddress, to: maria.walletAddress, value: '10500000' });
    expect(typedData.domain).toMatchObject({ name: 'USDC', version: '2', chainId: 80002 });
    expect(typedData.message.to).toBe(maria.walletAddress);
  });

  it('C11: rejects amounts below the minimum or with more than 2 decimals', async () => {
    const { start } = setup();
    await expectError(start('0.99'), 'below_minimum');
    await expectError(start('1.001'), 'invalid_amount');
    await expectError(start('0'), 'invalid_amount');
    await expectError(start('-5'), 'invalid_amount');
  });

  it('C10: rejects an amount above the balance', async () => {
    const { start } = setup({ balance: USDC(3) });
    await expectError(start('3.01'), 'insufficient_balance');
  });

  it('C6/C7: cannot start a send to an unregistered, own or admin email', async () => {
    const { start } = setup();
    await expectError(start('5', 'nadie@example.com'), 'recipient_not_found');
    await expectError(start('5', 'carlos@example.com'), 'recipient_self');
    await expectError(start('5', 'admin@example.com'), 'recipient_cannot_receive');
    await expectError(start('5', '0x64Aa32E78CaAa86B6154dB5895C6465c38CFeDD5'), 'wallet_address_not_accepted');
  });

  it('C12: says how much is left if the 24 h maximum is exceeded', async () => {
    const { start, sign, deps, sender } = setup();
    const first = await start('300');
    await submitTransfer(sender, first.transfer.id, await sign(first.transfer.authorization), deps);
    const e = await expectError(start('250'), 'daily_limit');
    expect(e.details).toMatchObject({ remainingUsdc: '200' });
    expect(typeof e.details?.retryAt).toBe('number');
    expect(await transferLimits(sender, deps)).toMatchObject({ minUsdc: '1', maxPerDayUsdc: '500', usedUsdc: '300', remainingUsdc: '200' });
  });

  it('C12: the allowance is freed 24 h later', async () => {
    const { start, clock } = setup({ maxPerDay: USDC(10) });
    await start('10');
    await expectError(start('1'), 'daily_limit');
    clock.advance(24 * 60 * MIN);
    await expect(start('1')).resolves.toBeTruthy();
  });

  it('C13: two simultaneous sends cannot exceed the daily maximum', async () => {
    const { start } = setup({ maxPerDay: USDC(10) });
    const results = await Promise.allSettled([start('6'), start('6'), start('6')]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });

  it('C17: the same idempotency key returns the same send', async () => {
    const { start } = setup();
    const key = randomUUID();
    const [a, b] = await Promise.all([start('5', undefined, key), start('5', undefined, key)]);
    expect(a.transfer.id).toBe(b.transfer.id);
    await expectError(start('6', undefined, key), 'idempotency_conflict');
    await expectError(start('5', 'juan@example.com', key), 'idempotency_conflict');
  });

  it('C17: a retry with the same key returns the send even if the balance has already dropped', async () => {
    const { start, sign, deps, sender, chain } = setup({ balance: USDC(10) });
    const key = randomUUID();
    const { transfer } = await start('10', undefined, key);
    await submitTransfer(sender, transfer.id, await sign(transfer.authorization), deps);
    chain.balance = 0n;
    const again = await start('10', ' Maria.Gomez@example.com', key);
    expect(again.transfer.id).toBe(transfer.id);
    expect(chain.submitted).toHaveLength(1);
  });

  it('C12: says when allowance is freed, accounting for an unsigned send expiring sooner', async () => {
    const { start, sign, deps, sender, clock } = setup({ maxPerDay: USDC(10) });
    const signed = await start('5');
    await submitTransfer(sender, signed.transfer.id, await sign(signed.transfer.authorization), deps);
    clock.advance(1000);
    const unsigned = await start('5');
    const e = await expectError(start('5'), 'daily_limit');
    expect(e.details?.retryAt).toBe(unsigned.transfer.expiresAt);
  });

  it('an unsigned send stops counting toward the limit when its authorization expires', async () => {
    const { start, clock, deps } = setup({ maxPerDay: USDC(10) });
    const { transfer } = await start('10');
    await expectError(start('1'), 'daily_limit');
    clock.advance(16 * 60 * 1000);
    expect((await advanceTransfer(transfer.id, deps)).status).toBe('failed');
    await expect(start('10')).resolves.toBeTruthy();
  });
});

describe('submitting the signature', () => {
  it('C15/C20: broadcasts once, stays pending and is confirmed against the network', async () => {
    const { start, sign, deps, sender, chain, maria } = setup();
    const { transfer } = await start('10');
    const sent = await submitTransfer(sender, transfer.id, await sign(transfer.authorization), deps);
    expect(sent.status).toBe('pending');
    expect(sent.txHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(chain.submitted).toHaveLength(1);
    expect(chain.submitted[0].auth).toMatchObject({ from: sender.walletAddress, to: maria.walletAddress, value: '10000000' });

    chain.txState = 'confirmed';
    expect((await advanceTransfer(transfer.id, deps)).status).toBe('confirmed');
  });

  it('C17: submitting the signature twice does not broadcast twice', async () => {
    const { start, sign, deps, sender, chain } = setup();
    const { transfer } = await start('10');
    const sig = await sign(transfer.authorization);
    const [a, b] = await Promise.all([submitTransfer(sender, transfer.id, sig, deps), submitTransfer(sender, transfer.id, sig, deps)]);
    expect(chain.submitted).toHaveLength(1);
    expect(a.txHash).toBe(b.txHash);
  });

  it('rejects a signature that is not from the sender, without broadcasting', async () => {
    const { start, sign, deps, sender, chain } = setup();
    const { transfer } = await start('10');
    await expectError(submitTransfer(sender, transfer.id, await sign(transfer.authorization, generatePrivateKey()), deps), 'invalid_signature');
    expect(chain.submitted).toHaveLength(0);
    expect((await getTransfer(transfer.id))!.status).toBe('created');
  });

  it('only the sender can submit their signature', async () => {
    const { start, sign, deps } = setup();
    const { transfer } = await start('10');
    const other = { id: 'did:privy:otro', email: 'otro@example.com', walletAddress: '0x1111111111111111111111111111111111111111' as Address };
    await expectError(submitTransfer(other, transfer.id, await sign(transfer.authorization), deps), 'not_found');
  });

  it('C19: if the balance dropped before broadcasting, it does not go out and is left as "Not enough balance"', async () => {
    const { start, sign, deps, sender, chain } = setup({ balance: USDC(10) });
    const { transfer } = await start('10');
    chain.balance = USDC(4);
    const t = await submitTransfer(sender, transfer.id, await sign(transfer.authorization), deps);
    expect(t.status).toBe('failed');
    expect(t.failureReason).toBe('Not enough balance');
    expect(chain.submitted).toHaveLength(0);
  });

  it('C19: subtracts pending sends when checking the balance', async () => {
    const { start, sign, deps, sender, chain } = setup({ balance: USDC(10) });
    const a = await start('6');
    const b = await start('6');
    await submitTransfer(sender, a.transfer.id, await sign(a.transfer.authorization), deps);
    const t = await submitTransfer(sender, b.transfer.id, await sign(b.transfer.authorization), deps);
    expect(t.status).toBe('failed');
    expect(chain.submitted).toHaveLength(1);
  });

  it('the hash is saved as pending BEFORE broadcasting', async () => {
    const { start, sign, deps, sender, chain } = setup();
    const { transfer } = await start('10');
    await submitTransfer(sender, transfer.id, await sign(transfer.authorization), deps);
    expect(chain.statusAtBroadcast).toEqual(['pending']);
  });

  it('if the send changed status while being signed, it is not broadcast', async () => {
    const { start, sign, deps, sender, chain } = setup();
    const { transfer } = await start('10');
    chain.beforeSign = async () => {
      await transition(transfer.id, 'created', { status: 'failed', failureReason: 'test' }, Date.now());
    };
    const t = await submitTransfer(sender, transfer.id, await sign(transfer.authorization), deps);
    expect(t.status).toBe('failed');
    expect(chain.submitted).toHaveLength(0);
  });

  it('C21: a network rejection fails without moving funds and does not count toward the limit', async () => {
    const { start, sign, deps, sender, chain } = setup({ maxPerDay: USDC(10) });
    chain.mode = 'rejected';
    const { transfer } = await start('10');
    const t = await submitTransfer(sender, transfer.id, await sign(transfer.authorization), deps);
    expect(t.status).toBe('failed');
    expect(t.failureReason).toBe('The network rejected the transfer.');
    expect((await transferLimits(sender, deps)).remainingUsdc).toBe('10');
  });

  it('no POL in the treasury (fails while preparing): "Transfers are temporarily unavailable"', async () => {
    const { start, sign, deps, sender, chain } = setup({ maxPerDay: USDC(10) });
    chain.mode = 'prepare_rejected';
    chain.rejectError = 'insufficient funds for gas * price + value';
    const { transfer } = await start('10');
    const t = await submitTransfer(sender, transfer.id, await sign(transfer.authorization), deps);
    expect(t.status).toBe('failed');
    expect(t.failureReason).toBe('Transfers are temporarily unavailable.');
    expect(chain.submitted).toHaveLength(0);
    expect((await transferLimits(sender, deps)).remainingUsdc).toBe('10');
  });

  it('a rejection with no certainty when broadcasting stays pending (the network decides)', async () => {
    const { start, sign, deps, sender, chain } = setup();
    chain.mode = 'rejected';
    chain.rejectError = 'replacement transaction underpriced';
    const { transfer } = await start('10');
    const t = await submitTransfer(sender, transfer.id, await sign(transfer.authorization), deps);
    expect(t.status).toBe('pending');
    expect(t.txHash).toBeTruthy();
  });

  it('an expired authorization is not broadcast', async () => {
    const { start, sign, deps, sender, chain, clock } = setup();
    const { transfer } = await start('10');
    const sig = await sign(transfer.authorization);
    clock.advance(14.5 * 60 * 1000); // less than 1 minute left: not worth broadcasting
    await expectError(submitTransfer(sender, transfer.id, sig, deps), 'authorization_expired');
    expect(chain.submitted).toHaveLength(0);
    expect((await getTransfer(transfer.id))!.status).toBe('failed');
  });
});

describe('C20: never marked failed because of delay', () => {
  async function pending(state: 'pending' | 'not_found' | 'error' | 'reverted', mode: 'broadcast' | 'unknown' = 'broadcast') {
    const s = setup();
    s.chain.mode = mode;
    const { transfer } = await s.start('10');
    await submitTransfer(s.sender, transfer.id, await s.sign(transfer.authorization), s.deps);
    s.chain.txState = state;
    return { ...s, id: transfer.id };
  }

  it('a doubtful RPC response stays pending', async () => {
    const { id } = await pending('pending', 'unknown');
    expect((await getTransfer(id))!.status).toBe('pending');
  });

  it('stays pending however long it takes if the network has it', async () => {
    const { id, deps, clock } = await pending('pending');
    clock.advance(60 * MIN);
    expect((await advanceTransfer(id, deps)).status).toBe('pending');
  });

  it('stays pending while the RPC is down', async () => {
    const { id, deps, clock } = await pending('error');
    clock.advance(60 * MIN);
    expect((await advanceTransfer(id, deps)).status).toBe('pending');
  });

  it('if it does not show on the network: stays pending while the authorization could still be mined', async () => {
    const { id, deps, clock } = await pending('not_found');
    clock.advance(16 * 60 * 1000); // expired, but within the margin
    expect((await advanceTransfer(id, deps)).status).toBe('pending');
  });

  it('if it does not show, expired and the contract confirms the nonce was not used: failed', async () => {
    const { id, deps, clock } = await pending('not_found');
    clock.advance(18 * 60 * 1000);
    const t = await advanceTransfer(id, deps);
    expect(t.status).toBe('failed');
    expect(t.failureReason).toBe('The transfer was dropped by the network.');
  });

  it('if it does not show but the nonce was used, the funds moved: confirmed', async () => {
    const { id, deps, clock, chain } = await pending('not_found');
    chain.nonceUsed = true;
    clock.advance(18 * 60 * 1000);
    expect((await advanceTransfer(id, deps)).status).toBe('confirmed');
  });

  it('if the nonce cannot be queried, it stays pending', async () => {
    const { id, deps, clock, chain } = await pending('not_found');
    chain.nonceUsed = 'error';
    clock.advance(60 * MIN);
    expect((await advanceTransfer(id, deps)).status).toBe('pending');
  });

  it('reconcileTransfers updates pending sends without anyone querying them', async () => {
    const { id, deps, chain, maria } = await pending('pending');
    chain.txState = 'confirmed';
    await reconcileTransfers(maria.id, deps);
    expect((await getTransfer(id))!.status).toBe('confirmed');
  });

  it('reverted on the network: failed', async () => {
    const { id, deps } = await pending('reverted');
    const t = await advanceTransfer(id, deps);
    expect(t.status).toBe('failed');
    expect(t.failureReason).toBe('The network rejected the transfer.');
  });
});

describe('movements and recents', () => {
  it('C24/C25: the sender sees Transfer "Sent to" and the recipient sees Deposit "Received from"', async () => {
    const { start, sign, deps, sender, maria, chain } = setup();
    const { transfer } = await start('10');
    await submitTransfer(sender, transfer.id, await sign(transfer.authorization), deps);
    chain.txState = 'confirmed';

    const [mine] = await listUserTransfers(sender.id, deps);
    expect(transferActivity(mine, sender.id)).toMatchObject({ type: 'transfer', amountUsdc: '10', status: 'confirmed', description: 'Sent to maria.gomez@example.com' });

    const [theirs] = await listUserTransfers(maria.id, deps);
    expect(transferActivity(theirs, maria.id)).toMatchObject({ type: 'deposit', amountUsdc: '10', status: 'confirmed', description: 'Received from carlos@example.com' });
  });

  it('a send that never went out does not appear; a failed one is seen only by the sender', async () => {
    const { start, sign, deps, sender, maria, chain } = setup();
    await start('3'); // unsigned
    chain.mode = 'rejected';
    const { transfer } = await start('4');
    const failed = await submitTransfer(sender, transfer.id, await sign(transfer.authorization), deps);
    const all = await listUserTransfers(sender.id, deps);
    expect(all.map((t) => transferActivity(t, sender.id)).filter(Boolean)).toHaveLength(1);
    expect(transferActivity(failed, sender.id)?.status).toBe('failed');
    expect(transferActivity(failed, maria.id)).toBeNull();
  });

  it('C4: recent USDC and Bre-B recipients, without repeats, newest to oldest', async () => {
    const { start, sign, deps, sender, clock } = setup();
    for (const amount of ['2', '3']) {
      const { transfer } = await start(amount);
      await submitTransfer(sender, transfer.id, await sign(transfer.authorization), deps);
      clock.advance(1000);
    }
    await insertWithdrawal(fakeWithdrawal(sender.id, '@mama-medellin', clock.now() + 5000));
    await insertWithdrawal(fakeWithdrawal(sender.id, '@mama-medellin', clock.now() + 1000));
    await start('9'); // unsigned: not a "recent" recipient

    const recents = await recentRecipients(sender.id);
    expect(recents).toEqual([
      expect.objectContaining({ kind: 'bre-b', keyValue: '@mama-medellin', holderName: 'Rosa Pérez' }),
      expect.objectContaining({ kind: 'usdc', email: 'maria.gomez@example.com', lastAmountUsdc: '3' }),
    ]);
  });

  it('C24/C25: abandoned (unsigned) sends do not push out real ones in the latest movements', async () => {
    const { start, sign, deps, sender, maria, chain } = setup();
    const { transfer } = await start('10');
    await submitTransfer(sender, transfer.id, await sign(transfer.authorization), deps);
    for (let i = 0; i < 6; i++) await start('1'); // opens and closes Privy six times
    chain.txState = 'confirmed';

    const mine = await transferActivityFor(sender.id, deps, 3);
    expect(mine).toEqual([expect.objectContaining({ type: 'transfer', description: 'Sent to maria.gomez@example.com', status: 'confirmed' })]);
    const theirs = await transferActivityFor(maria.id, deps, 3);
    expect(theirs).toEqual([expect.objectContaining({ type: 'deposit', description: 'Received from carlos@example.com', status: 'confirmed' })]);
  });

  it('C4: with no previous sends there are no recents', async () => {
    expect(await recentRecipients(`did:privy:${randomUUID()}`)).toEqual([]);
  });
});

function fakeWithdrawal(userId: string, keyValue: string, createdAt: number): Withdrawal {
  return {
    id: randomUUID(),
    userId,
    email: 'carlos@example.com',
    walletAddress: '0x1111111111111111111111111111111111111111',
    amountUsdc: '5.00',
    rail: 'bre-b',
    keyValue,
    holderName: 'Rosa Pérez',
    recipient: { firstName: 'Rosa', lastName: 'Pérez' },
    quote: { ok: true } as Withdrawal['quote'],
    status: 'completed',
    providerPayoutId: `p-${randomUUID()}`, // unique: the database does not allow two cash-outs with the same payout
    idempotencyKey: randomUUID(),
    depositAddress: '0x64Aa32E78CaAa86B6154dB5895C6465c38CFeDD5',
    authorization: null,
    depositTxHash: `0x${randomUUID().replace(/-/g, '')}${randomUUID().replace(/-/g, '')}`, // unique, as on the real network
    depositSubmittedAt: createdAt,
    depositCredited: true,
    providerBalanceBefore: null,
    fiatStatus: 'pending',
    copAmount: null,
    exchangeRate: null,
    sandbox: true,
    notice: null,
    failureReason: null,
    createdAt,
    updatedAt: createdAt,
  };
}

async function findByHash(hash: string) {
  const { query } = await import('@/server/db');
  const [row] = await query<{ status: string }>(`SELECT status FROM transfers WHERE tx_hash = $1`, [hash]);
  return row ?? null;
}
