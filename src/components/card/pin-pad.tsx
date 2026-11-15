'use client';

import { useRef } from 'react';

/**
 * PIN de 4 dígitos con el teclado del dispositivo (en el celular, el numérico). Un solo campo
 * invisible recibe lo que se escribe; los 4 recuadros muestran puntos, nunca el número.
 */
export function PinPad({ value, onChange, onSubmit }: { value: string; onChange: (v: string) => void; onSubmit?: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="group relative mx-auto w-fit" onClick={() => input.current?.focus()}>
      <input
        ref={input}
        autoFocus
        type="password"
        inputMode="numeric"
        autoComplete="off"
        maxLength={4}
        aria-label="PIN (4 digits)"
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 4))}
        onKeyDown={(e) => e.key === 'Enter' && value.length === 4 && onSubmit?.()}
        className="absolute inset-0 h-full w-full cursor-text opacity-0"
      />
      <div className="flex justify-center gap-3" aria-hidden>
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className={`flex h-16 w-14 items-center justify-center rounded-2xl border-2 text-2xl text-slate-900 ${
              i === Math.min(value.length, 3) ? 'border-slate-200 group-focus-within:border-usdc' : 'border-slate-200'
            }`}
          >
            {value[i] ? '•' : ''}
          </div>
        ))}
      </div>
    </div>
  );
}
