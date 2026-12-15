'use client';

import { useEffect, useState } from 'react';

const prefersReducedMotion = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

/**
 * Progress from 0 to 1 of a short animation, with requestAnimationFrame. Starts every time `trigger` changes;
 * with `trigger` null it doesn't animate (stays at 1). With the system's "reduce motion" it jumps straight to 1:
 * the number looks final from the start.
 */
export function useTween(trigger: number | null, duration = 700): number {
  const [progress, setProgress] = useState(() => (trigger === null || prefersReducedMotion() ? 1 : 0));
  useEffect(() => {
    if (trigger === null || prefersReducedMotion()) {
      // No animation: the final value, right away (external effect: the system preference).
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
