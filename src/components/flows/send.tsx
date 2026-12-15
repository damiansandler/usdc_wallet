'use client';

import { useEffect, useState } from 'react';
import { useApi } from '@/lib/api';
import { SendColombiaSheet } from './send-colombia';
import { SendUsdcSheet } from './send-usdc';
import { AvailableBalance, initialsOf, SheetFrame, UsdcLogo } from '../sheet';
import { Pill } from '../ui/button';
import { BankIcon, ChevronRightIcon, Flag, SearchIcon } from '../ui/icons';

type RecentRecipient =
  | { kind: 'usdc'; email: string; lastAmountUsdc: string; lastAt: number }
  | { kind: 'bre-b'; keyValue: string; holderName: string | null; lastAmountUsdc: string; lastAt: number };

type Screen =
  | { name: 'hub' }
  | { name: 'cash' }
  | { name: 'colombia'; keyValue?: string }
  | { name: 'usdc'; email?: string; fromRecent?: boolean };

/**
 * Send: the user chooses what to send. Bank account = pesos to a bank account (today Colombia via Bre-B);
 * USDC = to another app user, by email.
 */
export function SendSheet({ balance, onClose }: { balance: string | null; onClose: () => void }) {
  const [screen, setScreen] = useState<Screen>({ name: 'hub' });

  if (screen.name === 'colombia') {
    return <SendColombiaSheet balance={balance} initialKey={screen.keyValue} onBack={() => setScreen({ name: 'cash' })} onClose={onClose} />;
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
      <SheetFrame
        title="Send to bank account"
        subtitle={<AvailableBalance balance={balance} />}
        mobileTitle="large"
        aside={<AvailableBalance balance={balance} />}
        onBack={() => setScreen({ name: 'hub' })}
        onClose={onClose}
      >
        <p className="-mt-3 text-base leading-relaxed text-muted lg:mt-0">Pesos straight to a bank account. Choose where the money goes.</p>
        <ul className="mt-6 flex flex-col gap-2.5">
          <li>
            <button
              type="button"
              onClick={() => setScreen({ name: 'colombia' })}
              className="b-press flex w-full items-center gap-3.5 rounded-[20px] border-[1.5px] border-line-strong bg-white p-4 text-left shadow-card transition-colors hover:border-hero"
            >
              <Flag country="CO" size={40} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-lead font-semibold text-ink">Colombia</span>
                <span className="text-sm text-muted">Any bank · Bre-B key · arrives in minutes</span>
              </span>
              <ChevronRightIcon className="w-5 h-5 text-hero" strokeWidth={2.2} />
            </button>
          </li>
          <li>
            <div aria-disabled className="flex items-center gap-3.5 rounded-[20px] bg-surface p-4">
              <Flag country="MX" size={40} muted />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-lead font-semibold text-muted">Mexico</span>
                <span className="text-sm text-muted">Pesos to someone else&apos;s account</span>
              </span>
              <Pill tone="muted">Soon</Pill>
            </div>
          </li>
        </ul>
      </SheetFrame>
    );
  }
  return <SendHub balance={balance} onClose={onClose} go={setScreen} />;
}

