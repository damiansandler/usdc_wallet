'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useCreateWallet, usePrivy, useWallets } from '@privy-io/react-auth';
import type { Address } from 'viem';
import Link from 'next/link';
import { getUsdcBalance, waitForTx } from '@/lib/usdc';
import { ApiError, useApi, type FaucetStatus } from '@/lib/api';
import { useDialog } from '@/lib/use-dialog';
import { AddFundsSheet } from './add-funds';
import { SendSheet } from './send';
import { WithdrawMxSheet } from './withdraw-mx';
import { SignInScreen } from './sign-in';
import { APP_NAME } from '@/lib/brand';
import { CardSection } from './card/card-section';
import { CardWidget } from './card/card-widget';
import { BorrowWidget } from './card/borrow-widget';

const EXPLORER = 'https://amoy.polygonscan.com';

export type AppView = 'home' | 'transactions' | 'card';

export default function WalletApp({ view = 'home' }: { view?: AppView }) {
  const { ready, authenticated, user, logout } = usePrivy();
  const { wallets, ready: walletsReady } = useWallets();
  const embedded = wallets.find((w) => w.walletClientType === 'privy');
  const address = embedded?.address as Address | undefined;

  // Sin sesión: pantalla de ingreso a ancho completo.
  if (ready && !authenticated) return <SignInScreen />;
  if (!ready) return <CenteredNote>Loading…</CenteredNote>;
  if (!walletsReady || !address) return <EnsureWallet walletsReady={walletsReady} hasLinkedWallet={!!user?.wallet} onLogout={logout} />;
  return <AppShell view={view} address={address} email={user?.email?.address ?? ''} onLogout={logout} />;
}

function CenteredNote({ children }: { children: React.ReactNode }) {
  return <div className="w-full min-h-screen flex flex-col gap-4 items-center justify-center text-sm text-slate-500 bg-slate-50">{children}</div>;
}

// Si la wallet no aparece en este tiempo, se ofrecen reintentar y salir en vez de dejar al usuario trancado.
const WALLET_TIMEOUT_MS = 20_000;

/**
 * Espera la wallet embebida y, si el usuario no tiene ninguna, la crea.
 * El ingreso con código sin la ventana de Privy (`useLoginWithEmail`) no siempre dispara
 * `createOnLogin`: un usuario nuevo quedaba para siempre en "Creating your wallet…".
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
      // Si Privy dice que ya existe, solo falta que cargue: no es un error para el usuario.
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
      <span>{error ? 'We could not create your wallet.' : 'Creating your wallet…'}</span>
      {error && <span className="max-w-sm text-center text-xs text-rose-600">{error}</span>}
      {(error || slow) && (
        <div className="flex gap-2">
          <button type="button" onClick={() => (hasLinkedWallet ? location.reload() : void create())} className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold">
            Try again
          </button>
          <button type="button" onClick={onLogout} className="px-4 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700">
            Sign out
          </button>
        </div>
      )}
    </CenteredNote>
  );
}

/* --------------------------------- Layout --------------------------------- */

const NAV: { view: AppView; href: string; label: string; icon: (p: IconProps) => React.ReactNode }[] = [
  { view: 'home', href: '/', label: 'Home', icon: HomeIcon },
  { view: 'card', href: '/card', label: 'Cards', icon: CardIcon },
  { view: 'transactions', href: '/transactions', label: 'Transactions', icon: ListIcon },
];

