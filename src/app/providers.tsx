'use client';

import { PrivyProvider } from '@privy-io/react-auth';
import { polygonAmoy } from 'viem/chains';
import { Mark } from '@/components/ui/icons';

export default function Providers({ children }: { children: React.ReactNode }) {
  const appId = process.env.NEXT_PUBLIC_PRIVY_APP_ID;

  if (!appId) {
    return (
      <main className="p-8 text-red-600">
        Missing <code>NEXT_PUBLIC_PRIVY_APP_ID</code> in <code>.env.local</code>.
      </main>
    );
  }

  return (
    <PrivyProvider
      appId={appId}
      config={{
        loginMethods: ['email'],
        defaultChain: polygonAmoy,
        supportedChains: [polygonAmoy],
        // La ventana de firma es de Privy: al menos lleva el azul y la marca de la app (critique 2026-11-23, decisión del PM).
        appearance: { theme: 'light', accentColor: '#1B4E9B', logo: <Mark size={40} tone="onLight" /> },
        embeddedWallets: {
          ethereum: { createOnLogin: 'users-without-wallets' },
        },
      }}
    >
      {children}
    </PrivyProvider>
  );
}
