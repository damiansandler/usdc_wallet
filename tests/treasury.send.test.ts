/**
 * What the treasury knows about a transaction after broadcasting it, against fake nodes (no network).
 * `fetch` is mocked rather than viem because the problem was in the middle: viem hides the node's message, and
 * an "already known" (the node already has it) arrived as a rejection. The caller sent it again: double payment.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keccak256, type Hash, type Hex } from 'viem';
import { generatePrivateKey } from 'viem/accounts';
import { sendUsdc } from '@/server/treasury';

const NO_GAS = 'insufficient funds for gas * price + value: balance 0, tx cost 4500000000000000';

/**
 * What a node does when it receives the transaction: accepts it; accepts it but its response is lost (slow
 * RPC or dropped connection); or answers with an error.
 */
type Answer = 'accepts' | 'answer lost' | { error: string };

/** Responses of each node, in the order the app queries them. If pressed, it repeats the last one. */
let nodes: Answer[][];
let hosts: string[];
let received: { node: number; hash: Hash }[];
/** Response to the gas estimate, which comes before signing. */
let estimateGas: { result: string } | { error: { code: number; message: string } };

const BLOCK = {
  number: '0x10', hash: `0x${'1'.repeat(64)}`, parentHash: `0x${'2'.repeat(64)}`, timestamp: '0x1', baseFeePerGas: '0x3b9aca00',
  gasLimit: '0x1c9c380', gasUsed: '0x0', transactions: [], difficulty: '0x0', extraData: '0x', logsBloom: `0x${'0'.repeat(512)}`,
  miner: `0x${'0'.repeat(40)}`, mixHash: `0x${'0'.repeat(64)}`, nonce: '0x0000000000000000', receiptsRoot: `0x${'0'.repeat(64)}`,
  sha3Uncles: `0x${'0'.repeat(64)}`, size: '0x1', stateRoot: `0x${'0'.repeat(64)}`, totalDifficulty: '0x0',
  transactionsRoot: `0x${'0'.repeat(64)}`, uncles: [],
};

beforeEach(() => {
  process.env.TREASURY_PRIVATE_KEY = generatePrivateKey();
  hosts = [];
  received = [];
  estimateGas = { result: '0x186a0' };
  vi.stubGlobal('fetch', async (input: URL | string, init: RequestInit) => {
    const { host } = new URL(String(input));
    if (!hosts.includes(host)) hosts.push(host);
    const node = hosts.indexOf(host);
    const { id, method, params } = JSON.parse(String(init.body)) as { id: number; method: string; params: Hex[] };
    const reply = (body: object) => Response.json({ jsonrpc: '2.0', id, ...body });

    if (method === 'eth_sendRawTransaction') {
      const attempt = received.filter((r) => r.node === node).length;
      received.push({ node, hash: keccak256(params[0]) });
      const answer = nodes[node][Math.min(attempt, nodes[node].length - 1)];
      if (answer === 'answer lost') throw new TypeError('fetch failed');
      if (answer === 'accepts') return reply({ result: keccak256(params[0]) });
      return reply({ error: { code: -32000, message: answer.error } });
    }
    if (method === 'eth_estimateGas') return reply(estimateGas);
    const results: Record<string, unknown> = {
      eth_chainId: '0x13882', eth_getTransactionCount: '0x5', eth_getBlockByNumber: BLOCK, eth_gasPrice: '0x6fc23ac00',
      eth_maxPriorityFeePerGas: '0x6fc23ac00', eth_getTransactionReceipt: null, eth_getTransactionByHash: null,
    };
    return reply(method in results ? { result: results[method] } : { error: { code: -32601, message: `the method ${method} does not exist` } });
  });
});
afterEach(() => vi.unstubAllGlobals());

async function send() {
  let signed: Hash | null = null;
  const result = await sendUsdc('0x1111111111111111111111111111111111111111', 10_000_000n, (hash) => void (signed = hash));
  return { result, signed: signed as Hash | null };
}

describe('treasury send: did the transaction go out?', () => {
  it('a node accepts it: it went out', async () => {
    nodes = [['accepts']];
    const { result, signed } = await send();
    expect(result).toEqual({ state: 'broadcast', hash: signed });
    expect(received).toEqual([{ node: 0, hash: signed }]);
  });

  it('the node that took it does not answer and the others say they already have it: it went out', async () => {
    nodes = [['answer lost'], [{ error: 'already known' }], [{ error: 'already known' }]];
    const { result, signed } = await send();
    expect(result).toEqual({ state: 'broadcast', hash: signed });
  });

  it('the node that took it does not answer and the others say that nonce was already used: unknown', async () => {
    const error = 'nonce too low: next nonce 6, tx nonce 5';
    nodes = [['answer lost'], [{ error }], [{ error }]];
    const { result, signed } = await send();
    expect(result).toMatchObject({ state: 'unknown', hash: signed });
  });

  it('all reject it on validation: it did not go out, and the reason is the one the node gave', async () => {
    nodes = [[{ error: NO_GAS }], [{ error: NO_GAS }], [{ error: NO_GAS }]];
    const { result, signed } = await send();
    expect(result).toEqual({ state: 'rejected', hash: signed, error: NO_GAS });
  });

  it('one does not answer and the others reject it: unknown, because the first may have taken it', async () => {
    // The same node cannot take it back either: if pressed, its second answer would hide the doubt.
    nodes = [['answer lost', { error: NO_GAS }], [{ error: NO_GAS }], [{ error: NO_GAS }]];
    const { result, signed } = await send();
    expect(result).toMatchObject({ state: 'unknown', hash: signed });
  });

  it('a rejection that is not a validation failure gives no certainty', async () => {
    const error = 'replacement transaction underpriced';
    nodes = [[{ error }], [{ error }], [{ error }]];
    expect((await send()).result).toMatchObject({ state: 'unknown', error });
  });

  it('fails before signing: it did not go out and no node received it', async () => {
    nodes = [['accepts']];
    estimateGas = { error: { code: 3, message: 'execution reverted: ERC20: transfer amount exceeds balance' } };
    const { result, signed } = await send();
    expect(result).toMatchObject({ state: 'rejected', hash: null, error: expect.stringContaining('transfer amount exceeds balance') });
    expect(signed).toBeNull();
    expect(received).toEqual([]);
  });
});
