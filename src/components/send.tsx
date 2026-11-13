'use client';

import { useEffect, useState } from 'react';
import { useApi } from '@/lib/api';
import { CashOutSheet } from './cash-out';
import { SendUsdcSheet } from './send-usdc';
import { initialsOf, SheetFrame, UsdcLogo } from './sheet';

type RecentRecipient =
  | { kind: 'usdc'; email: string; lastAmountUsdc: string; lastAt: number }
  | { kind: 'bre-b'; keyValue: string; holderName: string | null; lastAmountUsdc: string; lastAt: number };

type Screen =
  | { name: 'hub' }
  | { name: 'cash' }
  | { name: 'colombia'; keyValue?: string }
  | { name: 'usdc'; email?: string; fromRecent?: boolean };

/**
 * Send: el usuario elige qué enviar. Cash = pesos a una cuenta bancaria (hoy Colombia por Bre-B);
 * USDC = a otro usuario de la app, por email.
 */
export function SendSheet({ balance, onClose }: { balance: string | null; onClose: () => void }) {
  const [screen, setScreen] = useState<Screen>({ name: 'hub' });

  if (screen.name === 'colombia') {
    return <CashOutSheet balance={balance} initialKey={screen.keyValue} onBack={() => setScreen({ name: 'cash' })} onClose={onClose} />;
  }
  if (screen.name === 'usdc') {
    return (
      <SendUsdcSheet
        balance={balance}
        initialEmail={screen.email}
        skipToAmount={screen.fromRecent}
        onBack={() => setScreen({ name: 'hub' })}
        onClose={onClose}
      />
    );
  }
  if (screen.name === 'cash') {
    return (
      <SheetFrame title="Send cash" subtitle="Choose where the money goes" onBack={() => setScreen({ name: 'hub' })} onClose={onClose}>
        <ul className="flex flex-col gap-2">
          <li>
            <button
              type="button"
              onClick={() => setScreen({ name: 'colombia' })}
              className="w-full flex items-center gap-4 rounded-2xl bg-white border border-slate-200 px-4 py-4 text-left hover:border-slate-400 transition-colors"
            >
              <span className="text-2xl" aria-hidden>
                🇨🇴
              </span>
              <span>
                <span className="block text-sm font-bold text-slate-900">Colombia</span>
                <span className="block text-xs text-slate-500">COP · Bre-B key · arrives in minutes</span>
              </span>
              <span className="ml-auto text-slate-400">→</span>
            </button>
          </li>
          <li>
            <div aria-disabled className="w-full flex items-center gap-4 rounded-2xl bg-slate-100 border border-slate-200 px-4 py-4 opacity-60">
              <span className="text-2xl grayscale" aria-hidden>
                🇲🇽
              </span>
              <span>
                <span className="block text-sm font-bold text-slate-900">Mexico</span>
                <span className="block text-xs text-slate-500">MXN · coming soon</span>
              </span>
              <span className="ml-auto text-[10px] font-bold uppercase tracking-wider text-slate-500 bg-white rounded-full px-2 py-1">Soon</span>
            </div>
          </li>
        </ul>
      </SheetFrame>
    );
  }
  return <SendHub onClose={onClose} go={setScreen} />;
}

