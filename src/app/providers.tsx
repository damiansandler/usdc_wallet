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
        // The signing window belongs to Privy: at least give it the app's blue and brand (critique 2026-11-23, PM's decision).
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
