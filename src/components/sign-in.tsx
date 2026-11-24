'use client';

import { useEffect, useState } from 'react';
import { useLoginWithEmail } from '@privy-io/react-auth';
import { APP_NAME, APP_TAGLINE } from '@/lib/brand';
import { clock, secondsLeft } from '@/lib/ui/format';
import { Button, IconButton } from './ui/button';
import { AlertIcon, BackIcon, LockIcon, MailIcon, Mark } from './ui/icons';
import { CodeInput, TextField } from './ui/inputs';

/** Espera antes de poder pedir otro código (evita mandar varios mails seguidos). */
const RESEND_AFTER_S = 30;

/**
 * Ingreso y registro con email (código de un solo uso de Privy, flujo "headless": no se abre su ventana).
 * Dirección B (spec 006):
 * - Celular: pantalla azul con la marca y el mensaje; el formulario queda abajo en blanco, con borde recto.
 * - Escritorio: pantalla dividida, panel azul a la izquierda y el formulario centrado a la derecha.
 */
export function SignInScreen({ notice = null }: { notice?: string | null } = {}) {
  const flow = useEmailSignIn(notice);
  return (
    <div className="flex min-h-dvh w-full flex-col bg-hero text-white lg:grid lg:grid-cols-2 lg:bg-white">
      <HeroSide flow={flow} />
      <FormSide flow={flow} />
    </div>
  );
}

type Flow = ReturnType<typeof useEmailSignIn>;

/** `notice`: aviso inicial, por ejemplo cuando el demo no pudo entrar solo (spec 007). */
function useEmailSignIn(notice: string | null) {
  const { sendCode, loginWithCode, state } = useLoginWithEmail();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [error, setError] = useState<string | null>(notice);
  // Solo un código equivocado pone las casillas en rojo; un problema al reenviar no.
  const [codeRejected, setCodeRejected] = useState(false);
  const [resent, setResent] = useState(false);
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  const sending = state.status === 'sending-code';
  const verifying = state.status === 'submitting-code';
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
  const waitS = secondsLeft(resendAt, now);

  // Cuenta regresiva para "Resend code": se detiene sola al llegar a 0.
  useEffect(() => {
    if (step !== 'code' || resendAt <= Date.now()) return;
    const id = setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t >= resendAt) clearInterval(id);
    }, 1000);
    return () => clearInterval(id);
  }, [step, resendAt]);

  async function submitEmail(e?: React.FormEvent) {
    e?.preventDefault();
    if (!emailOk || sending) return;
    setError(null);
    try {
      await sendCode({ email: email.trim() });
      setStep('code');
      setCode('');
      setCodeRejected(false);
      setNow(Date.now());
      setResendAt(Date.now() + RESEND_AFTER_S * 1000);
    } catch {
      setError('We could not send the code. Check the email and try again.');
    }
  }

  async function submitCode(value = code) {
    if (value.length !== 6 || verifying) return;
    setError(null);
    setCodeRejected(false);
    try {
      await loginWithCode({ code: value });
    } catch {
      setError('That code is not valid or has expired. Try again or request a new one.');
      setCodeRejected(true);
      setCode('');
    }
  }

  async function resend() {
    setError(null);
    setCodeRejected(false);
    try {
      await sendCode({ email: email.trim() });
      setResent(true);
      setNow(Date.now());
      setResendAt(Date.now() + RESEND_AFTER_S * 1000);
      setTimeout(() => setResent(false), 4000);
    } catch {
      setError('We could not resend the code. Try again in a moment.');
    }
  }

  function changeEmail() {
    setStep('email');
    setError(null);
    setCodeRejected(false);
  }

  return { email, setEmail, code, setCode, step, error, setError, codeRejected, setCodeRejected, resent, sending, verifying, emailOk, waitS, submitEmail, submitCode, resend, changeEmail };
}

/* ------------------------------- Lado azul ------------------------------- */

function Rings({ className }: { className: string }) {
  return (
    <svg aria-hidden className={`pointer-events-none absolute left-1/2 -translate-x-1/2 ${className}`} width="900" height="900" viewBox="0 0 900 900" fill="none">
      <g stroke="#FFFFFF" strokeOpacity="0.07">
        {[80, 140, 200, 260, 320, 380].map((r) => (
          <circle key={r} cx="450" cy="450" r={r} />
        ))}
      </g>
    </svg>
  );
}

