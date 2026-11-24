'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import QRCode from 'qrcode';
import { useSignMessage } from '@privy-io/react-auth';
import { ApiError, useApi } from '@/lib/api';
import { Button, Pill } from '../ui/button';
import { AlertIcon, CheckIcon, ExternalIcon, FaceScanIcon, IdCardIcon, PhoneIcon } from '../ui/icons';
import { TextField } from '../ui/inputs';
import { ProgressBar } from '../ui/progress';
import { CardArt } from './card-art';
import { PinFlow } from './pin-flow';
import { formatMoney, type CardState } from './types';

type Step = 'intro' | 'verify' | 'checking' | 'details' | 'pin' | 'done';

function Err({ error }: { error: string | null }) {
  return error ? (
    <p role="alert" className="flex gap-2 rounded-2xl bg-danger-tint px-3.5 py-3 text-sm font-medium text-danger">
      <AlertIcon className="mt-0.5 w-4 h-4 shrink-0" strokeWidth={2.2} />
      {error}
    </p>
  ) : null;
}

/** Encabezado de un paso del alta: "Step N of 3", barra y título. */
function StepHead({ n, title, sub }: { n?: number; title: string; sub?: string }) {
  return (
    <div>
      {n && (
        <>
          <ProgressBar current={n} total={3} />
          <p className="mt-4 text-meta font-semibold text-hero">Step {n} of 3</p>
        </>
      )}
      <h2 className="mt-1.5 text-heading font-semibold leading-tight tracking-[-0.03em] text-ink text-balance">{title}</h2>
      {sub && <p className="mt-2 text-base leading-relaxed text-muted text-pretty">{sub}</p>}
    </div>
  );
}

/** El paso donde está el usuario según el servidor. */
function stepFor(state: CardState): Step {
  switch (state.stage) {
    case 'kyc_required':
    case 'kyc_rejected':
      return 'verify';
    case 'kyc_pending':
      return 'checking';
    case 'ready':
      return 'details';
    case 'active':
      return 'done';
    default:
      return 'intro';
  }
}

const REJECTED = "We couldn't verify your identity. Try again with another document.";

/**
 * Alta de la tarjeta (spec 004, rediseño 006): presentación (virtual; física próximamente) → verificar
 * identidad (pantalla de Immersve, con QR para seguir en el celular) → datos (teléfono y apodo) → PIN → lista.
 */
