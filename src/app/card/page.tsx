import WalletApp from '@/components/wallet-app';

// Toda la UI depende de la sesión de Privy en el cliente; no hay nada que prerenderizar.
export const instant = false;

export default function CardPage() {
  return <WalletApp view="card" />;
}
