'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useCreateWallet, useLoginWithEmail, usePrivy, useWallets } from '@privy-io/react-auth';
import type { Address } from 'viem';
import Link from 'next/link';
import { getUsdcBalance } from '@/lib/usdc';
import { useApi, type FaucetStatus } from '@/lib/api';
import { APP_NAME } from '@/lib/brand';
import { primaryWallet } from '@/lib/primary-wallet';
import { DEMO_UNAVAILABLE, demoCredentials, demoStatus, isDemoAccount, runDemoLogin, shouldStartDemo, stripDemoParam, wantsDemo, type DemoResult, type DemoStatus } from '@/lib/demo';
import { AddMoneySheet } from './flows/add-money';
import { SendSheet } from './flows/send';
import { WithdrawMexicoSheet } from './flows/withdraw-mexico';
import { SignInScreen } from './sign-in';
import { CardSection } from './card/card-section';
import { CardWidget } from './card/card-widget';
import { BorrowWidget } from './card/borrow-widget';
import { AccountMenu } from './home/account-menu';
import { ActivityView, RecentActivity } from './home/activity';
import { BalanceCard } from './home/balance';
import { FaucetRow, ReceiveSheet } from './home/receive';
import { Button } from './ui/button';
import { CardIcon, HomeIcon, ListIcon, Mark, Spinner } from './ui/icons';
import { Toast, useToast } from './ui/toast';

export type AppView = 'home' | 'transactions' | 'card';

export default function WalletApp({ view = 'home' }: { view?: AppView }) {
  const { ready, authenticated, user, logout } = usePrivy();
  const { wallets, ready: walletsReady } = useWallets();
  // The same wallet the server uses (src/lib/primary-wallet.ts), not just the first one connected.
  const mine = primaryWallet(
    (user?.linkedAccounts ?? []).flatMap((a) =>
      a.type === 'wallet' && a.connectorType === 'embedded' && a.chainType === 'ethereum' ? [{ address: a.address, imported: a.imported, index: a.walletIndex }] : [],
    ),
  );
  const embedded = wallets.find((w) => w.walletClientType === 'privy' && (!mine || w.address.toLowerCase() === mine.address.toLowerCase()));
  const address = embedded?.address as Address | undefined;

  const demo = useDemoLogin(ready, authenticated);

  // No session: full-width sign-in screen (except while the demo is signing in on its own).
  if (ready && !authenticated && demo !== 'running') return <SignInScreen notice={demo === 'failed' ? DEMO_UNAVAILABLE : null} />;
  if (!ready || demo === 'running')
    return (
      <CenteredNote>
        <Spinner className="w-6 h-6 text-hero" />
        <span className="sr-only">Loading…</span>
      </CenteredNote>
    );
  if (!walletsReady || !address) return <EnsureWallet walletsReady={walletsReady} hasLinkedWallet={!!user?.wallet} onLogout={logout} />;
  return <AppShell view={view} address={address} email={user?.email?.address ?? ''} onLogout={logout} />;
}

/**
 * "Launch demo" (spec 007, ADR 0016): with `?demo` in the URL and no session, it signs in on its own with the
 * Privy test account. Runs only once and only without a session: an open session is never replaced.
 */
function useDemoLogin(ready: boolean, authenticated: boolean): DemoStatus {
  const { sendCode, loginWithCode } = useLoginWithEmail();
  // Decided once, when the page opens (the server has no URL: it stays false and doesn't change what is rendered,
  // because while Privy isn't ready the loading screen shows anyway).
  const [creds] = useState(() =>
    typeof window !== 'undefined' && wantsDemo(window.location.search)
      ? // Written literally so Next inlines them at build time.
        demoCredentials({
          NEXT_PUBLIC_DEMO_EMAIL: process.env.NEXT_PUBLIC_DEMO_EMAIL,
          NEXT_PUBLIC_DEMO_CODE: process.env.NEXT_PUBLIC_DEMO_CODE,
          NEXT_PUBLIC_DEMO_IS_ADMIN: process.env.NEXT_PUBLIC_DEMO_IS_ADMIN,
        })
      : null,
  );
  const [result, setResult] = useState<DemoResult | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (!ready || typeof window === 'undefined' || !wantsDemo(window.location.search)) return;
    // `?demo` is removed right away (also with an open session): reloading or coming back after an error doesn't retry.
    window.history.replaceState(window.history.state, '', stripDemoParam(window.location.href));
    if (!shouldStartDemo({ ready, authenticated, started: started.current, creds })) return;
    started.current = true;
    void runDemoLogin({ sendCode, loginWithCode }, creds!).then(setResult);
  }, [ready, authenticated, creds, sendCode, loginWithCode]);

  return demoStatus({ authenticated, creds, result });
}

