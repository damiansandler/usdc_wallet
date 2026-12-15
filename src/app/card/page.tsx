import WalletApp from '@/components/wallet-app';

// The whole UI depends on the Privy session in the client; there is nothing to prerender.
export const instant = false;

export default function CardPage() {
  return <WalletApp view="card" />;
}