/** Dos tarjetas flotando: la blanca (la app) y la azul oscura (la tarjeta virtual). */
function FloatingCards() {
  return (
    <div aria-hidden className="relative h-[200px] w-[300px] lg:h-[290px] lg:w-[440px]">
      <div className="b-float-a absolute left-0 top-4 h-[118px] w-[190px] rounded-[14px] bg-white shadow-[0_24px_40px_-18px_rgba(5,14,35,0.55)] lg:left-5 lg:top-5 lg:h-[180px] lg:w-[290px] lg:rounded-[20px]">
        <span className="absolute left-3.5 top-3.5 h-[18px] w-[18px] rounded-md bg-hero lg:left-[22px] lg:top-5 lg:h-[26px] lg:w-[26px] lg:rounded-lg" />
        <span className="absolute bottom-3.5 left-3.5 text-xs font-semibold tracking-[0.08em] text-ink lg:bottom-[22px] lg:left-[22px] lg:text-copy">•••• 3541</span>
      </div>
      <div className="b-float-b absolute left-[100px] top-14 h-[118px] w-[190px] rounded-[14px] border border-white/15 bg-hero-deep shadow-[0_24px_40px_-18px_rgba(5,14,35,0.6)] lg:left-[150px] lg:top-[100px] lg:h-[180px] lg:w-[290px] lg:rounded-[20px]">
        <span className="absolute bottom-3.5 right-6 h-4 w-4 rounded-full bg-white/30 lg:bottom-[22px] lg:right-[38px] lg:h-[26px] lg:w-[26px]" />
        <span className="absolute bottom-3.5 right-3.5 h-4 w-4 rounded-full bg-white/55 lg:bottom-[22px] lg:right-[22px] lg:h-[26px] lg:w-[26px]" />
      </div>
    </div>
  );
}

function HeroSide({ flow }: { flow: Flow }) {
  const codeStep = flow.step === 'code';
  return (
    <section className="relative flex flex-1 flex-col overflow-clip bg-hero px-6 pb-8 pt-safe lg:min-h-dvh lg:items-center lg:justify-center lg:gap-11 lg:px-16 lg:py-24 lg:text-center">
      <Rings className="-top-[220px] lg:top-[42%] lg:-translate-y-1/2" />

      {/* Celular: marca (y volver en el paso del código). Escritorio: marca arriba a la izquierda. */}
      <header className="relative flex items-center justify-between pt-4 lg:absolute lg:left-12 lg:top-10 lg:pt-0">
        {codeStep ? (
          <IconButton label="Use a different email" tone="onHero" onClick={flow.changeEmail} className="lg:hidden">
            <BackIcon className="w-[18px] h-[18px]" strokeWidth={2} />
          </IconButton>
        ) : null}
        {/* 36 px en el celular, 40 px en escritorio (en los dos pasos). */}
        <span className="lg:hidden">
          <Mark size={36} tone="onHero" />
        </span>
        <span className="hidden lg:inline-flex">
          <Mark size={40} tone="onHero" />
        </span>
        {codeStep && <span className="w-11 lg:hidden" />}
        <span className="sr-only">{APP_NAME}</span>
      </header>

      {codeStep ? (
        <>
          {/* Celular: el aviso del mail va en el azul. */}
          <div className="relative flex flex-1 flex-col items-center justify-center pt-10 text-center lg:hidden" aria-live="polite">
            <span aria-hidden className="flex h-[72px] w-[72px] items-center justify-center rounded-3xl bg-white/15">
              <MailIcon className="w-[34px] h-[34px]" strokeWidth={1.8} />
            </span>
            <h1 className="mt-5 text-heading font-semibold leading-tight tracking-[-0.035em]">Check your email</h1>
            <p className="mt-2.5 text-copy leading-relaxed text-white/85">
              We sent a 6-digit code to <span className="font-semibold text-white">{flow.email.trim()}</span>
            </p>
          </div>
          <Tagline className="hidden lg:flex" />
        </>
      ) : (
        <Tagline className="flex" />
      )}
    </section>
  );
}

function Tagline({ className }: { className: string }) {
  return (
    <div className={`relative flex-1 flex-col justify-end gap-6 pt-6 lg:flex-none lg:items-center lg:gap-11 lg:pt-0 ${className}`}>
      <div className="flex justify-center">
        <FloatingCards />
      </div>
      <h1 className="text-page font-semibold leading-[1.08] tracking-[-0.035em] text-balance lg:max-w-[520px] lg:text-amount lg:leading-[1.05] lg:tracking-[-0.04em]">{APP_TAGLINE}</h1>
    </div>
  );
}

/* ----------------------------- Lado del formulario ----------------------------- */