function CenteredNote({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen w-full flex-col items-center justify-center gap-5 bg-canvas px-6 text-center" aria-live="polite">
      <Mark size={44} tone="onLight" />
      {children}
    </div>
  );
}

// If the wallet doesn't show up within this time, offer retry and sign out instead of leaving the user stuck.
const WALLET_TIMEOUT_MS = 20_000;

/**
 * Waits for the embedded wallet and, if the user has none, creates it.
 * Code sign-in without Privy's window (`useLoginWithEmail`) does not always trigger
 * `createOnLogin`: a new user used to be stuck forever on "Creating your wallet…".
 */
function EnsureWallet({ walletsReady, hasLinkedWallet, onLogout }: { walletsReady: boolean; hasLinkedWallet: boolean; onLogout: () => void }) {
  const { createWallet } = useCreateWallet();
  const attempted = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);

  const create = useCallback(async () => {
    setError(null);
    try {
      await createWallet();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // If Privy says it already exists, it just needs to load: not an error for the user.
      if (!/already/i.test(msg)) setError(msg || 'Could not create your wallet');
    }
  }, [createWallet]);

  useEffect(() => {
    if (!walletsReady || hasLinkedWallet || attempted.current) return;
    attempted.current = true;
    void create();
  }, [walletsReady, hasLinkedWallet, create]);

  useEffect(() => {
    const t = setTimeout(() => setSlow(true), WALLET_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, []);

  return (
    <CenteredNote>
      <div className="flex flex-col items-center gap-2">
        {!error && <Spinner className="w-5 h-5 text-hero" />}
        <p className="text-lg font-semibold tracking-[-0.02em] text-ink">{error ? 'We could not create your wallet' : 'Creating your wallet…'}</p>
        {error && <p className="max-w-sm text-sm text-danger">{error}</p>}
      </div>
      {(error || slow) && (
        <div className="flex gap-2.5">
          <Button size="md" onClick={() => (hasLinkedWallet ? location.reload() : void create())}>
            Try again
          </Button>
          <Button size="md" variant="secondary" onClick={onLogout}>
            Log out
          </Button>
        </div>
      )}
    </CenteredNote>
  );
}

/* --------------------------------- Layout --------------------------------- */

const NAV: { view: AppView; href: string; label: string; icon: typeof HomeIcon }[] = [
  { view: 'home', href: '/', label: 'Home', icon: HomeIcon },
  { view: 'card', href: '/card', label: 'Card', icon: CardIcon },
  { view: 'transactions', href: '/transactions', label: 'Activity', icon: ListIcon },
];

/**
 * App structure (direction B):
 * - Mobile: on Home, blue band at the top (brand + account + balance) ending in a straight edge;
 *   on the other views, white bar. Bottom bar with Home / Card / Activity.
 * - Desktop: white side menu, account at the top right and a centered 880 px column
 *   (production structure).
 */
function AppShell({ view, address, email, onLogout }: { view: AppView; address: Address; email: string; onLogout: () => void }) {
  const api = useApi();
  const { toast, showToast } = useToast();
  const [balance, setBalance] = useState<string | null>(null);
  const [balanceError, setBalanceError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [faucet, setFaucet] = useState<FaucetStatus | null>(null);
  const [faucetError, setFaucetError] = useState<string | null>(null);
  const [sheet, setSheet] = useState<'add' | 'send' | 'withdraw' | 'wallet' | null>(null);
  /** Incremented to reload the activity after a change. */
  const [activityKey, setActivityKey] = useState(0);
  const isAdmin = !!faucet?.isAdmin;
  const canTransact = !!faucet && !faucet.isAdmin;
  // The admin account is the treasury: it has no card (the API rejects it too).
  // Until we know it isn't admin (the faucet state says so), "Card" isn't shown.
  const nav = NAV.filter((item) => item.view !== 'card' || canTransact);
  const home = view === 'home';

  const loadFaucet = useCallback(
    () =>
      api<FaucetStatus>('/api/faucet')
        .then((s) => {
          setFaucet(s);
          setFaucetError(null);
        })
        .catch((e: unknown) => setFaucetError(e instanceof Error ? e.message : 'Faucet unavailable')),
    [api],
  );
  useEffect(() => {
    loadFaucet();
  }, [loadFaucet]);
  // Without the role, Add, Send and Withdraw stay off: a failed first read is retried until it answers.
  useEffect(() => {
    if (faucet || !faucetError) return;
    const id = setInterval(loadFaucet, 5000);
    return () => clearInterval(id);
  }, [faucet, faucetError, loadFaucet]);

  const sync = useCallback(
    async (notify: boolean) => {
      setSyncing(true);
      setBalanceError(null);
      try {
        const value = await getUsdcBalance(address);
        setBalance(value);
        if (notify) showToast('Balance updated');
      } catch {
        setBalanceError('Could not read your balance. Try again.');
      } finally {
        setSyncing(false);
      }
    },
    [address, showToast],
  );

  useEffect(() => {
    let cancelled = false;
    getUsdcBalance(address)
      .then((value) => !cancelled && setBalance(value))
      .catch(() => !cancelled && setBalanceError('Could not read your balance. Try again.'));
    return () => {
      cancelled = true;
    };
  }, [address]);

  const copyAddress = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(address);
      showToast('Address copied');
      return true;
    } catch {
      showToast('Could not copy the address');
      return false;
    }
  }, [address, showToast]);

  const afterMovement = () => {
    sync(false);
    setActivityKey((k) => k + 1);
  };

  const account = (tone: 'light' | 'onHero') => <AccountMenu email={email} isAdmin={isAdmin} tone={tone} onManageWallet={() => setSheet('wallet')} onLogout={onLogout} />;

  return (
    // Mobile: white background under the blue (canvas); desktop: production's very light gray.
    <div className="min-h-screen w-full bg-white lg:bg-canvas lg:pl-64">
      {/* Sidebar (desktop) */}
      <aside className="fixed inset-y-0 left-0 hidden w-64 flex-col border-r border-line bg-white px-5 py-7 lg:flex">
        <Link href="/" className="flex items-center gap-3 px-2">
          <Mark size={34} tone="onLight" />
          <span className="text-lead font-semibold tracking-[-0.02em] text-ink">{APP_NAME}</span>
        </Link>
        <nav className="mt-9 flex flex-col gap-1" aria-label="Main">
          {nav.map((item) => {
            const active = item.view === view;
            const Icon = item.icon;
            return (
              <Link
                key={item.view}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={`flex h-11 items-center gap-3 rounded-2xl px-3 text-copy font-semibold transition-colors ${active ? 'bg-tint text-hero' : 'text-muted hover:bg-surface hover:text-ink'}`}
              >
                <Icon className="w-5 h-5" strokeWidth={active ? 2.2 : 1.9} />
                {item.label}
              </Link>
            );
          })}
        </nav>
      </aside>

      {/* Top bar: blue on the mobile Home (continues into the balance block), white elsewhere. */}
      <header
        className={`top-0 z-30 flex items-center justify-between gap-3 px-5 pb-3 pt-safe lg:sticky lg:border-0 lg:bg-canvas/90 lg:px-10 lg:pb-3 lg:pt-6 lg:backdrop-blur ${
          home ? 'relative bg-hero text-white' : 'sticky border-b border-line bg-white/95 text-ink backdrop-blur'
        }`}
      >
        <Link href="/" className="flex min-h-11 items-center gap-2.5 lg:hidden">
          <Mark size={30} tone={home ? 'onHero' : 'onLight'} />
          <span className="text-copy font-semibold tracking-[-0.02em]">{APP_NAME}</span>
        </Link>
        <span className="hidden lg:block" />
        <div className="lg:hidden">{account(home ? 'onHero' : 'light')}</div>
        <div className="hidden lg:block">{account('light')}</div>
      </header>

      {/*
        Tablet (768–1023): centered 640 px column instead of the stretched mobile design. On Home the max
        width is desktop-only: on tablet the balance's blue band runs edge to edge, continuing the header.
      */}
      <main className={`mx-auto flex w-full flex-col lg:max-w-[880px] pb-28 lg:px-10 lg:pb-12 ${home ? '' : 'gap-5 px-5 pt-5 md:max-w-[640px] lg:max-w-[880px] lg:pt-2'}`}>
        {home ? (
          <>
            {/* Page title for screen readers (before, the first one was "Borrow at 1.27%"). */}
            <h1 className="sr-only">Home</h1>
            <BalanceCard
              balance={balance}
              error={balanceError}
              syncing={syncing}
              isAdmin={isAdmin}
              accountError={!faucet && !!faucetError}
              canTransact={canTransact}
              onSync={() => sync(true)}
              onDeposit={() => setSheet('add')}
              onSend={() => setSheet('send')}
              onWithdraw={() => setSheet('withdraw')}
              onReceive={() => setSheet('wallet')}
            />
            {/* PM's request: Borrow next to the card on desktop (same width and height) and below on mobile. */}
            <div className="mx-auto flex w-full flex-col gap-4 px-5 pt-5 md:max-w-[640px] lg:max-w-none lg:gap-5 lg:px-0">
              {canTransact && (
                <div className="grid gap-4 lg:grid-cols-2 lg:gap-5">
                  <CardWidget refreshKey={activityKey} />
                  <BorrowWidget />
                </div>
              )}
              <RecentActivity refreshKey={activityKey} />
            </div>
          </>
        ) : view === 'card' ? (
          !canTransact ? (
            <p className="text-sm text-muted">{isAdmin ? "The treasury account doesn't have a card." : faucetError ? "We couldn't load your account. Trying again…" : 'Loading…'}</p>
          ) : (
            <Suspense fallback={<div className="b-shimmer h-64 rounded-3xl bg-surface" aria-busy />}>
              <CardSection onMovement={afterMovement} />
            </Suspense>
          )
        ) : (
          <ActivityView refreshKey={activityKey} />
        )}
      </main>

      {/* Bottom navigation (mobile) */}
      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 flex justify-around border-t border-line bg-white/95 px-4 pb-safe backdrop-blur md:justify-center md:gap-20 lg:hidden">
        {nav.map((item) => {
          const active = item.view === view;
          const Icon = item.icon;
          return (
            <Link
              key={item.view}
              href={item.href}
              aria-current={active ? 'page' : undefined}
              className={`flex min-h-14 min-w-16 flex-col items-center justify-center gap-1 text-xs font-semibold ${active ? 'text-hero' : 'text-muted'}`}
            >
              <Icon className="w-[22px] h-[22px]" strokeWidth={active ? 2.2 : 1.9} />
              {item.label}
            </Link>
          );
        })}
      </nav>

      {sheet === 'wallet' && (
        <ReceiveSheet
          address={address}
          isAdmin={isAdmin}
          onCopy={copyAddress}
          onClose={() => setSheet(null)}
          faucet={
            (faucet ? !faucet.isAdmin : !!faucetError) ? (
              <FaucetRow
                status={faucet}
                error={faucetError}
                request={() => api<{ txHash: `0x${string}`; amount: string }>('/api/faucet', { method: 'POST' })}
                onSettled={async () => {
                  await sync(false);
                  loadFaucet();
                  setActivityKey((k) => k + 1);
                }}
                showToast={showToast}
              />
            ) : null
          }
        />
      )}
      {sheet === 'add' && (
        <AddMoneySheet
          onClose={() => {
            setSheet(null);
            afterMovement();
          }}
        />
      )}
      {sheet === 'withdraw' && (
        <WithdrawMexicoSheet
          balance={balance}
          demo={isDemoAccount(email, process.env.NEXT_PUBLIC_DEMO_EMAIL)}
          onCashColombia={() => setSheet('send')}
          onClose={() => {
            setSheet(null);
            afterMovement();
          }}
        />
      )}
      {sheet === 'send' && (
        <SendSheet
          balance={balance}
          onClose={() => {
            setSheet(null);
            afterMovement();
          }}
        />
      )}

      <Toast message={toast} />
    </div>
  );
}
