import 'server-only';
import {
  BaseError,
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  erc20Abi,
  isAddressEqual,
  keccak256,
  parseEventLogs,
  TransactionReceiptNotFoundError,
  TransactionNotFoundError,
  type Address,
  type Hash,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { polygonAmoy } from 'viem/chains';
import { USDC_AMOY } from '@/lib/usdc';
import { amoyTransport } from '@/lib/rpc';
import { config } from './config';
import { withAdvisoryLock } from './db';
import { isCertainRejection } from './tx-rejection';
import {
  TRANSFER_WITH_AUTHORIZATION_ABI,
  transferWithAuthorizationArgs,
  type TransferAuthorization,
} from './withdrawals/deposit';

const publicClient = createPublicClient({ chain: polygonAmoy, transport: amoyTransport() });

function account() {
  return privateKeyToAccount(config.treasuryKey());
}

export function treasuryAddress(): Address {
  return account().address;
}

/** On-chain USDC balance (6-decimal units) of any address. */
export function usdcBalanceOf(address: Address): Promise<bigint> {
  return publicClient.readContract({ address: USDC_AMOY, abi: erc20Abi, functionName: 'balanceOf', args: [address] });
}

export async function treasuryBalances() {
  const address = treasuryAddress();
  const [usdc, pol] = await Promise.all([
    publicClient.readContract({ address: USDC_AMOY, abi: erc20Abi, functionName: 'balanceOf', args: [address] }),
    publicClient.getBalance({ address }),
  ]);
  return { address, usdc, pol };
}

// Treasury sends go out one at a time (even with several instances), so each one
// takes the next nonce without collisions. Postgres lock shared across processes.
function serialized<T>(fn: () => Promise<T>): Promise<T> {
  return withAdvisoryLock('treasury-tx', fn);
}

export type SendResult =
  /** The network accepted the transaction. */
  | { state: 'broadcast'; hash: Hash }
  /** No clear answer from the RPC: the transaction may have gone out. It must be verified by hash. */
  | { state: 'unknown'; hash: Hash; error: string }
  /** Certain it did not go out: it failed before being signed (no hash) or every node rejected it on validation. */
  | { state: 'rejected'; hash: Hash | null; error: string };

/** Transfers USDC from the treasury. See `sendTreasuryTx`. */
export function sendUsdc(to: Address, amount: bigint, onSigned: (hash: Hash) => void | Promise<void>): Promise<SendResult> {
  return sendTreasuryTx(encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, amount] }), onSigned);
}

/**
 * Transak test token on Amoy (TRNSK, 18 decimals, no EIP-3009). Transak staging only
 * recognizes this token as "USDC on Polygon". Used only by the testnet bridge (ADR 0011).
 */
export const TRANSAK_TEST_TOKEN: Address = '0x0c86A754A29714C4Fe9C6F1359fa7099eD174c0b';
export const TRANSAK_TEST_TOKEN_DECIMALS = 18;

/** Treasury TRNSK balance (18 decimals). */
export function treasuryTestTokenBalance(): Promise<bigint> {
  return publicClient.readContract({ address: TRANSAK_TEST_TOKEN, abi: erc20Abi, functionName: 'balanceOf', args: [treasuryAddress()] });
}

/** Treasury POL to pay for gas (18 decimals). */
export function treasuryPolBalance(): Promise<bigint> {
  return publicClient.getBalance({ address: treasuryAddress() });
}

/** Transfers TRNSK from the treasury (testnet bridge). Same guarantees as `sendUsdc`. */
export function sendTestToken(to: Address, amount: bigint, onSigned: (hash: Hash) => void | Promise<void>): Promise<SendResult> {
  return sendTreasuryTx(encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, amount] }), onSigned, TRANSAK_TEST_TOKEN);
}

/**
 * Sends a user-signed USDC transfer (EIP-3009) to the network.
 * The treasury only pays the gas: the funds go from `auth.from` to `auth.to`.
 */
export function submitTransferWithAuthorization(
  auth: TransferAuthorization,
  signature: Hex,
  onSigned: (hash: Hash) => void | Promise<void>,
): Promise<SendResult> {
  return sendTreasuryTx(
    encodeFunctionData({
      abi: TRANSFER_WITH_AUTHORIZATION_ABI,
      functionName: 'transferWithAuthorization',
      args: transferWithAuthorizationArgs(auth, signature),
    }),
    onSigned,
  );
}

/**
 * Signs and broadcasts a call to a token contract (USDC by default) from the treasury.
 * The hash is computed BEFORE broadcasting and handed over via `onSigned`, so it can be
 * saved even if the RPC is slow or drops.
 */
