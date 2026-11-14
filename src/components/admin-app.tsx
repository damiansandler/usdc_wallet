'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useExportWallet, usePrivy } from '@privy-io/react-auth';
import { ApiError, useApi } from '@/lib/api';

const EXPLORER = 'https://amoy.polygonscan.com';
const LOW_POL = 0.05; // aviso cuando queda poco gas

type AdminData = {
  treasury: {
    address: string;
    balances: { usdc: string; pol: string } | null;
    balanceError: string | null;
    adminWallet: string | null;
    isAdminWallet: boolean;
  };
  settings: { paused: boolean; drip: string; maxPerDay: string; minSecondsBetween: number };
  stats: { sends: number; users: number; last24h: string; total: string };
  /** Límites de envío de USDC entre usuarios (solo lectura; se cambian con variables de entorno). */
  transfers?: { minUsdc: string; maxPerDayUsdc: string } | { error: string };
  /** TRNSK de la tesorería (puente de testnet de Withdraw → México). null si el puente está apagado. */
  testToken?: { balance: string; minWithdrawalUsdc: string; withdrawalsLeft: number; low: boolean } | { error: string } | null;
  drips: {
    id: number;
    email: string | null;
    address: string;
    amount: string;
    tx_hash: string | null;
    status: 'pending' | 'confirmed' | 'failed';
    error: string | null;
    created_at: number;
  }[];
};

export default function AdminApp() {
  const { ready, authenticated, login } = usePrivy();

  return (
    <main className="w-full max-w-3xl min-h-screen bg-slate-50 flex flex-col border-x border-slate-200/80 px-5 pt-safe pb-safe shadow-xl">
      <header className="flex items-center justify-between pt-1 pb-4">
        <div className="flex items-center gap-2">
          <Link href="/" className="text-sm font-medium text-slate-500 hover:text-slate-900">
            ← Wallet
          </Link>
          <span className="text-slate-300">/</span>
          <span className="text-sm font-semibold tracking-tight text-slate-900">Admin · Treasury</span>
        </div>
        <Badge tone="emerald" pulse>
          Polygon Amoy
        </Badge>
      </header>

      {!ready ? (
        <Note>Loading…</Note>
      ) : !authenticated ? (
        <Note>
          <button onClick={login} className="px-4 py-2 rounded-xl bg-slate-900 text-white text-sm font-bold">
            Log in
          </button>
        </Note>
      ) : (
        <Dashboard />
      )}
    </main>
  );
}

