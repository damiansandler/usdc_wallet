'use client';

import { useState } from 'react';
import { pinCheck } from '@/lib/ui/pin';
import { Button } from '../ui/button';
import { CheckIcon } from '../ui/icons';
import { CodeInput } from '../ui/inputs';
import { ProgressBar } from '../ui/progress';

/**
 * PIN de la tarjeta (spec 006): 4 casillas sobre un input real (se abre el teclado del dispositivo,
 * sin botonera propia), elegir y confirmar. `create` (alta) ofrece "Do this later"; `change` termina
 * en "PIN updated".
 */
export function PinFlow({
  mode,
  onSave,
  onLater,
  onDone,
  header,
}: {
  /** Reemplaza la barra propia de 2 pasos (ej. "Step 3 of 3" del alta de la tarjeta). */
  header?: React.ReactNode;
  mode: 'create' | 'change';
  /** Guarda el PIN en la API; si falla, tira el error para mostrarlo. */
  onSave: (pin: string) => Promise<void>;
  onLater?: () => void;
  onDone: () => void;
}) {
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const [mismatch, setMismatch] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const step = pinCheck(first, second);
  const confirming = first.length === 4;

  async function save(pin: string) {
    setBusy(true);
    setError(null);
    try {
      await onSave(pin);
      if (mode === 'change') setSaved(true);
      else onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the PIN. Try again.');
    } finally {
      setBusy(false);
    }
  }

  if (saved) {
    return (
      <section className="flex flex-col items-center pt-10 text-center" role="status">
        <span className="b-pop flex h-20 w-20 items-center justify-center rounded-full bg-positive-tint text-positive">
          <CheckIcon className="w-9 h-9" strokeWidth={2.6} />
        </span>
        <h2 className="mt-6 text-heading font-semibold tracking-[-0.03em] text-ink">PIN updated</h2>
        <p className="mt-2 text-base text-muted">Use it at card terminals from now on.</p>
        <Button onClick={onDone} className="mt-10 w-full max-w-sm">
          Done
        </Button>
      </section>
    );
  }

  const title = confirming ? 'Confirm your PIN' : mode === 'create' ? 'Set your card PIN' : 'Choose a new PIN';
  const sub = mismatch ? "The PINs don't match. Try again." : confirming ? 'Enter the same 4 digits again.' : 'Avoid easy ones like 1234 or your birth year.';

  return (
    // flex-1: las acciones van al pie en el celular, como en el resto de los flujos.
    <section className="flex flex-1 flex-col">
      {header ?? <ProgressBar current={confirming ? 2 : 1} total={2} />}
      <h2 className="mt-6 text-heading font-semibold leading-tight tracking-[-0.03em] text-ink">{title}</h2>
      <p className={`mt-2 text-base ${mismatch ? 'font-semibold text-danger' : 'text-muted'}`} aria-live="polite">
        {sub}
      </p>
      <div className="mt-8">
        {/* Una casilla por paso: al pasar a confirmar se monta otra, que toma el foco sola. */}
        {confirming ? (
          <CodeInput
            key="second"
            length={4}
            masked
            boxSize="lg"
            autoFocus
            label="Confirm the 4-digit PIN"
            value={second}
            invalid={mismatch}
            disabled={busy}
            onChange={(v) => {
              setSecond(v);
              setMismatch(false);
              if (pinCheck(first, v) === 'mismatch') {
                setMismatch(true);
                setSecond('');
              } else if (pinCheck(first, v) === 'ok') void save(v);
            }}
          />
        ) : (
          <CodeInput key="first" length={4} masked boxSize="lg" autoFocus label="4-digit PIN" value={first} onChange={setFirst} />
        )}
      </div>
      {error && (
        <p role="alert" className="mt-5 rounded-2xl bg-danger-tint px-3.5 py-3 text-sm font-medium text-danger">
          {error}
        </p>
      )}
      {/*
        Cada paso avanza solo al completar las 4 cifras y la confirmación guarda sola: no hay un botón que no haga
        nada. El principal aparece mientras guarda ("Saving…") o para reintentar si falló.
      */}
      <div className="mt-auto flex flex-col gap-1.5 pt-8 lg:mt-8">
        {(busy || (error && step === 'ok')) && (
          <Button onClick={() => void save(first)} busy={busy} className="w-full">
            {busy ? 'Saving…' : 'Try again'}
          </Button>
        )}
        {confirming && !busy && (
          <Button
            variant="ghost"
            size="md"
            onClick={() => {
              setFirst('');
              setSecond('');
              setMismatch(false);
            }}
            className="w-full"
          >
            Start over
          </Button>
        )}
        {onLater && (
          <Button variant="ghost" size="md" onClick={onLater} disabled={busy} className="w-full">
            Do this later
          </Button>
        )}
      </div>
    </section>
  );
}