function SendHub({ balance, onClose, go }: { balance: string | null; onClose: () => void; go: (s: Screen) => void }) {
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
    <SheetFrame title="Send money" subtitle={<AvailableBalance balance={balance} />} mobileTitle="large" aside={<AvailableBalance balance={balance} />} onClose={onClose}>
      <label className="-mt-2 flex h-[52px] items-center gap-2.5 rounded-2xl bg-surface px-4 transition-shadow focus-within:bg-white focus-within:shadow-[0_0_0_1.5px_#1B4E9B,0_0_0_5.5px_rgba(27,78,155,0.12)] lg:mt-0">
        <SearchIcon className="w-[18px] h-[18px] text-faint" strokeWidth={2} />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search a contact or enter an email"
          aria-label="Search a contact or enter an email"
          autoCapitalize="none"
          spellCheck={false}
          className="min-w-0 flex-1 border-0 bg-transparent text-base text-ink outline-none placeholder:text-muted"
        />
      </label>
      {q.includes('@') && (
        <button
          type="button"
          onClick={() => go({ name: 'usdc', email: search.trim() })}
          className="b-rise mt-2 flex items-center gap-3 rounded-2xl bg-tint px-3.5 py-3 text-left text-ink"
        >
          <UsdcLogo className="w-10 h-10" />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-copy font-semibold">Send USDC to {search.trim()}</span>
            <span className="text-meta text-muted">Look up an account by email</span>
          </span>
          <ChevronRightIcon className="w-[18px] h-[18px] text-muted" strokeWidth={2.2} />
        </button>
      )}

      <h2 className="mt-8 hidden text-lg font-semibold tracking-[-0.02em] text-ink lg:block">What do you want to send?</h2>
      <div className="mt-[18px] grid grid-cols-2 gap-2.5 lg:mt-4 lg:gap-3">
        <button
          type="button"
          onClick={() => go({ name: 'cash' })}
          className="b-press relative flex h-40 flex-col justify-between overflow-clip rounded-3xl bg-hero p-[18px] text-left text-white lg:h-44"
        >
          <svg aria-hidden className="pointer-events-none absolute right-0 top-0" width="170" height="160" viewBox="0 0 170 160" fill="none">
            <g stroke="#FFFFFF" strokeOpacity="0.09">
              <circle cx="150" cy="10" r="50" />
              <circle cx="150" cy="10" r="85" />
              <circle cx="150" cy="10" r="120" />
            </g>
          </svg>
          <span className="relative flex h-9 w-9 items-center justify-center rounded-full bg-white/20">
            <BankIcon className="w-[19px] h-[19px]" strokeWidth={1.8} />
          </span>
          <span className="relative flex flex-col gap-1">
            <span className="text-lg font-semibold tracking-[-0.02em]">Bank account</span>
            <span className="text-meta leading-snug text-white/85">Pesos in Colombia</span>
          </span>
        </button>
        <button type="button" onClick={() => go({ name: 'usdc' })} className="b-press flex h-40 flex-col justify-between rounded-3xl bg-surface p-[18px] text-left text-ink lg:h-44">
          <UsdcLogo className="w-9 h-9" />
          <span className="flex flex-col gap-1">
            <span className="text-lg font-semibold tracking-[-0.02em]">USDC</span>
            <span className="text-meta leading-snug text-muted">To another user by email · free and instant</span>
          </span>
        </button>
      </div>

      <section className="mt-7">
        <h2 className="px-1 text-meta font-semibold text-muted">Recent</h2>
        {recentsError && !recents ? (
          <p className="px-1 py-4 text-sm text-danger">Could not load recent recipients.</p>
        ) : !recents ? (
          <p className="px-1 py-4 text-sm text-muted" aria-busy>
            Loading…
          </p>
        ) : filtered.length === 0 ? (
          <p className="px-1 py-3 text-sm text-muted">{recents.length === 0 ? 'People you send to will show up here.' : 'No recent contacts match.'}</p>
        ) : (
          <ul className="mt-1">
            {filtered.map((r) => (
              <li key={r.kind === 'usdc' ? `u:${r.email}` : `b:${r.keyValue}`}>
                <button
                  type="button"
                  onClick={() => go(r.kind === 'usdc' ? { name: 'usdc', email: r.email, fromRecent: true } : { name: 'colombia', keyValue: r.keyValue })}
                  className="-mx-1 flex w-[calc(100%+0.5rem)] items-center gap-3.5 rounded-2xl px-1 py-[11px] text-left hover:bg-surface"
                >
                  {r.kind === 'usdc' ? (
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-tint text-sm font-bold text-hero">{initialsOf(r.email)}</span>
                  ) : (
                    <Flag country="CO" size={44} />
                  )}
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-copy font-semibold text-ink">{label(r)}</span>
                    <span className="truncate text-meta text-muted">
                      {r.kind === 'usdc' ? `USDC · sent $${r.lastAmountUsdc}` : `Bank · Colombia · ${r.keyValue}`} · {timeAgo(r.lastAt)}
                    </span>
                  </span>
                  <ChevronRightIcon className="w-[18px] h-[18px] text-faint" strokeWidth={2} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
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