function Dashboard() {
  const api = useApi();
  const [data, setData] = useState<AdminData | null>(null);
  const [error, setError] = useState<{ status: number; message: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [copied, setCopied] = useState(false);
  const { exportWallet } = useExportWallet();

  const load = useCallback(() => {
    setLoading(true);
    return api<AdminData>('/api/admin')
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e: unknown) =>
        setError({ status: e instanceof ApiError ? e.status : 0, message: e instanceof Error ? e.message : 'Error' }),
      )
      .finally(() => setLoading(false));
  }, [api]);

  useEffect(() => {
    let cancelled = false;
    api<AdminData>('/api/admin')
      .then((d) => !cancelled && setData(d))
      .catch(
        (e: unknown) =>
          !cancelled &&
          setError({ status: e instanceof ApiError ? e.status : 0, message: e instanceof Error ? e.message : 'Error' }),
      );
    return () => {
      cancelled = true;
    };
  }, [api]);

  if (error?.status === 403) return <Note>Your account is not in ADMIN_EMAILS.</Note>;
  if (error && !data) return <Note tone="error">{error.message}</Note>;
  if (!data) return <Note>Loading…</Note>;

  const { treasury, settings, stats, drips, transfers } = data;
  const pol = treasury.balances ? Number(treasury.balances.pol) : null;
  const usdc = treasury.balances ? Number(treasury.balances.usdc) : null;
  const sendsLeft = usdc !== null ? Math.floor(usdc / Number(settings.drip)) : null;

  return (
    <div className="flex flex-col gap-4">
      {error && <p className="text-xs font-medium text-rose-600">{error.message}</p>}

      {data.treasury.isAdminWallet ? (
        <p className="flex items-center gap-2 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
          The treasury is your admin wallet.
        </p>
      ) : (
        <section className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900">
          <p className="font-bold">The treasury is not your admin wallet yet.</p>
          {data.treasury.adminWallet ? (
            <>
              <p className="mt-1">
                Your admin wallet is <span className="font-mono">{short(data.treasury.adminWallet)}</span>. To use it as the
                treasury:
              </p>
              <ol className="mt-2 list-decimal pl-4 space-y-1">
                <li>Export its private key (opens a secure Privy window; this app never sees the key).</li>
                <li>
                  Paste it in <span className="font-mono">.env.local</span> as{' '}
                  <span className="font-mono">TREASURY_PRIVATE_KEY=0x…</span> and save.
                </li>
                <li>Refresh this page. It should say the treasury is your admin wallet.</li>
              </ol>
              <button
                onClick={() => exportWallet({ address: data.treasury.adminWallet! })}
                className="mt-3 px-3 py-2 rounded-xl bg-amber-900 hover:bg-amber-800 text-white font-bold"
              >
                Export admin wallet key
              </button>
            </>
          ) : (
            <p className="mt-1">Your account has no Privy wallet yet.</p>
          )}
        </section>
      )}

      {/* Treasury */}
      <section className="glass-card rounded-3xl p-5 border border-slate-200 shadow-glow-blue">
        <div className="flex items-center justify-between mb-3">
          <span className="text-[11px] font-bold tracking-wider text-slate-500 uppercase">Treasury wallet</span>
          <button
            onClick={load}
            disabled={loading}
            className="text-xs font-semibold px-3 py-1.5 rounded-full bg-slate-50 border border-slate-200 text-slate-600 hover:text-slate-900 disabled:opacity-50"
          >
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 bg-white rounded-xl p-3 border border-slate-200/90">
          <span className="font-mono text-xs font-semibold text-slate-900 break-all">{treasury.address}</span>
          <div className="flex gap-2 shrink-0">
            <button
              onClick={async () => {
                await navigator.clipboard.writeText(treasury.address);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
              className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200"
            >
              {copied ? 'Copied' : 'Copy'}
            </button>
            <a
              href={`${EXPLORER}/address/${treasury.address}`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200"
            >
              Polygonscan ↗
            </a>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 mt-4">
          <Stat label="USDC" value={usdc === null ? '—' : fmt(usdc, 2)} sub={sendsLeft !== null ? `≈ ${sendsLeft.toLocaleString()} sends left` : undefined} />
          <Stat
            label="POL (gas)"
            value={pol === null ? '—' : fmt(pol, 4)}
            sub={pol !== null && pol < LOW_POL ? 'Low gas — top up POL' : 'Gas for transfers'}
            warn={pol !== null && pol < LOW_POL}
          />
        </div>
        {treasury.balanceError && <p className="mt-2 text-xs text-rose-600">{treasury.balanceError}</p>}

        {data.testToken && (
          <div className="mt-3">
            {'error' in data.testToken ? (
              <p className="text-xs text-rose-600">{data.testToken.error}</p>
            ) : (
              <Stat
                label="TRNSK (Transak test token)"
                value={fmt(Number(data.testToken.balance), 2)}
                sub={
                  data.testToken.low
                    ? `Not enough for a ${data.testToken.minWithdrawalUsdc} USDC withdrawal to Mexico — top up TRNSK`
                    : `≈ ${data.testToken.withdrawalsLeft} withdrawals of ${data.testToken.minWithdrawalUsdc} USDC to Mexico left`
                }
                warn={data.testToken.low}
              />
            )}
          </div>
        )}

        <div className="mt-4 flex flex-wrap gap-2">
          <a
            href="https://faucet.circle.com"
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs font-bold px-3 py-2 rounded-xl bg-slate-900 text-white hover:bg-slate-800"
          >
            Top up USDC (Circle faucet) ↗
          </a>
          <a
            href="https://faucet.polygon.technology"
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs font-bold px-3 py-2 rounded-xl bg-white border-2 border-slate-200 text-slate-900 hover:bg-slate-50"
          >
            Top up POL ↗
          </a>
          {data.testToken && (
            <details className="w-full sm:w-auto">
              <summary className="cursor-pointer text-xs font-bold px-3 py-2 rounded-xl bg-white border-2 border-slate-200 text-slate-900 hover:bg-slate-50 list-none">
                Top up TRNSK
              </summary>
              <p className="mt-2 max-w-md text-xs text-slate-600">
                In Transak staging (global-stg.transak.com) buy <b>USDC on Polygon</b> with a test card, to this treasury address. Staging delivers it as
                TRNSK. Buy 100 USD at a time: large amounts get stuck in &quot;Processing&quot;.
              </p>
            </details>
          )}
        </div>
      </section>

      {/* Settings + stats */}
      <div className="grid sm:grid-cols-2 gap-4">
        <section className="rounded-2xl bg-white border border-slate-200/90 p-4 shadow-sm">
          <div className="flex items-center justify-between mb-3">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Faucet</span>
            {settings.paused ? <Badge tone="rose">Paused</Badge> : <Badge tone="emerald" pulse>Active</Badge>}
          </div>
          <dl className="text-xs grid grid-cols-2 gap-y-1.5">
            <dt className="text-slate-500">Per request</dt>
            <dd className="text-right font-mono font-semibold">{settings.drip} USDC</dd>
            <dt className="text-slate-500">Max per user / 24h</dt>
            <dd className="text-right font-mono font-semibold">{settings.maxPerDay} USDC</dd>
            <dt className="text-slate-500">Min. between requests</dt>
            <dd className="text-right font-mono font-semibold">{settings.minSecondsBetween}s</dd>
          </dl>
          <button
            disabled={toggling}
            onClick={async () => {
              setToggling(true);
              try {
                await api('/api/admin', { method: 'PATCH', body: JSON.stringify({ paused: !settings.paused }) });
                await load();
              } finally {
                setToggling(false);
              }
            }}
            className={`mt-4 w-full py-2.5 rounded-xl text-xs font-bold transition-all active:scale-[0.98] disabled:opacity-50 ${
              settings.paused
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                : 'bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200'
            }`}
          >
            {settings.paused ? 'Resume faucet' : 'Pause faucet'}
          </button>
          <p className="mt-2 text-[10px] text-slate-400">Amounts and limits are set in .env.local.</p>
        </section>

        <section className="rounded-2xl bg-white border border-slate-200/90 p-4 shadow-sm">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Activity</span>
          <div className="grid grid-cols-2 gap-3 mt-3">
            <Stat label="Sent last 24h" value={`${stats.last24h}`} sub="USDC" />
            <Stat label="Sent total" value={`${stats.total}`} sub="USDC" />
            <Stat label="Transfers" value={String(stats.sends)} />
            <Stat label="Users" value={String(stats.users)} />
          </div>
        </section>
      </div>

      {/* Envíos de USDC entre usuarios: solo lectura */}
      {transfers && (
        <section className="rounded-2xl bg-white border border-slate-200/90 p-4 shadow-sm">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">USDC transfers</span>
          {'error' in transfers ? (
            <p className="mt-3 text-xs font-medium text-rose-700">{transfers.error}</p>
          ) : (
            <dl className="mt-3 text-xs grid grid-cols-2 gap-y-1.5">
              <dt className="text-slate-500">Min per transfer</dt>
              <dd className="text-right font-mono font-semibold">{transfers.minUsdc} USDC</dd>
              <dt className="text-slate-500">Max per user / 24h</dt>
              <dd className="text-right font-mono font-semibold">{transfers.maxPerDayUsdc} USDC</dd>
            </dl>
          )}
          <p className="mt-2 text-[10px] text-slate-400">Set with TRANSFER_MIN_USDC and TRANSFER_MAX_USDC_PER_DAY. Gas is paid by the treasury.</p>
        </section>
      )}

      {/* History */}
      <section className="rounded-2xl bg-white border border-slate-200/90 p-4 shadow-sm">
        <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Recent transfers</span>
        {drips.length === 0 ? (
          <p className="mt-3 text-xs text-slate-500">No transfers yet.</p>
        ) : (
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-[10px] uppercase tracking-wider text-slate-400">
                  <th className="py-2 font-semibold">When</th>
                  <th className="py-2 font-semibold">User</th>
                  <th className="py-2 font-semibold text-right">Amount</th>
                  <th className="py-2 font-semibold">Status</th>
                  <th className="py-2 font-semibold">Tx</th>
                </tr>
              </thead>
              <tbody>
                {drips.map((d) => (
                  <tr key={d.id} className="border-t border-slate-100">
                    <td className="py-2 pr-3 whitespace-nowrap text-slate-500">{new Date(d.created_at).toLocaleString()}</td>
                    <td className="py-2 pr-3">
                      <div className="font-medium text-slate-900">{d.email ?? '—'}</div>
                      <div className="font-mono text-[10px] text-slate-400">{short(d.address)}</div>
                    </td>
                    <td className="py-2 pr-3 text-right font-mono font-semibold whitespace-nowrap">{d.amount}</td>
                    <td className="py-2 pr-3" title={d.error ?? undefined}>
                      <Badge tone={d.status === 'confirmed' ? 'emerald' : d.status === 'failed' ? 'rose' : 'slate'}>{d.status}</Badge>
                    </td>
                    <td className="py-2 font-mono">
                      {d.tx_hash ? (
                        <a href={`${EXPLORER}/tx/${d.tx_hash}`} target="_blank" rel="noopener noreferrer" className="text-slate-600 hover:text-slate-900">
                          {short(d.tx_hash)} ↗
                        </a>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function Stat({ label, value, sub, warn }: { label: string; value: string; sub?: string; warn?: boolean }) {
  return (
    <div className={`rounded-xl border p-3 ${warn ? 'border-amber-300 bg-amber-50' : 'border-slate-200 bg-slate-50'}`}>
      <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{label}</p>
      <p className="mt-1 text-xl font-extrabold tracking-tight text-slate-900 tabular-nums">{value}</p>
      {sub && <p className={`text-[10px] font-medium ${warn ? 'text-amber-700' : 'text-slate-400'}`}>{sub}</p>}
    </div>
  );
}

function Badge({ children, tone, pulse }: { children: React.ReactNode; tone: 'emerald' | 'rose' | 'slate'; pulse?: boolean }) {
  const tones = {
    emerald: 'bg-emerald-500/10 border-emerald-500/20 text-emerald-700',
    rose: 'bg-rose-500/10 border-rose-500/20 text-rose-700',
    slate: 'bg-slate-100 border-slate-200 text-slate-600',
  };
  const dots = { emerald: 'bg-emerald-500', rose: 'bg-rose-500', slate: 'bg-slate-400' };
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[10px] font-semibold font-mono ${tones[tone]}`}>
      <span className={`w-1.5 h-1.5 rounded-full ${dots[tone]} ${pulse ? 'animate-pulse' : ''}`} />
      {children}
    </span>
  );
}

function Note({ children, tone }: { children: React.ReactNode; tone?: 'error' }) {
  return (
    <div className={`flex-1 flex items-center justify-center text-sm text-center ${tone === 'error' ? 'text-rose-600' : 'text-slate-500'}`}>
      {children}
    </div>
  );
}

const short = (s: string) => `${s.slice(0, 8)}…${s.slice(-6)}`;
const fmt = (n: number, digits: number) => n.toLocaleString('en-US', { maximumFractionDigits: digits });