function FormSide({ flow }: { flow: Flow }) {
  return (
    <section className="relative bg-white px-6 pb-safe pt-7 text-ink lg:flex lg:min-h-dvh lg:flex-col lg:items-center lg:justify-center lg:px-8 lg:py-12">
      <div key={flow.step} className="b-rise w-full lg:max-w-[440px] lg:text-center">
        {flow.step === 'email' ? <EmailStep flow={flow} /> : <CodeStep flow={flow} />}
      </div>
      <p className="mt-4 flex items-center justify-center gap-1.5 pb-6 text-meta text-muted lg:absolute lg:inset-x-0 lg:bottom-7 lg:mt-0 lg:pb-0">
        <LockIcon className="w-3.5 h-3.5" strokeWidth={2.2} />
        One-time code, no passwords · Secured by Privy
      </p>
    </section>
  );
}

function EmailStep({ flow }: { flow: Flow }) {
  return (
    <form className="flex flex-col gap-3 lg:gap-3.5" onSubmit={flow.submitEmail} noValidate>
      <div className="flex flex-col gap-1 lg:mb-3.5 lg:gap-2.5">
        <label htmlFor="email" className="text-lg font-semibold tracking-[-0.015em] lg:text-display lg:leading-[1.1] lg:tracking-[-0.035em]">
          Sign in or sign up
        </label>
        <span className="text-sm text-muted lg:text-lead lg:leading-normal">New here? We create your account and wallet automatically.</span>
      </div>
      <TextField
        id="email"
        type="email"
        autoComplete="email"
        autoFocus
        placeholder="you@example.com"
        value={flow.email}
        onChange={(e) => {
          flow.setEmail(e.target.value);
          flow.setError(null);
        }}
        className="lg:text-left"
      />
      <Button type="submit" disabled={!flow.emailOk} busy={flow.sending} className="w-full">
        {flow.sending ? 'Sending code…' : 'Continue'}
      </Button>
      {flow.error && <ErrorNote>{flow.error}</ErrorNote>}
    </form>
  );
}

function CodeStep({ flow }: { flow: Flow }) {
  return (
    <form
      className="flex flex-col gap-3.5"
      onSubmit={(e) => {
        e.preventDefault();
        flow.submitCode();
      }}
    >
      <div className="mb-3.5 hidden flex-col gap-2.5 lg:flex" aria-live="polite">
        <h2 className="text-display font-semibold leading-[1.1] tracking-[-0.035em]">Check your email</h2>
        <span className="text-lead text-muted">
          We sent a 6-digit code to <span className="font-semibold text-ink">{flow.email.trim()}</span>
        </span>
      </div>
      <CodeInput
        length={6}
        label="6-digit code"
        autoFocus
        value={flow.code}
        // Sin `disabled` mientras se verifica: el campo conserva el foco (y el teclado del teléfono)
        // para escribir otro código si este era incorrecto, como antes del rediseño.
        invalid={flow.codeRejected}
        onChange={(v) => {
          if (flow.verifying) return;
          flow.setCode(v);
          flow.setError(null);
          flow.setCodeRejected(false);
          if (v.length === 6) flow.submitCode(v);
        }}
      />
      <Button type="submit" disabled={flow.code.length !== 6} busy={flow.verifying} className="w-full">
        {flow.verifying ? 'Verifying…' : 'Verify and continue'}
      </Button>
      {flow.error && <ErrorNote>{flow.error}</ErrorNote>}
      <div className="flex items-center justify-between text-sm">
        <button type="button" onClick={flow.changeEmail} className="min-h-11 font-medium text-muted hover:text-ink">
          Use a different email
        </button>
        {flow.resent ? (
          <span className="font-semibold text-positive" role="status">
            Code sent
          </span>
        ) : flow.waitS > 0 ? (
          <span className="tabular-nums text-muted">Resend in {clock(flow.waitS)}</span>
        ) : (
          <button type="button" onClick={flow.resend} disabled={flow.sending} className="min-h-11 font-semibold text-hero hover:underline disabled:text-muted">
            {flow.sending ? 'Sending…' : 'Resend code'}
          </button>
        )}
      </div>
    </form>
  );
}

function ErrorNote({ children }: { children: React.ReactNode }) {
  return (
    <p role="alert" className="flex items-start gap-2 rounded-2xl bg-danger-tint px-3.5 py-3 text-left text-sm font-medium text-danger">
      <AlertIcon className="mt-0.5 w-4 h-4 shrink-0" strokeWidth={2.2} />
      {children}
    </p>
  );
}
