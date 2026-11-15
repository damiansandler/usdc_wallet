'use client';

/** Teclado de 4 dígitos para el PIN (nunca se muestra el número, solo puntos). */
export function PinPad({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'];
  return (
    <div className="space-y-4">
      <div className="flex justify-center gap-3" aria-label={`${value.length} of 4 digits`}>
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className={`flex h-16 w-14 items-center justify-center rounded-2xl border-2 text-2xl ${i === value.length ? 'border-usdc' : 'border-slate-200'}`}>
            {value[i] ? '•' : ''}
          </div>
        ))}
      </div>
      <div className="mx-auto grid max-w-xs grid-cols-3 gap-2">
        {keys.map((k, i) =>
          k === '' ? (
            <span key={i} />
          ) : (
            <button
              key={i}
              type="button"
              aria-label={k === '⌫' ? 'Delete' : k}
              onClick={() => onChange(k === '⌫' ? value.slice(0, -1) : value.length < 4 ? value + k : value)}
              className="rounded-xl bg-slate-100 py-3 text-lg font-semibold text-slate-900 hover:bg-slate-200"
            >
              {k}
            </button>
          ),
        )}
      </div>
    </div>
  );
}
