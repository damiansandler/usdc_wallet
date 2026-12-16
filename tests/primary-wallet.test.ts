/** Which wallet is the user's when Privy has more than one: same rule on the server and in the browser. */
import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { primaryWallet } from '@/lib/primary-wallet';

const privy = vi.hoisted(() => ({ accounts: [] as unknown[] }));
vi.mock('@privy-io/node', async (orig) => ({
  ...(await orig<typeof import('@privy-io/node')>()),
  PrivyClient: class {
    utils = () => ({ auth: () => ({ verifyAccessToken: async () => ({ user_id: `did:privy:${randomUUID()}` }) }) });
    users = () => ({ _get: async (id: string) => ({ id, linked_accounts: privy.accounts }) });
  },
}));
vi.stubEnv('NEXT_PUBLIC_PRIVY_APP_ID', 'app');
vi.stubEnv('PRIVY_APP_SECRET', 'secret');
const { requireUser } = await import('@/server/auth');

const linked = (address: string, wallet_index: number, imported = false) => ({
  type: 'wallet', connector_type: 'embedded', chain_type: 'ethereum', address, wallet_index, imported,
});
const walletFor = async (...accounts: unknown[]) => {
  privy.accounts = accounts;
  return (await requireUser(new Request('http://x', { headers: { authorization: 'Bearer good' } }))).walletAddress;
};

describe('primary wallet', () => {
  it('is the first one created, in whatever order they come', () => {
    const a = { address: 'a', imported: false, index: 0 };
    const b = { address: 'b', imported: false, index: 1 };
    const imported = { address: 'c', imported: true, index: 0 };
    for (const list of [[a, b, imported], [imported, b, a], [b, imported, a]]) expect(primaryWallet(list)).toBe(a);
    expect(primaryWallet([imported])).toBe(imported);
    expect(primaryWallet([])).toBeUndefined();
  });

  it('the server chooses it with the same rule', async () => {
    expect(await walletFor(linked('0xfirst', 0), linked('0xsecond', 1))).toBe('0xfirst');
    expect(await walletFor(linked('0xfirst', 0), linked('0ximported', 0, true))).toBe('0xfirst');
    expect(await walletFor({ ...linked('0xsolana', 0), chain_type: 'solana' })).toBeNull();
  });
});
