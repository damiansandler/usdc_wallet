import 'server-only';
import { NotFoundError, PrivyClient } from '@privy-io/node';
import { primaryWallet } from '@/lib/primary-wallet';
import { config } from './config';
import { limitRequests } from './rate-limit';

const globalForPrivy = globalThis as unknown as { __privy?: PrivyClient };

function privy(): PrivyClient {
  return (globalForPrivy.__privy ??= new PrivyClient({
    appId: config.privyAppId(),
    appSecret: config.privyAppSecret(),
  }));
}

export class AuthError extends Error {
  constructor(public status: 401 | 403, message: string) {
    super(message);
  }
}

export type SessionUser = {
  id: string;
  email: string | null;
  /** Address of the Privy embedded wallet, read from Privy's server (not from the client). */
  walletAddress: `0x${string}` | null;
  isAdmin: boolean;
};

export async function requireUser(request: Request): Promise<SessionUser> {
  const header = request.headers.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) throw new AuthError(401, 'Missing access token');

  const client = privy(); // fails with ConfigError if PRIVY_APP_SECRET is missing
  let userId: string;
  try {
    ({ user_id: userId } = await client.utils().auth().verifyAccessToken(token));
  } catch {
    throw new AuthError(401, 'Invalid or expired access token');
  }
  // Before asking Privy for the account, which is the slow part and has its own limits.
  await limitRequests(userId, 'any');

  const { email, walletAddress } = accountsOf(await client.users()._get(userId));
  return { id: userId, email, walletAddress, isAdmin: !!email && config.adminEmails().includes(email) };
}

type PrivyUser = Awaited<ReturnType<ReturnType<PrivyClient['users']>['_get']>>;

/** Email and embedded (Ethereum) wallet of a Privy user, as Privy has them. */
function accountsOf(user: PrivyUser) {
  let email: string | null = null;
  const wallets: { address: string; imported: boolean; index: number }[] = [];
  for (const acc of user.linked_accounts) {
    if (acc.type === 'email' && 'address' in acc) email = acc.address.toLowerCase();
    if (
      acc.type === 'wallet' &&
      'connector_type' in acc &&
      acc.connector_type === 'embedded' &&
      'chain_type' in acc &&
      acc.chain_type === 'ethereum' &&
      'wallet_index' in acc
    ) {
      wallets.push({ address: acc.address, imported: acc.imported, index: acc.wallet_index });
    }
  }
  const walletAddress = (primaryWallet(wallets)?.address ?? null) as `0x${string}` | null;

  return { email, walletAddress };
}

/**
 * Looks up a registered user by email in Privy (from the server). `null` if not found.
 * Returns the wallet because the server needs it as the destination; it is never sent to the client.
 */
export async function findUserByEmail(email: string): Promise<{ id: string; email: string; walletAddress: `0x${string}` | null; isAdmin: boolean } | null> {
  let user: PrivyUser;
  try {
    user = await privy().users().getByEmailAddress({ address: email });
  } catch (e) {
    if (e instanceof NotFoundError) return null;
    throw e;
  }
  const accounts = accountsOf(user);
  const found = accounts.email ?? email;
  return { id: user.id, email: found, walletAddress: accounts.walletAddress, isAdmin: config.adminEmails().includes(found) };
}

export async function requireAdmin(request: Request): Promise<SessionUser> {
  const user = await requireUser(request);
  if (!user.isAdmin) throw new AuthError(403, 'Admins only');
  return user;
}
