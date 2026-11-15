'use client';

import { useCallback, useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { useSignMessage } from '@privy-io/react-auth';
import { ApiError, useApi } from '@/lib/api';
import { CardArt } from './card-art';
import { PinPad } from './pin-pad';
import { formatMoney, type CardState } from './types';

type Step = 'intro' | 'type' | 'verify' | 'checking' | 'details' | 'pin' | 'done';

const primaryCls = 'w-full inline-flex items-center justify-center gap-2 rounded-2xl bg-slate-900 px-5 py-3.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50';
const ghostCls = 'w-full inline-flex items-center justify-center rounded-2xl border border-slate-200 bg-white px-5 py-3.5 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50';
const inputCls = 'mt-1 w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-usdc focus:ring-3 focus:ring-usdc/15';

function Head({ title, sub }: { title: string; sub?: string }) {
  return (
    <div className="text-center">
      <h1 className="text-3xl font-semibold tracking-tight text-slate-900">{title}</h1>
      {sub && <p className="mt-2 text-slate-500">{sub}</p>}
    </div>
  );
}

function Err({ error }: { error: string | null }) {
  return error ? <p className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p> : null;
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

/**
 * Alta de la tarjeta (spec 004): Ready to create your card? → Virtual / Physical → verificar identidad
 * (pantalla de Immersve, con QR para el celular) → datos (teléfono y apodo) → PIN → lista.
 */
export function GetCardFlow({ initial, onActive }: { initial: CardState; onActive: (s: CardState) => void }) {
  const api = useApi();
  const { signMessage } = useSignMessage();
  const [state, setState] = useState(initial);
  const [step, setStep] = useState<Step>(() => (initial.stage === 'not_started' || initial.stage === 'login_required' ? 'intro' : stepFor(initial)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(initial.stage === 'kyc_rejected' ? 'Immersve could not verify your identity. Try again with another document.' : null);
  const [phone, setPhone] = useState('');
  const [nickname, setNickname] = useState('');
  const [pin, setPin] = useState('');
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

  // Primer paso: login en el servicio de la tarjeta con la wallet (firma de un mensaje, sin gas).
  const start = () =>
    run(async () => {
      let s = state;
      if (s.stage === 'not_started' || s.stage === 'login_required') {
        const { requestId, message } = await api<{ requestId: string; message: string }>('/api/card/login', { method: 'POST' });
        const { signature } = await signMessage({ message }, { uiOptions: { title: 'Sign in to the card service', description: 'No gas, nothing moves.' } });
        s = (await api<{ state: CardState }>('/api/card/login/complete', { method: 'POST', body: JSON.stringify({ requestId, message, signature }) })).state;
        setState(s);
      }
      if (s.stage === 'active') return onActive(s);
      setStep('type');
    });

  // Al elegir la tarjeta se piden estado y enlace de verificación nuevos (el del login pudo haber vencido).
  const chooseVirtual = () =>
    run(async () => {
      const s = await refresh();
      setStep(stepFor(s) === 'intro' ? 'verify' : stepFor(s));
    });

  // El enlace de Immersve vence a los 5 minutos: se pide uno nuevo cada vez que se muestra o se toca.
  useEffect(() => {
    const url = state.kycUrl;
    if (step !== 'verify' || !url) return;
    let cancelled = false;
    QRCode.toDataURL(url, { margin: 1, width: 220 })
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

  // El botón es un enlace al último enlace de verificación (renovado cada 2 minutos), abierto con
  // `noopener`; al tocarlo se pide otro para la próxima vez.
  const afterOpen = () => void refresh().catch(() => undefined);

  // Mientras Immersve revisa, se consulta cada 3 segundos.
  useEffect(() => {
    if (step !== 'checking') return;
    const t = setInterval(async () => {
      try {
        const s = await refresh();
        if (s.stage === 'kyc_rejected') {
          setError('Immersve could not verify your identity. Try again with another document.');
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

  const savePin = () =>
    run(async () => {
      const r = await api<{ state: CardState }>('/api/card/pin', { method: 'POST', body: JSON.stringify({ pin }) });
      setState(r.state);
      setPin('');
      setStep('done');
    });

  const panel = 'rounded-3xl border border-slate-200/80 bg-white p-6 sm:p-8 space-y-6';

  return (
    <div className="mx-auto w-full max-w-xl space-y-6">
      {step === 'intro' && (
        <div className="space-y-8">
          <div className="flex justify-center">
            <CardArt />
          </div>
          <Head title="Ready to create your card?" sub="A virtual Mastercard that spends your USDC balance. Test mode: fake money only." />
          <Err error={error} />
          <button type="button" onClick={start} disabled={busy} className={primaryCls}>
            {busy ? 'Waiting for your signature…' : 'Get your card'}
          </button>
          <p className="text-center text-xs text-slate-400">You&apos;ll sign a message with your wallet (no gas) to open your card account.</p>
        </div>
      )}

      {step === 'type' && (
        <div className="space-y-6">
          <Head title="Add a new card" />
          <div className="grid grid-cols-2 rounded-2xl bg-slate-100 p-1 text-sm font-semibold">
            <span className="rounded-xl bg-white py-2.5 text-center shadow">Virtual</span>
            <span className="py-2.5 text-center text-slate-400">Physical · Soon</span>
          </div>
          <p className="text-center text-sm text-slate-500">1 virtual card per account</p>
          <div className="flex justify-center">
            <CardArt />
          </div>
          <div className="text-center">
            <p className="font-semibold text-slate-900">Virtual card</p>
            <p className="text-sm text-slate-500">Use it online right away. It spends straight from your USDC balance.</p>
          </div>
          <button type="button" onClick={chooseVirtual} className={primaryCls}>
            Select virtual card
          </button>
          <p className="text-center text-[11px] text-slate-400">Issued by Immersve (Mastercard principal member) — test environment.</p>
        </div>
      )}

      {step === 'verify' && (
        <div className={panel}>
          <Head title="Verify your identity" sub="Required once by the card issuer. It happens in Immersve's own screen: this app never sees your document." />
          <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-600">
            <li>Photo of an ID (front and back)</li>
            <li>A quick face scan</li>
          </ol>
          <Err error={error} />
          {state.kycUrl ? (
            <a href={state.kycUrl} target="_blank" rel="noopener noreferrer" onClick={afterOpen} className={primaryCls}>
              Verify identity ↗
            </a>
          ) : (
            <button type="button" onClick={() => run(async () => void (await refresh()))} disabled={busy} className={primaryCls}>
              Get a verification link
            </button>
          )}
          {qr && qr.url === state.kycUrl && (
            <div className="flex flex-col items-center gap-2 rounded-2xl bg-slate-50 p-4">
              {/* eslint-disable-next-line @next/next/no-img-element -- QR generado en el navegador (data URL) */}
              <img src={qr.image} alt="QR code to verify your identity on your phone" className="h-44 w-44" />
              <p className="text-xs text-slate-500">or scan with your phone (it needs the camera)</p>
            </div>
          )}
          <ul className="list-disc space-y-1 pl-5 text-xs text-slate-500">
            <li>Test mode: you can use Immersve&apos;s test documents.</li>
            <li>The link is valid for 5 minutes; tapping the button always gets a new one.</li>
          </ul>
          <button type="button" onClick={() => setStep('checking')} className={ghostCls}>
            I&apos;ve finished
          </button>
        </div>
      )}

      {step === 'checking' && (
        <div className={`${panel} text-center`}>
          <div className="flex justify-center text-usdc">
            <span className="h-10 w-10 animate-spin rounded-full border-4 border-current border-t-transparent" />
          </div>
          <Head title="Checking your identity…" sub="Usually a few seconds. You can leave: we check again when you come back." />
          <button type="button" onClick={() => setStep('verify')} className={ghostCls}>
            Back to verification
          </button>
        </div>
      )}

      {step === 'details' && (
        <div className={panel}>
          <Head title="Card details" />
          <label className="block">
            <span className="text-xs text-slate-500">Mobile number (with country code)</span>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="+1 555 123 4567" className={inputCls} />
            {!state.needsPhone && <span className="text-[11px] text-slate-400">Optional: Immersve already has one.</span>}
          </label>
          <label className="block">
            <span className="text-xs text-slate-500">Card nickname (optional)</span>
            <input value={nickname} onChange={(e) => setNickname(e.target.value)} maxLength={20} placeholder="e.g. Online shopping" className={inputCls} />
          </label>
          <p className="text-[11px] text-slate-400">The name on the card comes from your verified ID and can&apos;t be changed.</p>
          <Err error={error} />
          <div className="flex gap-3">
            <button type="button" onClick={() => { setNickname(''); void create(''); }} disabled={busy} className={ghostCls}>
              Skip
            </button>
            <button type="button" onClick={() => void create(nickname)} disabled={busy} className={primaryCls}>
              {busy ? 'Creating…' : 'Create card'}
            </button>
          </div>
        </div>
      )}

      {step === 'pin' && (
        <div className={panel}>
          <Head title="Set your PIN" sub="You'll need it when a terminal asks for it." />
          <PinPad value={pin} onChange={setPin} onSubmit={savePin} />
          <Err error={error} />
          <button type="button" onClick={savePin} disabled={busy || pin.length !== 4} className={primaryCls}>
            {busy ? 'Saving…' : 'Continue'}
          </button>
          <button type="button" onClick={() => setStep('done')} disabled={busy} className={ghostCls}>
            Do this later
          </button>
        </div>
      )}

      {step === 'done' && (
        <div className={`${panel} text-center`}>
          <div className="mx-auto flex h-20 w-20 items-center justify-center rounded-full border-4 border-emerald-500 text-3xl text-emerald-600">✓</div>
          <Head title="Your card is ready" sub={`It spends your USDC balance: $${formatMoney(state.availableUsdc)} available.`} />
          <button type="button" onClick={() => run(async () => onActive(await refresh()))} disabled={busy} className={primaryCls}>
            View your card
          </button>
        </div>
      )}
    </div>
  );
}
