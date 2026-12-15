'use client';

import { useId, useRef, useState } from 'react';
import { acceptAmount, activeCodeBox, sanitizeAmount, sanitizeCode } from '@/lib/ui/amount';

/**
 * Large amount with the device keyboard (spec 006, rule 3): a real input, no custom keypad.
 * The width follows what is typed so the number stays centered next to the symbol.
 */
export function AmountInput({
  value,
  onChange,
  label,
  prefix = '$',
  suffix,
  invalid = false,
  autoFocus = false,
  disabled = false,
  ariaLabel = 'Amount',
  maxDecimals = 6,
}: {
  value: string;
  onChange: (v: string) => void;
  label?: string;
  prefix?: string;
  suffix?: string;
  invalid?: boolean;
  autoFocus?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  /** Decimales permitidos (USDC: 6, centavos: 2). */
  maxDecimals?: number;
}) {
  const id = useId();
  // Shows what the user typed and interprets the full text: key by key,
  // "1," would become "1." before "000" arrives and "1,000" would end up as 1.
  const [raw, setRaw] = useState(value);
  // If the amount changes from outside (a suggested amount, "Max"), that one is shown. It is compared against the previous
  // value, not the text: so a value that wouldn't stay the same once cleaned doesn't redraw endlessly.
  const [prevValue, setPrevValue] = useState(value);
  if (value !== prevValue) {
    setPrevValue(value);
    if (sanitizeAmount(raw, maxDecimals) !== value) setRaw(value);
  }
  return (
    <div className="flex flex-col items-center">
      {label && (
        <label htmlFor={id} className="text-sm font-medium text-muted">
          {label}
        </label>
      )}
      <div className="mt-1.5 flex items-baseline justify-center">
        {prefix && (
          <span aria-hidden className="text-amount-lg font-semibold leading-tight tracking-[-0.05em] text-faint">
            {prefix}
          </span>
        )}
        {/*
          An invisible mirror text with the same content sets the width (works in all browsers):
          the number sits right next to the symbol and the cursor right after the last digit. Proportional digits:
          with fixed-width ones, a lone "1" left a gap before the cursor.
        */}
        <span className="relative inline-block max-w-[6.5em] text-amount-lg font-semibold leading-tight tracking-[-0.05em]">
          <span aria-hidden className="invisible block overflow-hidden whitespace-pre pr-[0.06em]">
            {raw || '0'}
          </span>
          <input
            id={id}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            size={1}
            autoFocus={autoFocus}
            disabled={disabled}
            aria-label={label ? undefined : ariaLabel}
            aria-invalid={invalid || undefined}
            placeholder="0"
            value={raw}
            onChange={(e) => {
              const next = e.target.value.replace(/[^0-9.,]/g, '');
              const accepted = acceptAmount(next, maxDecimals);
              if (accepted === null) return; // extra decimals: the key is ignored
              setRaw(next);
              onChange(accepted);
            }}
            // On top of the mirror text and the same size: the input's own width doesn't count.
            className={`absolute inset-0 h-full w-full min-w-0 border-0 bg-transparent p-0 text-amount-lg caret-hero outline-none placeholder:text-faint ${invalid ? 'text-danger' : 'text-ink'}`}
            style={{ font: 'inherit', letterSpacing: 'inherit' }}
          />
        </span>
        {suffix && <span className="ml-2 text-2xl font-bold text-hero">{suffix}</span>}
      </div>
    </div>
  );
}

/**
 * N-digit code (email sign-in, card PIN): visible boxes over a real input,
 * so the phone opens its numeric keypad and code autofill works.
 */
export function CodeInput({
  length,
  value,
  onChange,
  masked = false,
  invalid = false,
  autoFocus = false,
  disabled = false,
  label,
  boxSize = 'md',
}: {
  length: number;
  value: string;
  onChange: (v: string) => void;
  masked?: boolean;
  invalid?: boolean;
  autoFocus?: boolean;
  disabled?: boolean;
  label: string;
  boxSize?: 'md' | 'lg';
}) {
  const ref = useRef<HTMLInputElement>(null);
  const id = useId();
  // The highlighted box follows the real focus: with no focus, none looks active.
  const [focused, setFocused] = useState(false);
  const box = boxSize === 'lg' ? 'h-[68px] w-16 rounded-[18px]' : 'h-[60px] rounded-[14px]';
  return (
    <div className={`relative ${invalid ? 'b-shake' : ''}`}>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <div aria-hidden className={boxSize === 'lg' ? 'flex justify-center gap-3' : 'grid gap-2'} style={boxSize === 'lg' ? undefined : { gridTemplateColumns: `repeat(${length}, minmax(0, 1fr))` }}>
        {Array.from({ length }, (_, i) => {
          const ch = value[i];
          // With all filled, the last one is highlighted, so it is clear where the cursor goes next.
          const active = !disabled && i === activeCodeBox(value.length, length, focused);
          return (
            <span
              key={i}
              className={`flex items-center justify-center border-[1.5px] bg-white text-heading font-semibold tabular-nums transition-colors ${box} ${
                invalid ? 'border-danger' : active ? 'border-hero shadow-[0_0_0_4px_rgba(27,78,155,0.12)]' : ch ? 'border-ink' : 'border-line-strong'
              }`}
            >
              {ch ? masked ? <span className="h-3.5 w-3.5 rounded-full bg-ink" /> : ch : active ? <span className="b-caret h-[26px] w-0.5 rounded bg-hero" /> : null}
            </span>
          );
        })}
      </div>
      <input
        ref={ref}
        id={id}
        type={masked ? 'password' : 'text'}
        inputMode="numeric"
        autoComplete={masked ? 'off' : 'one-time-code'}
        // No maxLength: when pasting "123 456" the browser would cut before the space is removed.
        autoFocus={autoFocus}
        disabled={disabled}
        aria-invalid={invalid || undefined}
        value={value}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={(e) => onChange(sanitizeCode(e.target.value, length))}
        className="absolute inset-0 h-full w-full cursor-text opacity-0"
      />
    </div>
  );
}

/** Direction B text field (56 px, soft border, blue focus). */
export function TextField({
  label,
  hint,
  error,
  trailing,
  className = '',
  ...rest
}: React.InputHTMLAttributes<HTMLInputElement> & { label?: string; hint?: React.ReactNode; error?: string | null; trailing?: React.ReactNode }) {
  const id = useId();
  return (
    <div className={`flex flex-col gap-1.5 ${className}`}>
      {label && (
        <label htmlFor={rest.id ?? id} className="px-1 text-sm font-semibold text-ink">
          {label}
        </label>
      )}
      <div
        className={`flex h-14 items-center gap-2 rounded-2xl border-[1.5px] bg-white pl-4 pr-2 transition-shadow focus-within:border-hero focus-within:shadow-[0_0_0_4px_rgba(27,78,155,0.12)] ${
          error ? 'border-danger' : 'border-line-strong'
        }`}
      >
        <input id={rest.id ?? id} aria-invalid={!!error || undefined} {...rest} className="min-w-0 flex-1 border-0 bg-transparent text-base text-ink outline-none placeholder:text-muted disabled:text-muted" />
        {trailing}
      </div>
      {error ? <p className="px-1 text-meta font-semibold text-danger">{error}</p> : hint ? <p className="px-1 text-meta text-muted">{hint}</p> : null}
    </div>
  );
}
