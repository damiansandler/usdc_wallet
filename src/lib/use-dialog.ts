'use client';

import { useEffect, useRef, useState } from 'react';

// Pila de diálogos abiertos: solo el de arriba responde a Escape y Tab (ej. el PIN sobre el panel de la tarjeta).
const stack: HTMLElement[] = [];

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), iframe, [tabindex]:not([tabindex="-1"])';

/**
 * Comportamiento de teclado de un diálogo modal: al abrir lleva el foco adentro, Tab no se escapa
 * a la pantalla de atrás, Escape cierra (si `canClose`) y al cerrar el foco vuelve a donde estaba.
 * El elemento con el ref necesita `tabIndex={-1}` para poder recibir el foco inicial.
 */
export function useDialog<T extends HTMLElement>(onClose: () => void, canClose = true) {
  const ref = useRef<T>(null);
  // Se lee al renderizar, antes de que un autoFocus de adentro mueva el foco: así se sabe a dónde volver.
  const [before] = useState(() => (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement ? document.activeElement : null));
  // Refs para no reinstalar los listeners (ni mover el foco) cada vez que cambian las props.
  const returnTo = useRef<HTMLElement | null>(null);
  const close = useRef(onClose);
  const allowed = useRef(canClose);
  useEffect(() => {
    close.current = onClose;
    allowed.current = canClose;
  });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Si el que abrió ya no existe (ej. Send → Send cash reemplaza una pantalla por otra), se vuelve a
    // donde dejó el foco la pantalla anterior al cerrarse: el botón que abrió todo el flujo.
    // Se calcula una sola vez: en el montaje de prueba de desarrollo el foco ya está adentro del diálogo.
    const active = document.activeElement;
    returnTo.current ??= before?.isConnected ? before : active instanceof HTMLElement && active !== document.body && !el.contains(active) ? active : null;
    stack.push(el);
    // Si un campo ya tomó el foco con autoFocus, se respeta; si no, el diálogo mismo (el lector lo anuncia).
    if (!el.contains(document.activeElement)) el.focus({ preventScroll: true });

    const onKey = (e: KeyboardEvent) => {
      if (stack[stack.length - 1] !== el) return;
      if (e.key === 'Escape') {
        if (allowed.current) {
          e.preventDefault();
          close.current();
        }
        return;
      }
      if (e.key !== 'Tab') return;
      const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((n) => n.getClientRects().length > 0);
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === el || !el.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !el.contains(active))) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      stack.splice(stack.indexOf(el), 1);
      // Solo si el diálogo ya salió de la página: en desarrollo React desmonta y vuelve a montar de prueba
      // (el nodo sigue ahí) y mover el foco afuera le robaría el autoFocus al campo de adentro.
      if (!el.isConnected && returnTo.current?.isConnected) returnTo.current.focus({ preventScroll: true });
    };
  }, [before]);

  return ref;
}
