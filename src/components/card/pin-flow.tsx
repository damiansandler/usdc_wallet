'use client';

import { useState } from 'react';
import { pinCheck } from '@/lib/ui/pin';
import { Button } from '../ui/button';
import { CheckIcon } from '../ui/icons';
import { CodeInput } from '../ui/inputs';
import { ProgressBar } from '../ui/progress';

/**
 * Card PIN (spec 006): 4 boxes over a real input (the device keyboard opens,
 * no custom keypad), choose and confirm. `create` (sign-up) offers "Do this later"; `change` ends
 * in "PIN updated".
 */
export function PinFlow({
  mode,
  onSave,
  onLater,
  onDone,
  header,
}: {
  /** Replaces the own 2-step bar (e.g. the card sign-up's "Step 3 of 3"). */
  header?: React.ReactNode;
  mode: 'create' | 'change';
  /** Saves the PIN in the API; if it fails, throws the error so it can be shown. */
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
    // flex-1: actions go at the bottom on mobile, as in the rest of the flows.
    <section className="flex flex-1 flex-col">
      {header ?? <ProgressBar current={confirming ? 2 : 1} total={2} />}
      <h2 className="mt-6 text-heading font-semibold leading-tight tracking-[-0.03em] text-ink">{title}</h2>
      <p className={`mt-2 text-base ${mismatch ? 'font-semibold text-danger' : 'text-muted'}`} aria-live="polite">
        {sub}
      </p>
      <div className="mt-8">
        {/* One box per step: when moving to confirm another one mounts and takes focus by itself. */}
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
        Each step advances by itself on completing the 4 digits and the confirmation saves by itself: there is no button that does
        nothing. The main one appears while saving ("Saving…") or to retry if it failed.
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
