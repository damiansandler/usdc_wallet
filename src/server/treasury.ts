import 'server-only';
import {
  BaseError,
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  erc20Abi,
  HttpRequestError,
  isAddressEqual,
  keccak256,
  parseEventLogs,
  TimeoutError,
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

/** Saldo USDC on-chain (unidades de 6 decimales) de cualquier dirección. */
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

// Los envíos de la tesorería se hacen de a uno (aun con varias instancias), para que cada uno
// tome el nonce siguiente sin choques. Lock de Postgres compartido entre procesos.
function serialized<T>(fn: () => Promise<T>): Promise<T> {
  return withAdvisoryLock('treasury-tx', fn);
}

export type SendResult =
  /** La red aceptó la transacción. */
  | { state: 'broadcast'; hash: Hash }
  /** No hubo respuesta clara del RPC: la transacción pudo haber salido. Hay que verificarla por hash. */
  | { state: 'unknown'; hash: Hash; error: string }
  /** Rechazada con certeza (no salió). */
  | { state: 'rejected'; hash: Hash | null; error: string };

/** Transfiere USDC desde la tesorería. Ver `sendTreasuryTx`. */
export function sendUsdc(to: Address, amount: bigint, onSigned: (hash: Hash) => void | Promise<void>): Promise<SendResult> {
  return sendTreasuryTx(encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, amount] }), onSigned);
}

/**
 * Token de prueba de Transak en Amoy (TRNSK, 18 decimales, sin EIP-3009). Transak staging solo
 * reconoce este token como "USDC en Polygon". Lo usa únicamente el puente de testnet (ADR 0011).
 */
export const TRANSAK_TEST_TOKEN: Address = '0x0c86A754A29714C4Fe9C6F1359fa7099eD174c0b';
export const TRANSAK_TEST_TOKEN_DECIMALS = 18;

/** Saldo de TRNSK de la tesorería (18 decimales). */
export function treasuryTestTokenBalance(): Promise<bigint> {
  return publicClient.readContract({ address: TRANSAK_TEST_TOKEN, abi: erc20Abi, functionName: 'balanceOf', args: [treasuryAddress()] });
}

/** POL de la tesorería para pagar gas (18 decimales). */
export function treasuryPolBalance(): Promise<bigint> {
  return publicClient.getBalance({ address: treasuryAddress() });
}

/** Transfiere TRNSK desde la tesorería (puente de testnet). Mismas garantías que `sendUsdc`. */
export function sendTestToken(to: Address, amount: bigint, onSigned: (hash: Hash) => void | Promise<void>): Promise<SendResult> {
  return sendTreasuryTx(encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [to, amount] }), onSigned, TRANSAK_TEST_TOKEN);
}

/**
 * Envía a la red una transferencia de USDC firmada por el usuario (EIP-3009).
 * La tesorería solo paga el gas: los fondos salen de `auth.from` hacia `auth.to`.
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
 * Firma y transmite una llamada a un contrato de token (USDC por defecto) desde la tesorería.
 * El hash se calcula ANTES de transmitir y se entrega vía `onSigned`, para poder
 * guardarlo aunque el RPC tarde o se corte.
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
      return { state: 'rejected', hash: null, error: errorMessage(e) };
    }

    const hash = keccak256(raw);
    // Se espera a que el hash quede guardado antes de transmitir.
    await onSigned(hash);

    try {
      await wallet.sendRawTransaction({ serializedTransaction: raw });
      return { state: 'broadcast', hash };
    } catch (e) {
      // Si el nodo ya la conoce, salió bien.
      if (/already known|already imported|nonce too low/i.test(errorMessage(e))) {
        const status = await txStatus(hash).catch(() => 'unknown' as const);
        if (status !== 'not_found') return { state: 'broadcast', hash };
      }
      if (isAmbiguous(e)) return { state: 'unknown', hash, error: errorMessage(e) };
      return { state: 'rejected', hash, error: errorMessage(e) };
    }
  });
}

/**
 * USDC transferidos a `to` dentro de una transacción (suma de los eventos Transfer del contrato
 * USDC), con sus confirmaciones. Sirve para validar que una liquidación llegó de verdad.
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
 * true si el contrato de USDC ya consumió esa autorización EIP-3009 (o fue cancelada).
 * Es la única prueba definitiva de que una autorización firmada ya no puede mover fondos.
 */
export function authorizationUsed(authorizer: Address, nonce: Hex): Promise<boolean> {
  return publicClient.readContract({ address: USDC_AMOY, abi: AUTHORIZATION_STATE_ABI, functionName: 'authorizationState', args: [authorizer, nonce] });
}

/** Estado de una transacción en la red. */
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

function isAmbiguous(e: unknown) {
  if (!(e instanceof BaseError)) return true;
  return !!e.walk((err) => err instanceof TimeoutError || err instanceof HttpRequestError);
}

function errorMessage(e: unknown) {
  if (e instanceof BaseError) return e.shortMessage;
  return e instanceof Error ? e.message : String(e);
}
