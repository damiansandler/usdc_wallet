'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePrivy, useWallets } from '@privy-io/react-auth';
import type { Address } from 'viem';
import Link from 'next/link';
import { getUsdcBalance, waitForTx } from '@/lib/usdc';
import { ApiError, useApi, type FaucetStatus } from '@/lib/api';
import { AddFundsSheet } from './add-funds';
import { CashOutSheet } from './cash-out';

const EXPLORER = 'https://amoy.polygonscan.com';

export default function WalletApp() {
  const { ready, authenticated, user, login, logout } = usePrivy();
  const { wallets, ready: walletsReady } = useWallets();
  const embedded = wallets.find((w) => w.walletClientType === 'privy');
  const address = embedded?.address as Address | undefined;

  return (
    <main className="w-full max-w-md min-h-screen bg-slate-50 flex flex-col border-x border-slate-200/80 relative px-5 pt-safe pb-safe shadow-xl overflow-x-hidden">
      <div className="absolute -top-24 left-1/2 -translate-x-1/2 w-80 h-64 bg-blue-500/5 rounded-full blur-[100px] pointer-events-none" />
      {!ready ? (
        <CenteredNote>Loading…</CenteredNote>
      ) : !authenticated ? (
        <LoginScreen onLogin={login} />
      ) : !walletsReady || !address ? (
        <CenteredNote>Creating your wallet…</CenteredNote>
      ) : (
        <WalletScreen address={address} email={user?.email?.address ?? ''} onLogout={logout} />
      )}
    </main>
  );
}

function CenteredNote({ children }: { children: React.ReactNode }) {
  return <div className="flex-1 flex items-center justify-center text-sm text-slate-500">{children}</div>;
}

/* ---------------------------------- Login --------------------------------- */

function LoginScreen({ onLogin }: { onLogin: () => void }) {
  return (
    <div className="flex-1 flex flex-col justify-center gap-6">
      <section className="glass-card rounded-3xl p-6 border border-slate-200 shadow-glow-blue relative overflow-hidden text-center">
        <div className="absolute -top-12 -right-12 w-40 h-40 bg-blue-500/10 rounded-full blur-2xl pointer-events-none" />
        <div className="absolute -bottom-10 -left-10 w-36 h-36 bg-emerald-500/10 rounded-full blur-2xl pointer-events-none" />
        <div className="relative z-10 flex flex-col items-center gap-4">
          <div className="w-12 h-12 rounded-2xl bg-slate-900 flex items-center justify-center shadow-sm">
            <HexIcon className="w-6 h-6 text-emerald-400" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
              Your <span className="text-usdc font-extrabold">USDC</span> wallet
            </h1>
            <p className="mt-1 text-sm text-slate-500">Sign up or log in with your email.</p>
          </div>
          <NetworkBadge />
          <button
            type="button"
            onClick={onLogin}
            className="mt-2 w-full py-3.5 px-4 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold transition-all active:scale-[0.97] shadow-lg hover:shadow-slate-900/20"
          >
            Continue with email
          </button>
        </div>
      </section>
    </div>
  );
}

/* --------------------------------- Wallet --------------------------------- */

