'use client';

import { PrivyProvider } from '@privy-io/react-auth';
import { polygonAmoy } from 'viem/chains';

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
        embeddedWallets: {
          ethereum: { createOnLogin: 'users-without-wallets' },
        },
      }}
    >
      {children}
    </PrivyProvider>
  );
}