/**
 * Estructura de la app: menú lateral (escritorio), barra superior con la cuenta y el contenido.
 * En celular el menú lateral se reemplaza por una barra inferior.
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
  /** Se incrementa para recargar los movimientos después de un cambio. */
  const [activityKey, setActivityKey] = useState(0);
  const isAdmin = !!faucet?.isAdmin;
  const canTransact = !!faucet && !faucet.isAdmin;
  // La cuenta admin es la tesorería: no tiene tarjeta (la API también la rechaza).
  // Hasta saber que no es admin (el estado del faucet lo dice), "Card" no se muestra.
  const nav = NAV.filter((item) => item.view !== 'card' || canTransact);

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

  const sync = useCallback(
    async (notify: boolean) => {
      setSyncing(true);
      setBalanceError(null);
      try {
        const value = await getUsdcBalance(address);
        setBalance(value);
        if (notify) showToast(`Balance updated: ${formatUsdc(value)} USDC`);
      } catch {
        setBalanceError('Could not read the balance from Polygon Amoy.');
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
      .catch(() => !cancelled && setBalanceError('Could not read the balance from Polygon Amoy.'));
    return () => {
      cancelled = true;
    };
  }, [address]);

  const copyAddress = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(address);
      showToast('Address copied to clipboard');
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

  return (
    <div className="w-full min-h-screen bg-slate-50 lg:pl-64">
      {/* Menú lateral (escritorio) */}
      <aside className="hidden lg:flex fixed inset-y-0 left-0 w-64 flex-col bg-white border-r border-slate-200/80 px-5 py-6">
        <Link href="/" className="flex items-center gap-2.5 px-2">
          <span className="w-9 h-9 rounded-xl bg-slate-900 flex items-center justify-center shadow-sm">
            <HexIcon className="w-[18px] h-[18px] text-emerald-400" />
          </span>
          <span className="text-base font-bold tracking-tight text-slate-900">{APP_NAME}</span>
        </Link>
        <div className="mt-6 mb-4 h-px bg-slate-100" />
        <nav className="flex flex-col gap-1">
          {nav.map((item) => {
            const active = item.view === view;
            const Icon = item.icon;
            return (
              <Link
                key={item.view}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-semibold transition-colors ${
                  active ? 'bg-slate-100 text-slate-900' : 'text-slate-500 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon className="w-[18px] h-[18px]" />
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="mt-auto px-2">
          <NetworkBadge />
        </div>
      </aside>

      {/* Barra superior */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-3 px-5 lg:px-10 pt-safe lg:pt-6 pb-3 bg-slate-50/85 backdrop-blur">
        <Link href="/" className="lg:hidden flex items-center gap-2">
          <span className="w-8 h-8 rounded-lg bg-slate-900 flex items-center justify-center">
            <HexIcon className="w-4 h-4 text-emerald-400" />
          </span>
          <span className="text-sm font-bold tracking-tight text-slate-900">{APP_NAME}</span>
        </Link>
        <span className="hidden lg:block" />
        <AccountMenu email={email} isAdmin={isAdmin} onManageWallet={() => setSheet('wallet')} onLogout={onLogout} />
      </header>

      {/* Contenido */}
      <main className="mx-auto w-full max-w-[60rem] px-5 lg:px-10 pt-2 lg:pt-6 pb-28 lg:pb-12 flex flex-col gap-5">
        {view === 'home' ? (
          <>
            <BalanceCard
              balance={balance}
              error={balanceError}
              syncing={syncing}
              isAdmin={isAdmin}
              canTransact={canTransact}
              onSync={() => sync(true)}
              onDeposit={() => setSheet('add')}
              onSend={() => setSheet('send')}
              onWithdraw={() => setSheet('withdraw')}
              onReceive={() => setSheet('wallet')}
            />
            {canTransact ? (
              <>
                <div className="grid gap-5 lg:grid-cols-2">
                  <CardWidget refreshKey={activityKey} />
                  <BorrowWidget />
                </div>
                <TransactionList title="Last transactions" limit={3} refreshKey={activityKey} viewAllHref="/transactions" />
              </>
            ) : (
              <TransactionList title="Last transactions" limit={3} refreshKey={activityKey} viewAllHref="/transactions" />
            )}
          </>
        ) : view === 'card' ? (
          !canTransact ? (
            <p className="text-sm text-slate-500">{isAdmin ? "The treasury account doesn't have a card." : faucetError ? 'Could not load your account. Try again.' : 'Loading…'}</p>
          ) : (
            <>
              <Suspense fallback={<div className="h-64 rounded-3xl bg-white animate-pulse" aria-busy />}>
                <CardSection onMovement={afterMovement} />
              </Suspense>
            </>
          )
        ) : (
          <>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Transactions</h1>
            <TransactionList title="All transactions" limit={50} refreshKey={activityKey} />
          </>
        )}
      </main>

      {/* Navegación inferior (celular) */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur border-t border-slate-200 pb-safe pt-2 px-6 flex justify-around">
        {nav.map((item) => {
          const active = item.view === view;
          const Icon = item.icon;
          return (
            <Link
              key={item.view}
              href={item.href}
              aria-current={active ? 'page' : undefined}
              className={`flex flex-col items-center gap-0.5 px-4 py-1 text-[11px] font-semibold ${active ? 'text-slate-900' : 'text-slate-500'}`}
            >
              <Icon className="w-5 h-5" />
              {item.label}
            </Link>
          );
        })}
      </nav>

      {sheet === 'wallet' && (
        <ManageWalletDialog
          address={address}
          isAdmin={isAdmin}
          onCopy={copyAddress}
          onClose={() => setSheet(null)}
          faucet={
            (faucet ? !faucet.isAdmin : !!faucetError) ? (
              <FaucetCard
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
        <AddFundsSheet
          onClose={() => {
            setSheet(null);
            afterMovement();
          }}
        />
      )}
      {sheet === 'withdraw' && (
        <WithdrawMxSheet
          balance={balance}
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

/* ------------------------------ Saldo y acciones ----------------------------- */

function BalanceCard(props: {
  balance: string | null;
  error: string | null;
  syncing: boolean;
  isAdmin: boolean;
  canTransact: boolean;
  onSync: () => void;
  onDeposit: () => void;
  onSend: () => void;
  onWithdraw: () => void;
  onReceive: () => void;
}) {
  const disabledTitle = 'The treasury account cannot deposit or send';
  return (
    <section className="relative overflow-hidden rounded-3xl bg-white border border-slate-200/80 shadow-glow-blue px-6 py-8 lg:px-10 lg:py-10">
      <div className="pointer-events-none absolute -top-24 -left-16 w-72 h-72 rounded-full bg-usdc/10 blur-3xl" />
      <div className="pointer-events-none absolute -bottom-24 right-0 w-64 h-64 rounded-full bg-emerald-400/10 blur-3xl" />
      <div className="relative flex flex-col lg:flex-row lg:items-center lg:justify-between gap-8">
        <div className="text-center lg:text-left">
          <div className="flex items-center justify-center lg:justify-start gap-2">
            <span className="text-sm font-medium text-slate-500">Balance · USDC</span>
            <button
              type="button"
              onClick={props.onSync}
              disabled={props.syncing}
              title="Sync live balance"
              aria-label="Sync live balance"
              className="w-6 h-6 rounded-full inline-flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors disabled:opacity-60"
            >
              <RefreshIcon className={`w-3.5 h-3.5 ${props.syncing ? 'animate-spin' : ''}`} />
            </button>
            {props.isAdmin && (
              <Link
                href="/admin"
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-900 text-white text-[10px] font-bold uppercase tracking-wider hover:bg-slate-700"
              >
                <ShieldIcon className="w-3 h-3 text-emerald-400" />
                Admin
              </Link>
            )}
          </div>
          <p className="mt-2 text-5xl lg:text-6xl font-semibold tracking-tight text-slate-900 tabular-nums">
            {props.balance === null ? '—' : `$${formatBalance(props.balance)}`}
          </p>
          {props.error && <p className="mt-2 text-xs font-medium text-rose-600">{props.error}</p>}
        </div>

        <div className="flex items-start justify-center gap-6 lg:gap-8">
          <ActionButton label="Deposit" onClick={props.onDeposit} disabled={!props.canTransact} title={props.canTransact ? 'Add funds with a card' : disabledTitle} primary>
            <ArrowDown className="w-5 h-5" />
          </ActionButton>
          <ActionButton label="Send" onClick={props.onSend} disabled={!props.canTransact} title={props.canTransact ? 'Send cash to Colombia or USDC to another user' : disabledTitle}>
            <ArrowUpRight className="w-5 h-5" />
          </ActionButton>
          {/* Retirar es solo para usuarios: la tesorería (admin) no lo ve. */}
          {!props.isAdmin && (
            <ActionButton label="Withdraw" onClick={props.onWithdraw} disabled={!props.canTransact} title="Withdraw to your own card in Mexico">
              <ArrowDown className="w-5 h-5 rotate-180" />
            </ActionButton>
          )}
          <ActionButton label="Receive" onClick={props.onReceive} title="Show your wallet address">
            <QrIcon className="w-5 h-5" />
          </ActionButton>
        </div>
      </div>
    </section>
  );
}

function ActionButton({
  label,
  onClick,
  disabled,
  title,
  primary,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  title?: string;
  primary?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} title={title} className="group flex flex-col items-center gap-2 disabled:cursor-not-allowed">
      <span
        className={`w-14 h-14 rounded-full flex items-center justify-center transition-all group-active:scale-95 group-disabled:opacity-40 ${
          primary
            ? 'bg-slate-900 text-white shadow-lg shadow-slate-900/15 group-hover:bg-slate-800'
            : 'bg-white text-slate-900 border border-slate-200 shadow-sm group-hover:border-slate-300 group-hover:bg-slate-50'
        }`}
      >
        {children}
      </span>
      <span className="text-sm font-medium text-slate-700 group-disabled:opacity-50">{label}</span>
    </button>
  );
}

/* --------------------------------- Cuenta --------------------------------- */

function AccountMenu({
  email,
  isAdmin,
  onManageWallet,
  onLogout,
}: {
  email: string;
  isAdmin: boolean;
  onManageWallet: () => void;
  onLogout: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const item = 'w-full flex items-center gap-3 px-3 py-2.5 text-sm font-medium rounded-xl transition-colors text-left';

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2.5 pl-1.5 pr-3 py-1.5 rounded-full bg-white hover:bg-slate-50 border border-slate-200 shadow-card-subtle transition-all active:scale-[0.98]"
      >
        <span className="w-8 h-8 rounded-full bg-slate-900 flex items-center justify-center text-white text-[11px] font-semibold tracking-wider">{initials(email)}</span>
        <span className="hidden sm:flex flex-col items-start leading-tight">
          <span className="text-[11px] font-medium text-slate-500">{isAdmin ? 'Admin · Treasury' : 'Personal'}</span>
          <span className="text-xs font-semibold text-slate-900 max-w-[180px] truncate">{email}</span>
        </span>
        <ChevronDown className={`w-4 h-4 text-slate-500 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div role="menu" className="absolute right-0 mt-2 w-72 rounded-2xl bg-white border border-slate-200 shadow-popover p-2 z-50 animate-[fade-up_0.15s_ease-out]">
          <div className="px-3 pt-2 pb-3">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Account</p>
            <div className="mt-2 flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2.5">
              <span className="text-sm font-semibold text-slate-900 truncate">{email}</span>
              <span className="shrink-0 px-2 py-0.5 rounded-full bg-usdc/10 text-usdc text-[10px] font-bold">{isAdmin ? 'Admin' : 'Personal'}</span>
            </div>
          </div>
          <div className="h-px bg-slate-100 mx-2" />
          <div className="py-1">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onManageWallet();
              }}
              className={`${item} text-slate-700 hover:bg-slate-50`}
            >
              <WalletIcon className="w-4 h-4 text-slate-500" />
              Manage wallet
            </button>
            {isAdmin && (
              <Link href="/admin" role="menuitem" className={`${item} text-slate-700 hover:bg-slate-50`}>
                <ShieldIcon className="w-4 h-4 text-slate-500" />
                Admin · Treasury
              </Link>
            )}
          </div>
          <div className="h-px bg-slate-100 mx-2" />
          <div className="pt-1">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onLogout();
              }}
              className={`${item} text-rose-600 hover:bg-rose-50`}
            >
              <LogoutIcon className="w-4 h-4 text-rose-500" />
              Log out
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Dirección de la wallet, Polygonscan y faucet de prueba. Se abre desde el menú de la cuenta o Receive. */
function ManageWalletDialog({
  address,
  isAdmin,
  onCopy,
  onClose,
  faucet,
}: {
  address: Address;
  isAdmin: boolean;
  onCopy: () => Promise<boolean>;
  onClose: () => void;
  faucet: React.ReactNode;
}) {
  const [copied, setCopied] = useState(false);

  const dialogRef = useDialog<HTMLDivElement>(onClose);

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/40 backdrop-blur-[2px] p-0 sm:p-6" onClick={onClose}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal
        aria-label="Manage wallet"
        onClick={(e) => e.stopPropagation()}
        className="outline-none w-full sm:max-w-md max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl p-6 pb-safe sm:pb-6 animate-[fade-up_0.2s_ease-out]"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold tracking-tight text-slate-900">Manage wallet</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600 inline-flex items-center justify-center"
          >
            ✕
          </button>
        </div>

        <section className="mt-5 rounded-2xl border border-slate-200 p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-500">Wallet address</span>
            <NetworkBadge />
          </div>
          <p className="mt-3 font-mono text-sm font-semibold text-slate-900 break-all leading-relaxed">{address}</p>
          <p className="mt-1 text-[11px] text-slate-500">Only send USDC on Polygon to this address.</p>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={async () => {
                if (await onCopy()) {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                }
              }}
              className="h-11 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold inline-flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
            >
              {copied ? <CheckIcon className="w-4 h-4 text-emerald-400" /> : <CopyIcon className="w-4 h-4" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
            <a
              href={`${EXPLORER}/address/${address}`}
              target="_blank"
              rel="noopener noreferrer"
              className="h-11 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-900 text-sm font-bold inline-flex items-center justify-center gap-1.5 active:scale-[0.98] transition-all"
            >
              Polygonscan
              <ArrowUpRight className="w-3.5 h-3.5 text-slate-500" />
            </a>
          </div>
        </section>

        {faucet && <div className="mt-4">{faucet}</div>}

        {isAdmin && (
          <Link
            href="/admin"
            className="mt-4 flex items-center justify-between rounded-2xl border border-slate-200 px-4 py-3 text-sm font-semibold text-slate-900 hover:bg-slate-50"
          >
            <span className="flex items-center gap-2">
              <ShieldIcon className="w-4 h-4 text-slate-500" />
              Treasury admin
            </span>
            <ArrowUpRight className="w-4 h-4 text-slate-500" />
          </Link>
        )}
      </div>
    </div>
  );
}

type FaucetPhase =
  | { kind: 'idle' }
  | { kind: 'sending' }
  | { kind: 'confirming'; hash: `0x${string}`; amount: string; since: number }
  | { kind: 'done'; hash: `0x${string}`; amount: string }
  | { kind: 'slow'; hash: `0x${string}` };

function FaucetCard({
  status,
  error,
  request,
  onSettled,
  showToast,
}: {
  status: FaucetStatus | null;
  error: string | null;
  request: () => Promise<{ txHash: `0x${string}`; amount: string }>;
  onSettled: () => Promise<void>;
  showToast: (m: string) => void;
}) {
  const [phase, setPhase] = useState<FaucetPhase>({ kind: 'idle' });
  const [message, setMessage] = useState<string | null>(null);
  const elapsed = useElapsed(phase.kind === 'confirming' ? phase.since : null);

  const busy = phase.kind === 'sending' || phase.kind === 'confirming';
  const remaining = status ? Number(status.remaining) : 0;
  const canRequest = !!status && !status.paused && remaining >= Number(status.drip) && !busy;

  async function onClick() {
    setMessage(null);
    setPhase({ kind: 'sending' });
    let res: { txHash: `0x${string}`; amount: string };
    try {
      res = await request();
    } catch (e) {
      setPhase({ kind: 'idle' });
      const msg =
        e instanceof ApiError && e.body.reason === 'cooldown'
          ? 'Wait a few seconds and try again.'
          : e instanceof Error
            ? e.message
            : 'Request failed';
      setMessage(msg);
      showToast(msg);
      onSettled();
      return;
    }

    // Desde acá la transacción ya tiene hash: nunca se muestra como "failed" por una demora.
    setPhase({ kind: 'confirming', hash: res.txHash, amount: res.amount, since: Date.now() });
    try {
      const receipt = await waitForTx(res.txHash);
      if (receipt.status !== 'success') throw new Error('reverted');
      setPhase({ kind: 'done', hash: res.txHash, amount: res.amount });
      showToast(`Received ${res.amount} USDC`);
    } catch (e) {
      if (e instanceof Error && e.message === 'reverted') {
        setPhase({ kind: 'idle' });
        setMessage('The transaction was reverted on-chain.');
      } else {
        setPhase({ kind: 'slow', hash: res.txHash });
      }
    }
    await onSettled();
  }

  let hint: string;
  if (error) hint = error;
  else if (!status) hint = 'Loading…';
  else if (status.paused) hint = 'Faucet paused by the admin.';
  else if (remaining < Number(status.drip))
    hint = `Daily limit reached. Available again ${status.nextAllowedAt ? timeFrom(status.nextAllowedAt) : 'later'}.`;
  else hint = `${formatUsdc(status.remaining)} of ${formatUsdc(status.maxPerDay)} USDC left today`;

  const progress =
    phase.kind === 'sending'
      ? { text: 'Sending transaction…', tone: 'text-slate-600' }
      : phase.kind === 'confirming'
        ? { text: `Confirming on Polygon… ${elapsed}s`, tone: 'text-slate-600' }
        : phase.kind === 'done'
          ? { text: `Received ${phase.amount} USDC`, tone: 'text-emerald-700' }
          : phase.kind === 'slow'
            ? { text: 'Taking longer than usual. It will arrive; check Polygonscan.', tone: 'text-amber-700' }
            : null;

  const txHash = phase.kind === 'confirming' || phase.kind === 'done' || phase.kind === 'slow' ? phase.hash : null;

  return (
    <section className="rounded-2xl bg-white border border-slate-200/90 p-4 shadow-sm">
      <div className="flex items-center justify-between mb-3">
        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Test Faucet</span>
        <span className="text-[10px] font-mono text-slate-500">testnet only</span>
      </div>
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0 text-emerald-600 shadow-sm">
            {phase.kind === 'done' ? <CheckIcon className="w-4 h-4" /> : <DropIcon className="w-4 h-4" />}
          </div>
          <div className="min-w-0">
            <p className="text-xs font-bold text-slate-900">Get {status ? formatUsdc(status.drip) : '…'} test USDC</p>
            <p
              aria-live="polite"
              className={`text-[11px] font-medium truncate ${
                progress ? progress.tone : error || message ? 'text-rose-600' : 'text-slate-500'
              }`}
            >
              {progress?.text ?? message ?? hint}
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={!canRequest}
          aria-busy={busy}
          onClick={onClick}
          className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-xl bg-slate-900 hover:bg-slate-800 text-white active:scale-95 transition-all shadow-sm disabled:cursor-not-allowed disabled:bg-slate-400"
        >
          {busy && <Spinner className="w-3.5 h-3.5" />}
          {phase.kind === 'sending' ? 'Sending' : phase.kind === 'confirming' ? 'Confirming' : 'Request'}
        </button>
      </div>

      {busy && (
        <div className="mt-3 h-1 w-full rounded-full bg-slate-100 overflow-hidden">
          <div className="h-full w-1/3 rounded-full bg-emerald-500/70 animate-[faucet-progress_1.2s_ease-in-out_infinite]" />
        </div>
      )}

      {txHash && (
        <a
          href={`${EXPLORER}/tx/${txHash}`}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-[11px] font-medium text-slate-500 hover:text-slate-900"
        >
          <span>{phase.kind === 'done' ? 'Last transfer' : 'View transaction'}</span>
          <span className="font-mono">{shortAddress(txHash)} ↗</span>
        </a>
      )}
    </section>
  );
}

/** Segundos transcurridos desde `since` (se actualiza cada segundo). */
function useElapsed(since: number | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (since === null) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [since]);
  return since === null ? 0 : Math.max(0, Math.floor((now - since) / 1000));
}

function Spinner({ className }: IconProps) {
  return (
    <svg className={`${className ?? ''} animate-spin`} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

type ActivityItem = {
  id: string;
  type: 'deposit' | 'transfer';
  amountUsdc: string;
  status: 'pending' | 'confirmed' | 'processing' | 'sent_sandbox' | 'delivered' | 'failed';
  description: string;
  /** Título propio (ej. "Card purchase"); si falta, Deposit / Transfer según el tipo. */
  title?: string;
  txHash: string | null;
  createdAt: number;
};

const ACTIVITY_STATUS: Record<ActivityItem['status'], { label: string; dot: string }> = {
  pending: { label: 'Pending', dot: 'bg-amber-400' },
  processing: { label: 'Processing', dot: 'bg-amber-400' },
  confirmed: { label: 'Confirmed', dot: 'bg-emerald-500' },
  sent_sandbox: { label: 'Sent (sandbox)', dot: 'bg-emerald-500' },
  delivered: { label: 'Delivered', dot: 'bg-emerald-500' },
  failed: { label: 'Failed', dot: 'bg-rose-500' },
};

/** Movimientos: Deposit (entra USDC) y Transfer (sale USDC). */
function TransactionList({ title, limit, refreshKey, viewAllHref }: { title: string; limit: number; refreshKey: number; viewAllHref?: string }) {
  const api = useApi();
  const [items, setItems] = useState<ActivityItem[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      api<{ items: ActivityItem[] }>(`/api/activity?limit=${limit}`)
        .then((r) => {
          if (cancelled) return;
          setItems(r.items);
          setError(false);
          // Mientras haya algo en curso, se actualiza solo.
          if (r.items.some((i) => i.status === 'pending' || i.status === 'processing')) timer = setTimeout(load, 4000);
        })
        .catch(() => !cancelled && setError(true));
    load();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [api, refreshKey, limit]);

  return (
    <section className="rounded-3xl bg-white border border-slate-200/80 px-6 py-5 lg:px-8 lg:py-6">
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-lg font-semibold tracking-tight text-slate-900 text-balance">{title}</h2>
        {viewAllHref && (
          <Link href={viewAllHref} className="text-sm font-semibold text-usdc hover:underline">
            View all
          </Link>
        )}
      </div>
      {error && !items ? (
        <p className="py-3 border-t border-slate-100 text-sm text-rose-600">Could not load transactions.</p>
      ) : !items ? (
        <p className="py-3 border-t border-slate-100 text-sm text-slate-500">Loading…</p>
      ) : items.length === 0 ? (
        <p className="py-3 border-t border-slate-100 text-sm text-slate-500">No transactions yet.</p>
      ) : (
        <ul>
          {items.map((it) => {
            const deposit = it.type === 'deposit';
            const st = ACTIVITY_STATUS[it.status];
            const row = (
              <>
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 shadow-sm ${
                      deposit ? 'bg-emerald-50 border-emerald-200 text-emerald-600' : 'bg-slate-50 border-slate-200 text-slate-700'
                    }`}
                  >
                    {deposit ? <ArrowDown className="w-4 h-4" /> : <ArrowUp className="w-4 h-4" />}
                  </div>
                  <div className="flex flex-col min-w-0">
                    <span className="text-sm font-semibold text-slate-900">{it.title ?? (deposit ? 'Deposit' : 'Transfer')}</span>
                    <span className="text-xs text-slate-500 truncate">{it.description}</span>
                    <span className="flex items-center gap-1.5 mt-0.5">
                      <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                      <span className="text-xs text-slate-500">{st.label}</span>
                    </span>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <span className={`text-sm font-semibold tabular-nums block ${deposit ? 'text-emerald-700' : 'text-slate-900'}`}>
                    {deposit ? '+' : '−'}
                    {formatAmount(it.amountUsdc)} USDC
                  </span>
                  <p className="text-xs text-slate-500 mt-0.5">{timeAgo(it.createdAt)}</p>
                </div>
              </>
            );
            return (
              <li key={it.id} className="border-t border-slate-100">
                {it.txHash ? (
                  <a
                    href={`${EXPLORER}/tx/${it.txHash}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex items-center justify-between gap-3 py-3 hover:bg-slate-50 -mx-2 px-2 rounded-xl transition-colors"
                  >
                    {row}
                  </a>
                ) : (
                  <div className="flex items-center justify-between gap-3 py-3">{row}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function NetworkBadge() {
  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-[11px] font-semibold text-emerald-700 shadow-sm">
      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
      Polygon Amoy
    </span>
  );
}

/* ---------------------------------- Toast --------------------------------- */

function useToast() {
  const [toast, setToast] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = useCallback((message: string) => {
    if (timer.current) clearTimeout(timer.current);
    setToast(message);
    timer.current = setTimeout(() => setToast(null), 2400);
  }, []);
  return { toast, showToast };
}

function Toast({ message }: { message: string | null }) {
  return (
    <div
      aria-live="polite"
      className={`fixed bottom-6 left-1/2 -translate-x-1/2 transition-all duration-300 pointer-events-none z-50 ${
        message ? 'translate-y-0 opacity-100' : 'translate-y-16 opacity-0'
      }`}
    >
      <div className="flex items-center gap-2 px-4 py-2.5 rounded-full bg-slate-900 text-white text-xs font-medium border border-slate-700 shadow-2xl">
        <CheckIcon className="w-4 h-4 text-emerald-400" />
        <span>{message}</span>
      </div>
    </div>
  );
}

/* --------------------------------- Helpers -------------------------------- */

function shortAddress(a: string) {
  return `${a.slice(0, 8)}...${a.slice(-6)}`;
}

function formatUsdc(value: string) {
  return Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 });
}

function timeAgo(ts: number) {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

function timeFrom(ts: number) {
  const mins = Math.max(1, Math.round((ts - Date.now()) / 60000));
  if (mins < 60) return `in ${mins} min`;
  return `in ${Math.round(mins / 60)} h`;
}

function initials(email: string) {
  const name = email.split('@')[0] ?? '';
  const parts = name.split(/[._-]+/).filter(Boolean);
  const letters = parts.length >= 2 ? parts[0][0] + parts[1][0] : name.slice(0, 2);
  return (letters || '··').toUpperCase();
}

/* ---------------------------------- Icons --------------------------------- */

type IconProps = { className?: string };

/** Saldo con 2 decimales siempre (ej. "1,250.00"). */
/** Montos de la lista con al menos 2 decimales ("1" → "1.00") pero sin perder centavos de USDC ("0.000001"). */
function formatAmount(value: string) {
  return Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 });
}

function formatBalance(value: string) {
  return Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
const stroke = { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

function HexIcon({ className }: IconProps) {
  return (
    <svg className={className} fill="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path d="M16.5 7.5L12 5 7.5 7.5v5l4.5 2.5 4.5-2.5v-5zM12 2.5l7 3.9v8.2L12 22.5 5 18.6V6.4l7-3.9z" />
    </svg>
  );
}
function ArrowUpRight({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" strokeWidth={2.5} aria-hidden {...stroke}>
      <path d="M7 17L17 7M17 7H7M17 7V17" />
    </svg>
  );
}
function RefreshIcon({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" strokeWidth={2.2} aria-hidden {...stroke}>
      <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
      <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
      <path d="M16 16h5v5" />
    </svg>
  );
}
function CopyIcon({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" strokeWidth={2} aria-hidden {...stroke}>
      <rect height="13" rx="2" ry="2" width="13" x="9" y="9" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}
function ChevronDown({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" strokeWidth={2} aria-hidden {...stroke}>
      <path d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
    </svg>
  );
}
function LogoutIcon({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" strokeWidth={2} aria-hidden {...stroke}>
      <path d="M15.75 9V5.25A2.25 2.25 0 0013.5 3h-6a2.25 2.25 0 00-2.25 2.25v13.5A2.25 2.25 0 007.5 21h6a2.25 2.25 0 002.25-2.25V15M12 9l-3 3m0 0l3 3m-3-3h12.75" />
    </svg>
  );
}
function ArrowDown({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" strokeWidth={2.5} aria-hidden {...stroke}>
      <path d="M12 4v16m0 0l-5-5m5 5l5-5" />
    </svg>
  );
}
function ArrowUp({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" strokeWidth={2.5} aria-hidden {...stroke}>
      <path d="M12 20V4m0 0l-5 5m5-5l5 5" />
    </svg>
  );
}
function DropIcon({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" strokeWidth={2.2} aria-hidden {...stroke}>
      <path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11Z" />
    </svg>
  );
}
function ShieldIcon({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" strokeWidth={2} aria-hidden {...stroke}>
      <path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3Z" />
    </svg>
  );
}
function CheckIcon({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" strokeWidth={2.5} aria-hidden {...stroke}>
      <path d="M4.5 12.75l6 6 9-13.5" />
    </svg>
  );
}
function HomeIcon({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" strokeWidth={2} aria-hidden {...stroke}>
      <path d="M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1v-9.5z" />
    </svg>
  );
}
function CardIcon({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="2.5" y="5" width="19" height="14" rx="2.5" />
      <path d="M2.5 10h19M6.5 15h4" />
    </svg>
  );
}

function ListIcon({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" strokeWidth={2} aria-hidden {...stroke}>
      <path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01" />
    </svg>
  );
}
function QrIcon({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" strokeWidth={2} aria-hidden {...stroke}>
      <rect x="3" y="3" width="7" height="7" rx="1" />
      <rect x="14" y="3" width="7" height="7" rx="1" />
      <rect x="3" y="14" width="7" height="7" rx="1" />
      <path d="M14 14h3v3h-3zM20 14v.01M14 20h.01M17 20h4v-3" />
    </svg>
  );
}
function WalletIcon({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" strokeWidth={2} aria-hidden {...stroke}>
      <path d="M20 7H5a2 2 0 0 1 0-4h13v4M3 5v14a2 2 0 0 0 2 2h15V7" />
      <path d="M16 14h.01" />
    </svg>
  );
}