function sendTreasuryTx(data: Hex, onSigned: (hash: Hash) => void | Promise<void>, contract: Address = USDC_AMOY): Promise<SendResult> {
  return serialized(async () => {
    const wallet = createWalletClient({ account: account(), chain: polygonAmoy, transport: amoyTransport() });

    let raw: `0x${string}`;
    try {
      const request = await wallet.prepareTransactionRequest({
        to: contract,
        data,
        nonce: await publicClient.getTransactionCount({ address: account().address, blockTag: 'pending' }),
      });
      raw = await wallet.signTransaction(request);
    } catch (e) {
      return { state: 'rejected', hash: null, error: nodeMessage(e) };
    }

    const hash = keccak256(raw);
    // Wait for the hash to be saved before broadcasting.
    await onSigned(hash);
    return broadcast(raw, hash);
  });
}

/**
 * Broadcasts an already-signed transaction. It only says it did not go out if ALL the nodes queried
 * rejected it on validation: if one did not answer it may have accepted it, whatever the next one says, and
 * treating it as unsent would make the caller send it again (double payment).
 */
async function broadcast(raw: Hex, hash: Hash): Promise<SendResult> {
  // One attempt per node: if we insist, viem reports only the last error and the first doubt is lost.
  const client = createPublicClient({ chain: polygonAmoy, transport: amoyTransport({ retryCount: 0 }) });
  const errors: string[] = [];
  client.transport.onResponse((r) => {
    if (r.status === 'error') errors.push(nodeMessage(r.error));
  });
  try {
    await client.sendRawTransaction({ serializedTransaction: raw });
    return { state: 'broadcast', hash };
  } catch (e) {
    if (errors.length === 0) errors.push(nodeMessage(e));
    // A node answered that it already has it: it went out.
    if (errors.some((m) => /already known|already imported/i.test(m))) return { state: 'broadcast', hash };
    return { state: errors.every(isCertainRejection) ? 'rejected' : 'unknown', hash, error: [...new Set(errors)].join('; ') };
  }
}

/**
 * USDC transferred to `to` within a transaction (sum of the USDC contract's Transfer
 * events), with its confirmations. Used to validate that a settlement really arrived.
 */
export async function usdcTransferTo(
  hash: Hash,
  to: Address,
): Promise<{ state: 'confirmed'; amount: bigint; confirmations: number } | { state: 'pending' | 'not_found' | 'reverted' }> {
  let receipt;
  try {
    receipt = await publicClient.getTransactionReceipt({ hash });
  } catch (e) {
    if (!(e instanceof TransactionReceiptNotFoundError)) throw e;
    const status = await txStatus(hash);
    return { state: status === 'pending' ? 'pending' : 'not_found' };
  }
  if (receipt.status !== 'success') return { state: 'reverted' };
  const logs = parseEventLogs({ abi: erc20Abi, eventName: 'Transfer', logs: receipt.logs });
  const amount = logs
    .filter((l) => isAddressEqual(l.address, USDC_AMOY) && isAddressEqual(l.args.to, to))
    .reduce((sum, l) => sum + l.args.value, 0n);
  const latest = await publicClient.getBlockNumber();
  return { state: 'confirmed', amount, confirmations: Number(latest - receipt.blockNumber + 1n) };
}

const AUTHORIZATION_STATE_ABI = [
  {
    type: 'function',
    name: 'authorizationState',
    stateMutability: 'view',
    inputs: [
      { name: 'authorizer', type: 'address' },
      { name: 'nonce', type: 'bytes32' },
    ],
    outputs: [{ type: 'bool' }],
  },
] as const;

/**
 * true if the USDC contract already consumed that EIP-3009 authorization (or it was canceled).
 * It is the only definitive proof that a signed authorization can no longer move funds.
 */
export function authorizationUsed(authorizer: Address, nonce: Hex): Promise<boolean> {
  return publicClient.readContract({ address: USDC_AMOY, abi: AUTHORIZATION_STATE_ABI, functionName: 'authorizationState', args: [authorizer, nonce] });
}

/** Status of a transaction on chain. */
export async function txStatus(hash: Hash): Promise<'confirmed' | 'reverted' | 'pending' | 'not_found'> {
  try {
    const receipt = await publicClient.getTransactionReceipt({ hash });
    return receipt.status === 'success' ? 'confirmed' : 'reverted';
  } catch (e) {
    if (!(e instanceof TransactionReceiptNotFoundError)) throw e;
  }
  try {
    await publicClient.getTransaction({ hash });
    return 'pending';
  } catch (e) {
    if (e instanceof TransactionNotFoundError) return 'not_found';
    throw e;
  }
}

/**
 * What the node said (`details`). viem's summary (`shortMessage`) is no use for deciding: it calls almost
 * every rejection, including "already known", "Missing or invalid parameters".
 */
function nodeMessage(e: unknown) {
  if (e instanceof BaseError) return e.details || e.shortMessage;
  return e instanceof Error ? e.message : String(e);
}
