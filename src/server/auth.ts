import 'server-only';
import { NotFoundError, PrivyClient } from '@privy-io/node';
import { config } from './config';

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
  /** Dirección de la wallet embebida de Privy, leída del servidor de Privy (no del cliente). */
  walletAddress: `0x${string}` | null;
  isAdmin: boolean;
};

export async function requireUser(request: Request): Promise<SessionUser> {
  const header = request.headers.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) throw new AuthError(401, 'Missing access token');

  const client = privy(); // falla con ConfigError si falta PRIVY_APP_SECRET
  let userId: string;
  try {
    ({ user_id: userId } = await client.utils().auth().verifyAccessToken(token));
  } catch {
    throw new AuthError(401, 'Invalid or expired access token');
  }

  const { email, walletAddress } = accountsOf(await client.users()._get(userId));
  return { id: userId, email, walletAddress, isAdmin: !!email && config.adminEmails().includes(email) };
}

type PrivyUser = Awaited<ReturnType<ReturnType<PrivyClient['users']>['_get']>>;

/** Email y wallet embebida (Ethereum) de un usuario de Privy, tal como los tiene Privy. */
function accountsOf(user: PrivyUser) {
  let email: string | null = null;
  let walletAddress: `0x${string}` | null = null;
  for (const acc of user.linked_accounts) {
    if (acc.type === 'email' && 'address' in acc) email = acc.address.toLowerCase();
    if (
      acc.type === 'wallet' &&
      'connector_type' in acc &&
      acc.connector_type === 'embedded' &&
      'chain_type' in acc &&
      acc.chain_type === 'ethereum'
    ) {
      walletAddress = acc.address as `0x${string}`;
    }
  }

  return { email, walletAddress };
}

/**
 * Busca un usuario registrado por email en Privy (desde el servidor). `null` si no existe.
 * Devuelve la wallet porque el servidor la necesita como destino; nunca se manda al cliente.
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
