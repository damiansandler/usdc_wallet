'use client';

import { useEffect, useRef, useState } from 'react';
import { useLoginWithEmail } from '@privy-io/react-auth';
import { APP_NAME, APP_TAGLINE } from '@/lib/brand';

/**
 * Ingreso y registro con email (código de un solo uso de Privy), en pantalla dividida:
 * panel visual a la izquierda (solo en pantallas grandes) y formulario a la derecha.
 * El formulario usa el flujo "headless" de Privy: no se abre su ventana.
 */
export function SignInScreen() {
  return (
    <div className="w-full min-h-screen grid lg:grid-cols-2 bg-white overflow-x-hidden">
      <BrandPanel />
      <div className="relative flex flex-col min-h-screen px-6 sm:px-10 overflow-hidden">
        {/* Fondo suave en mobile, donde no se ve el panel izquierdo */}
        <div className="lg:hidden pointer-events-none absolute -top-32 left-1/2 -translate-x-1/2 w-[28rem] h-80 rounded-full bg-usdc/10 blur-3xl" />
        <div className="relative flex-1 flex items-center justify-center py-12">
          <div className="w-full max-w-sm">
            <Logo />
            <EmailForm />
          </div>
        </div>
        <footer className="relative pb-safe flex items-center justify-center gap-3 text-[11px] text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
            Polygon Amoy testnet
          </span>
          <span aria-hidden>·</span>
          <span>Secured by Privy</span>
        </footer>
      </div>
    </div>
  );
}

/* ------------------------------ Panel de marca ----------------------------- */

function BrandPanel() {
  return (
    <aside className="relative hidden lg:flex flex-col justify-end overflow-hidden bg-slate-950 p-14 xl:p-20">
      {/* Luces y textura */}
      <div className="pointer-events-none absolute -top-40 -left-24 w-[36rem] h-[36rem] rounded-full bg-usdc/30 blur-[120px]" />
      <div className="pointer-events-none absolute bottom-0 right-0 w-[28rem] h-[28rem] rounded-full bg-emerald-500/15 blur-[120px]" />
      <div
        className="pointer-events-none absolute inset-0 opacity-[0.07]"
        style={{
          backgroundImage: 'radial-gradient(circle at 1px 1px, white 1px, transparent 0)',
          backgroundSize: '28px 28px',
        }}
      />

      {/* Tarjetas */}
      <div className="absolute inset-0 flex items-center justify-center -translate-y-16">
        <div className="relative w-[27rem] h-[19rem]">
          <WalletCard
            className="absolute left-0 top-0 animate-[float-a_7s_ease-in-out_infinite]"
            tone="navy"
            balance="1,250.00"
            label="Balance"
          />
          <WalletCard
            className="absolute right-0 bottom-0 animate-[float-b_8s_ease-in-out_infinite]"
            tone="blue"
            balance="+ 50.00"
            label="Funds added"
          />
        </div>
      </div>

      {/* Texto */}
      <div className="relative">
        <p className="text-sm font-semibold text-blue-300/90">Welcome to {APP_NAME}</p>
        <h1 className="mt-3 text-5xl xl:text-6xl font-semibold tracking-tight leading-[1.05] text-white">{APP_TAGLINE}</h1>
        <div className="mt-8 flex flex-wrap gap-2">
          {['Add funds with a card', 'Send to Colombia via Bre-B', 'USDC on Polygon'].map((t) => (
            <span key={t} className="px-3 py-1.5 rounded-full bg-white/5 border border-white/10 text-xs font-medium text-slate-300">
              {t}
            </span>
          ))}
        </div>
      </div>
    </aside>
  );
}

function WalletCard({ className, tone, balance, label }: { className?: string; tone: 'navy' | 'blue'; balance: string; label: string }) {
  const bg =
    tone === 'navy'
      ? 'bg-gradient-to-br from-slate-800 via-slate-900 to-[#0b1a33] border-white/10'
      : 'bg-gradient-to-br from-usdc via-blue-500 to-emerald-400 border-white/20';
  return (
    <div className={`w-64 h-40 rounded-2xl border shadow-[0_30px_60px_-20px_rgba(0,0,0,0.6)] p-5 flex flex-col justify-between ${bg} ${className ?? ''}`}>
      <div className="flex items-center justify-between">
        <UsdcMark className="w-8 h-8" />
        <span className="text-[10px] font-mono font-semibold tracking-wider text-white/60">POLYGON</span>
      </div>
      <div>
        <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-white/60">{label}</p>
        <p className="mt-0.5 text-2xl font-extrabold tracking-tight text-white tabular-nums">
          {balance} <span className="text-sm font-bold text-white/70">USDC</span>
        </p>
      </div>
    </div>
  );
}

/* -------------------------------- Formulario ------------------------------- */

function Logo() {
  return (
    <div className="flex items-center gap-2.5 mb-12">
      <div className="w-10 h-10 rounded-xl bg-slate-900 flex items-center justify-center shadow-sm">
        <HexIcon className="w-5 h-5 text-emerald-400" />
      </div>
      <span className="text-lg font-bold tracking-tight text-slate-900">{APP_NAME}</span>
    </div>
  );
}

