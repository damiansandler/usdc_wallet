import 'server-only';
import { isDemoAccount } from '@/lib/demo';

/**
 * Is this the demo account, shared by every visitor (ADR 0016)? Whoever someone sent money to (email,
 * Bre-B key, holder) would be seen by the next visitor, so for that account it is not returned. It is omitted on the
 * server and not on the screen: its credentials are public and anyone can read the responses.
 */
export function isSharedAccount(user: { email: string | null }): boolean {
  return isDemoAccount(user.email ?? undefined, process.env.NEXT_PUBLIC_DEMO_EMAIL);
}

/** How the other party is named when we cannot say who they are. */
export const SOMEONE = 'a USDC Wallet user';
export const SOME_BANK = 'a bank account';