function SendHub({ onClose, go }: { onClose: () => void; go: (s: Screen) => void }) {
  const api = useApi();
  const [search, setSearch] = useState('');
  const [recents, setRecents] = useState<RecentRecipient[] | null>(null);
  const [recentsError, setRecentsError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api<{ recipients: RecentRecipient[] }>('/api/send/recents')
      .then((r) => !cancelled && setRecents(r.recipients))
      .catch(() => !cancelled && setRecentsError(true));
    return () => {
      cancelled = true;
    };
  }, [api]);

  const q = search.trim().toLowerCase();
  const filtered = (recents ?? []).filter((r) => !q || label(r).toLowerCase().includes(q) || (r.kind === 'bre-b' && r.keyValue.toLowerCase().includes(q)));

  return (
    <SheetFrame title="Send" onBack={onClose} onClose={onClose}>
      <div className="relative">
        <svg viewBox="0 0 24 24" className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden>
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-3.5-3.5" />
        </svg>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search a contact or enter an email"
          aria-label="Search a contact or enter an email"
          className="w-full h-12 rounded-full bg-white border border-slate-200 pl-11 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-usdc focus:ring-3 focus:ring-usdc/15"
        />
      </div>
      {q.includes('@') && (
        <button
          type="button"
          onClick={() => go({ name: 'usdc', email: search.trim() })}
          className="mt-2 w-full flex items-center gap-3 rounded-2xl bg-white border border-slate-200 px-4 py-3 text-left hover:border-usdc transition-colors animate-[fade-up_0.25s_ease-out]"
        >
          <UsdcLogo className="w-9 h-9" />
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-slate-900 truncate">Send USDC to {search.trim()}</span>
            <span className="block text-xs text-slate-500">Look up a USDC Wallet account by email</span>
          </span>
          <span className="ml-auto text-slate-400">→</span>
        </button>
      )}

      <h2 className="mt-8 text-lg font-semibold tracking-tight text-slate-900">What do you want to send?</h2>
      <p className="text-sm text-slate-500">Choose cash to a bank account or USDC to another user</p>
      <div className="mt-4 grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => go({ name: 'cash' })}
          className="rounded-3xl bg-white border border-slate-200 p-5 text-left hover:border-slate-400 hover:shadow-glow-blue transition"
        >
          <span className="flex -space-x-2" aria-hidden>
            <span className="w-10 h-10 rounded-full bg-amber-50 border-2 border-white flex items-center justify-center text-xl">🇨🇴</span>
            <span className="w-10 h-10 rounded-full bg-slate-100 border-2 border-white flex items-center justify-center text-xl grayscale opacity-60">🇲🇽</span>
          </span>
          <span className="mt-4 block text-base font-bold text-slate-900">Cash</span>
          <span className="mt-0.5 block text-xs text-slate-500">Pesos to a bank account. Colombia via Bre-B.</span>
        </button>
        <button
          type="button"
          onClick={() => go({ name: 'usdc' })}
          className="rounded-3xl bg-white border border-slate-200 p-5 text-left hover:border-usdc hover:shadow-glow-blue transition"
        >
          <UsdcLogo />
          <span className="mt-4 block text-base font-bold text-slate-900">USDC</span>
          <span className="mt-0.5 block text-xs text-slate-500">To another USDC Wallet user, by email. Free and instant.</span>
        </button>
      </div>

      <h2 className="mt-8 text-lg font-semibold tracking-tight text-slate-900">Recent</h2>
      <div className="mt-3 h-px bg-slate-200" />
      {recentsError && !recents ? (
        <p className="py-6 text-center text-xs text-rose-600">Could not load recent recipients.</p>
      ) : !recents ? (
        <p className="py-6 text-center text-xs text-slate-400">Loading…</p>
      ) : filtered.length === 0 ? (
        <div className="py-10 text-center">
          <p className="text-sm font-semibold text-slate-900">{recents.length === 0 ? 'No recent recipients yet' : 'No matches'}</p>
          {recents.length === 0 && <p className="mt-1 text-xs text-slate-500">People you send to will show up here.</p>}
        </div>
      ) : (
        <ul className="mt-2">
          {filtered.map((r) => (
            <li key={r.kind === 'usdc' ? `u:${r.email}` : `b:${r.keyValue}`}>
              <button
                type="button"
                onClick={() => go(r.kind === 'usdc' ? { name: 'usdc', email: r.email, fromRecent: true } : { name: 'colombia', keyValue: r.keyValue })}
                className="w-full flex items-center gap-3 py-3 px-2 -mx-2 rounded-xl text-left hover:bg-white transition-colors"
              >
                {r.kind === 'usdc' ? (
                  <span className="w-10 h-10 rounded-full bg-usdc/10 text-usdc text-xs font-bold flex items-center justify-center shrink-0">{initialsOf(r.email)}</span>
                ) : (
                  <span className="w-10 h-10 rounded-full bg-amber-50 flex items-center justify-center text-lg shrink-0" aria-hidden>
                    🇨🇴
                  </span>
                )}
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-slate-900 truncate">{label(r)}</span>
                  <span className="block text-xs text-slate-500 truncate">
                    {r.kind === 'usdc' ? `USDC · sent ${r.lastAmountUsdc}` : `Cash · Colombia · ${r.keyValue}`} · {timeAgo(r.lastAt)}
                  </span>
                </span>
                <span className="ml-auto text-slate-400">→</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </SheetFrame>
  );
}

const label = (r: RecentRecipient) => (r.kind === 'usdc' ? r.email : (r.holderName ?? r.keyValue));

function timeAgo(ms: number) {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  const d = Math.floor(s / 86_400);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}