function WalletScreen({ address, email, onLogout }: { address: Address; email: string; onLogout: () => void }) {
  const [balance, setBalance] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const { toast, showToast } = useToast();
  const api = useApi();
  const [faucet, setFaucet] = useState<FaucetStatus | null>(null);
  const [faucetError, setFaucetError] = useState<string | null>(null);
  const [sendOpen, setSendOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  /** Se incrementa para recargar "Last transactions" después de un movimiento. */
  const [activityKey, setActivityKey] = useState(0);
  const canSend = !!faucet && !faucet.isAdmin;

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
      setError(null);
      try {
        const value = await getUsdcBalance(address);
        setBalance(value);
        if (notify) showToast(`Balance updated: ${formatUsdc(value)} USDC`);
      } catch {
        setError('Could not read the balance from Polygon Amoy.');
      } finally {
        setSyncing(false);
      }
    },
    [address, showToast],
  );

  // Carga inicial del balance (sin toast).
  useEffect(() => {
    let cancelled = false;
    getUsdcBalance(address)
      .then((value) => !cancelled && setBalance(value))
      .catch(() => !cancelled && setError('Could not read the balance from Polygon Amoy.'));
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

  return (
    <>
      <div className="flex-1 flex flex-col gap-4">
        <Header email={email} isAdmin={!!faucet?.isAdmin} onLogout={onLogout} />
        <AddressCard address={address} onCopy={copyAddress} />

        {/* Hero balance */}
        <section className="glass-card rounded-3xl p-6 border border-slate-200 shadow-glow-blue relative overflow-hidden text-center">
          <div className="absolute -top-12 -right-12 w-40 h-40 bg-blue-500/10 rounded-full blur-2xl pointer-events-none" />
          <div className="absolute -bottom-10 -left-10 w-36 h-36 bg-emerald-500/10 rounded-full blur-2xl pointer-events-none" />
          <div className="relative z-10">
            <div className="my-3 flex items-baseline justify-center gap-2.5">
              <span className="text-7xl font-extrabold tracking-tighter text-slate-900 tabular-nums">
                {balance === null ? '—' : formatUsdc(balance)}
              </span>
              <span className="text-3xl font-extrabold text-usdc tracking-tight">USDC</span>
            </div>
            {error && <p className="text-xs font-medium text-rose-600">{error}</p>}

            <div className={`grid gap-3 mt-6 ${canSend ? 'grid-cols-3' : 'grid-cols-2'}`}>
              {/* Add funds solo para usuarios: la cuenta admin es la tesorería. */}
              {canSend && (
                <button
                  type="button"
                  onClick={() => setAddOpen(true)}
                  title="Buy USDC with a card"
                  className="py-3.5 px-2 rounded-2xl bg-usdc hover:brightness-110 text-white text-sm font-bold flex items-center justify-center gap-1.5 border border-usdc shadow-lg transition-all active:scale-[0.97]"
                >
                  <span className="w-5 h-5 rounded-full bg-white/15 flex items-center justify-center text-sm leading-none">+</span>
                  <span className="whitespace-nowrap">Add funds</span>
                </button>
              )}
              <button
                type="button"
                disabled={!canSend}
                onClick={() => setSendOpen(true)}
                title={faucet?.isAdmin ? 'The treasury account cannot cash out' : 'Cash out to Colombian pesos (Bre-B)'}
                className="py-3.5 px-2 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold flex items-center justify-center gap-1.5 border border-slate-900 shadow-lg transition-all active:scale-[0.97] hover:shadow-slate-900/20 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <span className="w-5 h-5 rounded-full bg-white/10 flex items-center justify-center">
                  <ArrowUpRight className="w-3 h-3" />
                </span>
                <span>Send</span>
              </button>
              <button
                type="button"
                onClick={copyAddress}
                className="py-3.5 px-2 rounded-2xl bg-white hover:bg-slate-50 text-slate-900 text-sm font-bold flex items-center justify-center gap-1.5 transition-all active:scale-[0.97] shadow-sm hover:shadow border-2 border-slate-200"
              >
                <span className="w-5 h-5 rounded-full bg-slate-100 flex items-center justify-center">
                  <ArrowDownLeft className="w-3 h-3 text-slate-800" />
                </span>
                <span>Receive</span>
              </button>
            </div>

            <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-center">
              <button
                type="button"
                onClick={() => sync(true)}
                disabled={syncing}
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-slate-50 hover:bg-slate-100 text-slate-600 hover:text-slate-900 text-xs font-semibold transition-all border border-slate-200/80 active:scale-95 shadow-sm disabled:opacity-60"
              >
                <RefreshIcon className={`w-3.5 h-3.5 text-slate-500 ${syncing ? 'animate-spin' : ''}`} />
                <span>{syncing ? 'Syncing…' : 'Sync Live Balance'}</span>
              </button>
            </div>
          </div>
        </section>

        {/* El faucet es solo para usuarios: la cuenta admin gestiona la tesorería desde /admin. */}
        {(faucet ? !faucet.isAdmin : !!faucetError) && (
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
        )}


        {/* Explorer */}
        <a
          href={`${EXPLORER}/address/${address}`}
          target="_blank"
          rel="noopener noreferrer"
          className="group flex items-center justify-between p-3.5 rounded-2xl bg-white hover:bg-slate-50 border border-slate-200/90 shadow-sm transition-all duration-200 active:scale-[0.99]"
        >
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0 shadow-sm group-hover:scale-105 transition-transform">
              <EyeIcon className="w-4 h-4" />
            </div>
            <div className="text-left">
              <div className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                <span>View on Polygonscan</span>
                <ArrowUpRight className="w-3 h-3 text-slate-400 group-hover:text-slate-900 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
              </div>
              <p className="text-[11px] text-slate-500 font-mono font-medium">amoy.polygonscan.com</p>
            </div>
          </div>
          <span className="text-xs font-bold text-slate-700 group-hover:text-slate-900 px-2.5 py-1 rounded-lg bg-slate-100 group-hover:bg-slate-200/80 transition-colors">
            Explore →
          </span>
        </a>

        <LastTransactions refreshKey={activityKey} />
      </div>

      {addOpen && (
        <AddFundsSheet
          onClose={() => {
            setAddOpen(false);
            sync(false);
            setActivityKey((k) => k + 1);
          }}
        />
      )}

      {sendOpen && (
        <CashOutSheet
          balance={balance}
          onClose={() => {
            setSendOpen(false);
            sync(false);
            setActivityKey((k) => k + 1);
          }}
        />
      )}

      <Toast message={toast} />
    </>
  );
}

function Header({ email, isAdmin, onLogout }: { email: string; isAdmin: boolean; onLogout: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, [open]);

  return (
    <header className="relative flex items-center justify-between z-30 pt-1 pb-1">
      <div className="flex items-center gap-2">
        <span className="text-sm font-semibold tracking-tight text-slate-900">Wallet</span>
        {isAdmin && (
          <Link
            href="/admin"
            title="Open the treasury admin"
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-900 text-white text-[10px] font-bold uppercase tracking-wider hover:bg-slate-700 transition-colors"
          >
            <ShieldIcon className="w-3 h-3 text-emerald-400" />
            Admin
          </Link>
        )}
      </div>
      <div className="relative" ref={ref}>
        <button
          type="button"
          aria-haspopup="true"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="flex items-center gap-2 p-1 pl-1.5 pr-2 rounded-full bg-white hover:bg-slate-100 border border-slate-200 shadow-card-subtle transition-all active:scale-95 duration-150"
        >
          <span className="relative">
            <span className="w-7 h-7 rounded-full bg-slate-900 flex items-center justify-center text-white text-[11px] font-semibold tracking-wider">
              {initials(email)}
            </span>
            <span className="absolute bottom-0 right-0 w-2 h-2 bg-emerald-500 border-2 border-white rounded-full" />
          </span>
          <ChevronDown className={`w-3.5 h-3.5 text-slate-500 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} />
        </button>

        {open && (
          <div role="menu" className="absolute right-0 mt-2 w-64 rounded-2xl bg-white border border-slate-200 shadow-popover p-2 z-50">
            <div className="px-3 py-2.5 border-b border-slate-100">
              <p className="text-[11px] font-medium text-slate-400 uppercase tracking-wider mb-1">Account</p>
              <p className="text-xs font-semibold text-slate-900 truncate">{email}</p>
              <div className="mt-2 flex items-center gap-1.5">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-50 border border-slate-200 text-[10px] text-slate-600 font-mono">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                  Polygon Amoy
                </span>
              </div>
            </div>
            <div className="pt-1">
              {isAdmin && (
                <Link
                  href="/admin"
                  role="menuitem"
                  className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 rounded-xl transition-colors"
                >
                  <ShieldIcon className="w-3.5 h-3.5 text-slate-500" />
                  <span>Admin · Treasury</span>
                </Link>
              )}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onLogout();
                }}
                className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-rose-600 hover:bg-rose-50 rounded-xl transition-colors text-left"
              >
                <LogoutIcon className="w-3.5 h-3.5 text-rose-500" />
                <span>Sign Out</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </header>
  );
}

function AddressCard({ address, onCopy }: { address: Address; onCopy: () => Promise<boolean> }) {
  const [copied, setCopied] = useState(false);

  return (
    <section className="glass-card rounded-2xl p-3.5 border border-slate-200 relative">
      <div className="flex items-center justify-between mb-2.5">
        <span className="text-[11px] font-bold tracking-wider text-slate-500 uppercase">Wallet Address</span>
        <NetworkBadge />
      </div>
      <div className="flex items-center justify-between gap-3 bg-white rounded-xl p-3 border border-slate-200/90 shadow-sm">
        <div className="flex items-center gap-3 overflow-hidden">
          <div className="w-8 h-8 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0 shadow-sm">
            <HexIcon className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="flex flex-col">
            <span className="font-mono text-xs text-slate-900 font-semibold tracking-tight" title={address}>
              {shortAddress(address)}
            </span>
            <span className="text-[10px] text-slate-400 font-medium">Connected • Active</span>
          </div>
        </div>
        <button
          type="button"
          title="Copy address"
          onClick={async () => {
            if (await onCopy()) {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 active:scale-95 transition-all shadow-sm shrink-0"
        >
          <CopyIcon className="w-3.5 h-3.5 text-slate-600" />
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
    </section>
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
        <span className="text-[10px] font-mono text-slate-400">testnet only</span>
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

/** Últimos 3 movimientos: Deposit (entra USDC) y Transfer (sale USDC). */
function LastTransactions({ refreshKey }: { refreshKey: number }) {
  const api = useApi();
  const [items, setItems] = useState<ActivityItem[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      api<{ items: ActivityItem[] }>('/api/activity?limit=3')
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
  }, [api, refreshKey]);

  return (
    <section className="rounded-2xl bg-white border border-slate-200/90 p-4 shadow-sm">
      <div className="flex items-center justify-between mb-3">
        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Last transactions</span>
      </div>
      {error && !items ? (
        <p className="py-2 border-t border-slate-100 text-xs text-rose-600">Could not load transactions.</p>
      ) : !items ? (
        <p className="py-2 border-t border-slate-100 text-xs text-slate-400">Loading…</p>
      ) : items.length === 0 ? (
        <p className="py-2 border-t border-slate-100 text-xs text-slate-400">No transactions yet.</p>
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
                    <span className="text-xs font-bold text-slate-900">{deposit ? 'Deposit' : 'Transfer'}</span>
                    <span className="text-[11px] font-medium text-slate-500 truncate">{it.description}</span>
                    <span className="flex items-center gap-1.5 mt-0.5">
                      <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                      <span className="text-[11px] font-medium text-slate-500">{st.label}</span>
                    </span>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <span className={`text-sm font-extrabold font-mono tracking-tight block ${deposit ? 'text-emerald-700' : 'text-slate-900'}`}>
                    {deposit ? '+' : '−'}
                    {it.amountUsdc} USDC
                  </span>
                  <p className="text-[11px] font-medium text-slate-400 mt-0.5">{timeAgo(it.createdAt)}</p>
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
                    className="flex items-center justify-between gap-3 py-2 hover:bg-slate-50 -mx-2 px-2 rounded-xl transition-colors"
                  >
                    {row}
                  </a>
                ) : (
                  <div className="flex items-center justify-between gap-3 py-2">{row}</div>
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
    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-[10px] font-semibold text-emerald-700 font-mono tracking-tight shadow-sm">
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
function ArrowDownLeft({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" strokeWidth={2.5} aria-hidden {...stroke}>
      <path d="M17 7L7 17M7 17H17M7 17V7" />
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
function EyeIcon({ className }: IconProps) {
  return (
    <svg className={className} viewBox="0 0 24 24" strokeWidth={2} aria-hidden {...stroke}>
      <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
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
