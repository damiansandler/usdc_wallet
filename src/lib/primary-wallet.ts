/**
 * The app uses one wallet per user: the first one Privy created for them. The server and the browser both choose
 * it with this rule, so the balance on screen, what gets signed and where the money arrives are the same wallet
 * even if the account has others (extra or imported ones).
 */
export function primaryWallet<T extends { imported: boolean; index: number | null }>(wallets: T[]): T | undefined {
  return [...wallets].sort((a, b) => Number(a.imported) - Number(b.imported) || (a.index ?? Infinity) - (b.index ?? Infinity))[0];
}