export function GetCardFlow({ initial, onActive }: { initial: CardState; onActive: (s: CardState) => void }) {
  const api = useApi();
  const { signMessage } = useSignMessage();
  const [state, setState] = useState(initial);
  const [step, setStep] = useState<Step>(() => (initial.stage === 'not_started' || initial.stage === 'login_required' ? 'intro' : stepFor(initial)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(initial.stage === 'kyc_rejected' ? REJECTED : null);
  const [phone, setPhone] = useState('');
  const [nickname, setNickname] = useState('');
  // QR del enlace de verificación, atado a la URL de la que salió (un enlace nuevo genera otro QR).
  const [qr, setQr] = useState<{ url: string; image: string } | null>(null);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : e instanceof Error && /reject|denied|cancel/i.test(e.message) ? 'Signature cancelled.' : 'Something went wrong. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const refresh = useCallback(async () => {
    const r = await api<{ state: CardState }>('/api/card');
    setState(r.state);
    return r.state;
  }, [api]);

  // Login en el servicio de la tarjeta con la wallet (firma de un mensaje, sin gas). Después se piden
  // estado y enlace de verificación nuevos (el del login pudo haber vencido) y se sigue al paso que toque.
  const start = () =>
    run(async () => {
      let s = state;
      if (s.stage === 'not_started' || s.stage === 'login_required') {
        const { requestId, message } = await api<{ requestId: string; message: string }>('/api/card/login', { method: 'POST' });
        const { signature } = await signMessage({ message }, { uiOptions: { title: 'Sign in to the card service', description: 'No fee, nothing moves.' } });
        s = (await api<{ state: CardState }>('/api/card/login/complete', { method: 'POST', body: JSON.stringify({ requestId, message, signature }) })).state;
        setState(s);
      }
      if (s.stage === 'active') return onActive(s);
      const fresh = await refresh();
      setStep(stepFor(fresh) === 'intro' ? 'verify' : stepFor(fresh));
    });

  // El enlace de Immersve vence a los 5 minutos: se pide uno nuevo cada vez que se muestra o se toca.
  useEffect(() => {
    const url = state.kycUrl;
    if (step !== 'verify' || !url) return;
    let cancelled = false;
    QRCode.toDataURL(url, { margin: 1, width: 360, color: { dark: '#0C1220', light: '#FFFFFF' } })
      .then((image) => !cancelled && setQr({ url, image }))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [step, state.kycUrl]);

  useEffect(() => {
    if (step !== 'verify') return;
    // El enlace vence a los 5 minutos: se renueva cada 2 para que el botón y el QR siempre sirvan.
    const t = setInterval(() => void refresh().catch(() => undefined), 2 * 60 * 1000);
    return () => clearInterval(t);
  }, [step, refresh]);

  // El botón es un enlace al último enlace de verificación, abierto con `noopener`; al tocarlo se pide otro.
  const afterOpen = () => void refresh().catch(() => undefined);

  // Mientras Immersve revisa, se consulta cada 3 segundos.
  useEffect(() => {
    if (step !== 'checking') return;
    const t = setInterval(async () => {
      try {
        const s = await refresh();
        if (s.stage === 'kyc_rejected') {
          setError(REJECTED);
          setStep('verify');
        } else if (s.stage !== 'kyc_pending' && s.stage !== 'kyc_required') setStep(stepFor(s));
      } catch {
        // se reintenta en la próxima vuelta
      }
    }, 3000);
    return () => clearInterval(t);
  }, [step, refresh]);

  const create = (nick: string) =>
    run(async () => {
      const r = await api<{ state: CardState }>('/api/card/create', { method: 'POST', body: JSON.stringify({ phone, nickname: nick }) });
      setState(r.state);
      setStep('pin');
    });

  return (
    <div className="mx-auto flex w-full max-w-[440px] flex-col gap-6 pb-6">
      {step === 'intro' && (
        <>
          <div className="flex justify-center pt-2">
            <CardArt size="md" />
          </div>
          <div className="text-center">
            <h1 className="text-heading font-semibold leading-tight tracking-[-0.035em] text-ink">Your card, in a few minutes</h1>
            <p className="mt-2 text-base text-muted">A virtual Mastercard that spends straight from your balance.</p>
          </div>
          <div className="grid grid-cols-2 rounded-2xl bg-surface p-1 text-sm font-semibold" role="radiogroup" aria-label="Card type">
            <span role="radio" aria-checked className="flex h-11 items-center justify-center rounded-xl bg-white text-ink shadow-card">
              Virtual
            </span>
            <span role="radio" aria-checked={false} aria-disabled className="flex h-11 items-center justify-center gap-1.5 text-muted">
              Physical <Pill tone="muted">Soon</Pill>
            </span>
          </div>
          <ol className="flex flex-col gap-3 rounded-[22px] border border-line px-[18px] py-4">
            {[
              ['Verify your identity', 'once, with your ID'],
              ['Add your details', 'phone and a nickname'],
              ['Set your PIN', 'and start spending'],
            ].map(([t, d], i) => (
              <li key={t} className="flex items-center gap-3 text-copy">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-tint text-meta font-bold text-hero">{i + 1}</span>
                <span>
                  <span className="font-semibold text-ink">{t}</span> <span className="text-muted">· {d}</span>
                </span>
              </li>
            ))}
          </ol>
          <Err error={error} />
          <div className="flex flex-col gap-2.5">
            <Button onClick={start} busy={busy} className="w-full">
              {busy ? 'Waiting for your signature…' : 'Get your card'}
            </Button>
            <p className="text-center text-meta text-muted">You&apos;ll confirm with your wallet. Nothing moves, no fee.</p>
          </div>
        </>
      )}

      {step === 'verify' && (
        <>
          <StepHead n={1} title="Verify your identity" sub="The card issuer asks for this once. It happens on Immersve's secure screen, so we never see your document." />
          <ul className="flex flex-col gap-2.5">
            <li className="flex items-center gap-3 rounded-2xl bg-surface px-4 py-3 text-copy text-ink">
              <IdCardIcon className="w-5 h-5 text-hero" />A photo of your ID, front and back
            </li>
            <li className="flex items-center gap-3 rounded-2xl bg-surface px-4 py-3 text-copy text-ink">
              <FaceScanIcon className="w-5 h-5 text-hero" />A quick face scan
            </li>
          </ul>
          <Err error={error} />
          {qr && qr.url === state.kycUrl && (
            // Visible siempre (como antes): también sirve en una tablet o una ventana angosta de la computadora.
            <div className="flex items-center gap-4 rounded-[22px] border border-line p-4">
              {/* eslint-disable-next-line @next/next/no-img-element -- QR generado en el navegador (data URL) */}
              <img src={qr.image} alt="QR code to verify your identity on your phone" className="h-32 w-32 shrink-0" />
              <span className="flex flex-col gap-1">
                <span className="flex items-center gap-2 text-copy font-semibold text-ink">
                  <PhoneIcon className="w-[18px] h-[18px] text-hero" />
                  On a computer? Continue on your phone
                </span>
                <span className="text-meta leading-relaxed text-muted">Scan with your phone&apos;s camera to do the ID photo and face scan there. The link lasts 5 minutes.</span>
              </span>
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            {state.kycUrl ? (
              <a
                href={state.kycUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={afterOpen}
                className="b-press inline-flex h-14 items-center justify-center gap-2 rounded-full bg-hero px-6 text-lead font-semibold text-white hover:bg-hero-deep"
              >
                {error ? 'Try again' : 'Verify identity'}
                <ExternalIcon className="w-4 h-4" />
              </a>
            ) : (
              <Button onClick={() => run(async () => void (await refresh()))} busy={busy} className="w-full">
                Get a verification link
              </Button>
            )}
            <Button variant="ghost" size="md" onClick={() => setStep('checking')} className="w-full">
              I&apos;ve finished
            </Button>
          </div>
        </>
      )}

      {step === 'checking' && (
        <section className="flex flex-col items-center pt-10 text-center" aria-live="polite">
          <svg aria-hidden className="animate-spin" width="64" height="64" viewBox="0 0 64 64" fill="none">
            <circle cx="32" cy="32" r="28" stroke="#EDF0F5" strokeWidth="5" />
            <path d="M32 4a28 28 0 0 1 28 28" stroke="#1B4E9B" strokeWidth="5" strokeLinecap="round" />
          </svg>
          <h2 className="mt-7 text-heading font-semibold tracking-[-0.03em] text-ink">Checking your identity…</h2>
          <p className="mt-2 text-base text-muted">Usually a few seconds. You can leave; we&apos;ll check again when you come back.</p>
          <Button variant="secondary" size="md" onClick={() => setStep('verify')} className="mt-8 w-full">
            Back to verification
          </Button>
        </section>
      )}

      {step === 'details' && (
        <>
          <div className="flex items-center gap-3 rounded-2xl bg-positive-tint px-4 py-3">
            <CheckIcon className="w-5 h-5 shrink-0 text-positive" strokeWidth={2.6} />
            <span className="text-sm">
              <span className="font-semibold text-positive">You&apos;re verified.</span> <span className="text-body">Two quick steps left.</span>
            </span>
          </div>
          <StepHead n={2} title="A few details" sub="The name on the card comes from your verified ID and can't be changed." />
          <TextField
            label="Mobile number"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            inputMode="tel"
            autoComplete="tel"
            placeholder="+1 555 123 4567"
            hint={state.needsPhone ? 'With country code.' : 'With country code. Optional if the card issuer already has one.'}
          />
          <TextField label="Card nickname" value={nickname} onChange={(e) => setNickname(e.target.value)} maxLength={20} placeholder="e.g. Online shopping" hint="Optional" />
          <Err error={error} />
          <div className="flex flex-col gap-1.5">
            <Button onClick={() => void create(nickname)} busy={busy} className="w-full">
              {busy ? 'Creating…' : 'Create card'}
            </Button>
            <Button
              variant="ghost"
              size="md"
              onClick={() => {
                setNickname('');
                void create('');
              }}
              disabled={busy}
              className="w-full"
            >
              Skip for now
            </Button>
          </div>
        </>
      )}

      {step === 'pin' && (
        <>
          <PinFlow
            header={
              <>
                <ProgressBar current={3} total={3} />
                <p className="mt-4 text-meta font-semibold text-hero">Step 3 of 3</p>
              </>
            }
            mode="create"
            onSave={async (pin) => {
              try {
                setState((await api<{ state: CardState }>('/api/card/pin', { method: 'POST', body: JSON.stringify({ pin }) })).state);
              } catch (e) {
                throw new Error(e instanceof ApiError ? e.message : 'Could not save the PIN. Try again.');
              }
            }}
            onLater={() => setStep('done')}
            onDone={() => setStep('done')}
          />
        </>
      )}

      {step === 'done' && (
        // Diseño del lienzo (CardReady): pantalla entera en azul, como la de espera de los flujos. Ocupa todo
        // lo que queda a la derecha del menú lateral para no quedar como una caja azul dentro de la página.
        <section role="dialog" aria-modal aria-label="Your card is ready" className="fixed inset-0 z-50 flex flex-col overflow-clip bg-hero px-5 pb-safe text-white lg:left-64">
          <span aria-hidden className="b-glow pointer-events-none absolute left-1/2 top-[120px] h-[300px] w-[360px] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(140,185,255,0.55),rgba(140,185,255,0))]" />
          <svg aria-hidden className="pointer-events-none absolute left-1/2 top-0 -translate-x-1/2" width="900" height="900" viewBox="0 0 900 900" fill="none">
            <g stroke="#FFFFFF" strokeOpacity="0.06">
              {[130, 200, 270, 340, 410].map((r) => (
                <circle key={r} cx="450" cy="270" r={r} />
              ))}
            </g>
          </svg>
          <div className="relative mx-auto flex w-full max-w-[400px] flex-1 flex-col items-center pt-[15vh] text-center">
            {/* La tarjeta "llega" inclinada y un brillo la cruza una vez (sin movimiento si se pidió menos animación). */}
            <div className="b-card-in relative w-[86%] max-w-[330px] overflow-clip rounded-[20px] shadow-[0_40px_60px_-26px_rgba(3,10,28,0.8)]">
              <ReadyCard last4={state.card?.last4} />
              <span aria-hidden className="b-sweep pointer-events-none absolute -top-5 left-0 h-[250px] w-[90px] bg-[linear-gradient(90deg,rgba(255,255,255,0),rgba(255,255,255,0.28),rgba(255,255,255,0))]" />
            </div>
            <h2 className="b-rise-1 mt-14 text-display font-semibold tracking-[-0.04em]">Your card is ready</h2>
            <p className="b-rise-2 mt-3.5 text-base leading-relaxed text-white/80">
              It spends straight from your balance:{' '}
              {/* En el celular el saldo va en su propia línea, como en el lienzo. */}
              <span className="block sm:inline">
                <span className="font-semibold tabular-nums text-white">${formatMoney(state.availableUsdc)}</span> available.
              </span>
            </p>
            <div className="b-rise-3 mt-auto flex w-full flex-col gap-2.5 pb-6 pt-10">
              <Button variant="onHero" onClick={() => run(async () => onActive(await refresh()))} busy={busy} className="w-full">
                View your card
              </Button>
              <Link href="/" className="flex h-[52px] items-center justify-center rounded-full text-base font-semibold text-white transition-colors hover:bg-white/10">
                Done
              </Link>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

/**
 * La tarjeta de "Your card is ready" tal como está en el lienzo (CardReady): marca arriba, "VIRTUAL" y los
 * últimos 4 números abajo, y los dos círculos de la marca en blanco translúcido para que no compitan con el azul.
 */
function ReadyCard({ last4 }: { last4?: string }) {
  return (
    <div className="relative flex aspect-[1.586] w-full flex-col justify-between overflow-clip rounded-[20px] bg-hero-deep px-[22px] py-5 text-left text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]">
      <svg aria-hidden className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 330 206" preserveAspectRatio="xMaxYMax slice" fill="none">
        <g stroke="#FFFFFF" strokeOpacity="0.1">
          {[60, 100, 140, 180, 220, 260].map((r) => (
            <circle key={r} cx="330" cy="206" r={r} />
          ))}
        </g>
      </svg>
      <span aria-hidden className="relative flex h-[26px] w-[26px] items-center justify-center rounded-lg bg-white/20">
        <span className="h-2.5 w-2.5 rounded-full border-[2.2px] border-white" />
      </span>
      <div className="relative flex items-end justify-between">
        <span className="flex flex-col gap-1">
          <span className="text-xs font-semibold tracking-[0.08em] text-white/85">VIRTUAL</span>
          <span className="text-copy font-medium tracking-[0.08em] tabular-nums">•••• {last4 ?? '••••'}</span>
        </span>
        <span aria-label="Mastercard" role="img" className="flex">
          <span className="h-[26px] w-[26px] rounded-full bg-white/55" />
          <span className="-ml-2.5 h-[26px] w-[26px] rounded-full bg-white/30" />
        </span>
      </div>
    </div>
  );
}