function EmailForm() {
  const { sendCode, loginWithCode, state } = useLoginWithEmail();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [error, setError] = useState<string | null>(null);
  const [resent, setResent] = useState(false);
  const codeRef = useRef<HTMLInputElement>(null);

  const sending = state.status === 'sending-code';
  const verifying = state.status === 'submitting-code';
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());

  useEffect(() => {
    if (step === 'code') codeRef.current?.focus();
  }, [step]);

  async function submitEmail(e?: React.FormEvent) {
    e?.preventDefault();
    if (!emailOk || sending) return;
    setError(null);
    try {
      await sendCode({ email: email.trim() });
      setStep('code');
      setCode('');
    } catch {
      setError('We could not send the code. Check the email and try again.');
    }
  }

  async function submitCode(value = code) {
    if (value.length !== 6 || verifying) return;
    setError(null);
    try {
      await loginWithCode({ code: value });
    } catch {
      setError('That code is not valid or has expired. Try again or request a new one.');
      setCode('');
      codeRef.current?.focus();
    }
  }

  async function resend() {
    setError(null);
    try {
      await sendCode({ email: email.trim() });
      setResent(true);
      setTimeout(() => setResent(false), 4000);
    } catch {
      setError('We could not resend the code. Try again in a moment.');
    }
  }

  if (step === 'code') {
    return (
      <div className="animate-[fade-up_0.3s_ease-out]">
        <h2 className="text-3xl font-semibold tracking-tight text-slate-900">Check your email</h2>
        <p className="mt-2 text-sm text-slate-500">
          We sent a 6-digit code to <span className="font-semibold text-slate-900">{email.trim()}</span>.
        </p>

        <form
          className="mt-8 flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            submitCode();
          }}
        >
          <label className="sr-only" htmlFor="otp">
            Verification code
          </label>
          <input
            id="otp"
            ref={codeRef}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="••••••"
            value={code}
            onChange={(e) => {
              const v = e.target.value.replace(/\D/g, '').slice(0, 6);
              setCode(v);
              setError(null);
              if (v.length === 6) submitCode(v);
            }}
            className="w-full h-16 rounded-2xl bg-slate-50 border border-slate-200 text-center text-3xl font-bold tracking-[0.5em] pl-[0.5em] text-slate-900 tabular-nums placeholder:text-slate-300 focus:outline-none focus:bg-white focus:border-usdc focus:ring-4 focus:ring-usdc/15 transition"
          />
          <PrimaryButton disabled={code.length !== 6 || verifying} loading={verifying}>
            {verifying ? 'Verifying…' : 'Verify and continue'}
          </PrimaryButton>
        </form>

        {error && <ErrorNote>{error}</ErrorNote>}

        <div className="mt-6 flex items-center justify-between text-sm">
          <button
            type="button"
            onClick={() => {
              setStep('email');
              setError(null);
            }}
            className="font-medium text-slate-500 hover:text-slate-900"
          >
            ← Use a different email
          </button>
          <button type="button" onClick={resend} disabled={sending || resent} className="font-semibold text-usdc hover:underline disabled:opacity-60 disabled:no-underline">
            {resent ? 'Code sent ✓' : sending ? 'Sending…' : 'Resend code'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="animate-[fade-up_0.3s_ease-out]">
      <h2 className="text-3xl font-semibold tracking-tight text-slate-900">Sign in or sign up</h2>
      <p className="mt-2 text-sm text-slate-500">Enter your email. New here? We create your account and wallet automatically.</p>

      <form className="mt-8 flex flex-col gap-3" onSubmit={submitEmail}>
        <label className="sr-only" htmlFor="email">
          Email
        </label>
        <input
          id="email"
          type="email"
          autoComplete="email"
          autoFocus
          placeholder="you@example.com"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            setError(null);
          }}
          className="w-full h-14 rounded-2xl bg-slate-50 border border-slate-200 px-4 text-base text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-usdc focus:ring-4 focus:ring-usdc/15 transition"
        />
        <PrimaryButton disabled={!emailOk || sending} loading={sending}>
          {sending ? 'Sending code…' : 'Continue'}
        </PrimaryButton>
      </form>

      {error && <ErrorNote>{error}</ErrorNote>}

      <p className="mt-8 text-xs leading-relaxed text-slate-400">
        We&apos;ll email you a one-time code. No passwords. This is a testnet app: balances have no real value.
      </p>
    </div>
  );
}

function PrimaryButton({ disabled, loading, children }: { disabled: boolean; loading: boolean; children: React.ReactNode }) {
  return (
    <button
      type="submit"
      disabled={disabled}
      className="w-full h-14 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white text-base font-bold inline-flex items-center justify-center gap-2 shadow-lg shadow-slate-900/10 transition-all active:scale-[0.98] disabled:bg-slate-200 disabled:text-slate-400 disabled:shadow-none disabled:cursor-not-allowed"
    >
      {loading && (
        <svg className="w-4 h-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden>
          <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
          <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
        </svg>
      )}
      {children}
    </button>
  );
}

function ErrorNote({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="mt-3 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
      {children}
    </p>
  );
}

/* ---------------------------------- Íconos --------------------------------- */

function HexIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="currentColor" viewBox="0 0 24 24" aria-hidden>
      <path d="M16.5 7.5L12 5 7.5 7.5v5l4.5 2.5 4.5-2.5v-5zM12 2.5l7 3.9v8.2L12 22.5 5 18.6V6.4l7-3.9z" />
    </svg>
  );
}

/** Marca circular estilo USDC (genérica, sin el logo oficial). */
function UsdcMark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 32 32" aria-hidden>
      <circle cx="16" cy="16" r="15" fill="white" fillOpacity="0.14" stroke="white" strokeOpacity="0.5" />
      <text x="16" y="21" textAnchor="middle" fontSize="14" fontWeight="800" fill="white" fontFamily="system-ui, sans-serif">
        $
      </text>
    </svg>
  );
}
