'use client';

import { useCallback, useRef, useState } from 'react';
import { CheckIcon } from './icons';

/** Short notice at the bottom of the screen ("Address copied"). */
export function useToast() {
  const [toast, setToast] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = useCallback((message: string) => {
    if (timer.current) clearTimeout(timer.current);
    setToast(message);
    timer.current = setTimeout(() => setToast(null), 2400);
  }, []);
  return { toast, showToast };
}

export function Toast({ message }: { message: string | null }) {
  return (
    <div
      aria-live="polite"
      className={`pointer-events-none fixed bottom-24 left-1/2 z-[70] -translate-x-1/2 transition-all duration-300 lg:bottom-8 lg:left-[calc(50%+8rem)] ${
        message ? 'translate-y-0 opacity-100' : 'translate-y-6 opacity-0'
      }`}
    >
      {message && (
        <div className="flex items-center gap-2.5 rounded-full bg-ink py-3 pl-3.5 pr-5 text-sm font-medium text-white shadow-dialog">
          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-positive text-white">
            <CheckIcon className="w-3.5 h-3.5" strokeWidth={3} />
          </span>
          {message}
        </div>
      )}
    </div>
  );
}
