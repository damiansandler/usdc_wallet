'use client';

import { useEffect, useState } from 'react';

const prefersReducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

/**
 * Avance de 0 a 1 de una animación corta, con requestAnimationFrame. Arranca cada vez que cambia `trigger`;
 * con `trigger` null no anima (queda en 1). Con "reducir movimiento" del sistema salta directo a 1:
 * el número se ve final desde el principio.
 */
export function useTween(trigger: number | null, duration = 700): number {
  const [progress, setProgress] = useState(() => (trigger === null || prefersReducedMotion() ? 1 : 0));
  useEffect(() => {
    if (trigger === null || prefersReducedMotion()) {
      // Sin animación: el valor final, ya (efecto externo: la preferencia del sistema).
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setProgress(1);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      setProgress(t);
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [trigger, duration]);
  return progress;
}
