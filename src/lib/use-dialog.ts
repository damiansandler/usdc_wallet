'use client';

import { useEffect, useRef, useState } from 'react';

// Stack of open dialogs: only the top one responds to Escape and Tab (e.g. the PIN over the card panel).
const stack: HTMLElement[] = [];

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), iframe, [tabindex]:not([tabindex="-1"])';

/**
 * Keyboard behavior of a modal dialog: on open it moves focus inside, Tab doesn't escape
 * to the screen behind, Escape closes (if `canClose`) and on close focus returns to where it was.
 * The element with the ref needs `tabIndex={-1}` to be able to receive the initial focus.
 */
export function useDialog<T extends HTMLElement>(onClose: () => void, canClose = true) {
  const ref = useRef<T>(null);
  // Read at render, before an inner autoFocus moves the focus: that is how we know where to return.
  const [before] = useState(() => (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement ? document.activeElement : null));
  // Refs so the listeners aren't reinstalled (nor focus moved) every time props change.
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
    // If the one that opened no longer exists (e.g. Send → Send cash replaces one screen with another), focus goes back to
    // where the previous screen left it when it closed: the button that opened the whole flow.
    // Computed only once: in development's test remount, focus is already inside the dialog.
    const active = document.activeElement;
    returnTo.current ??= before?.isConnected ? before : active instanceof HTMLElement && active !== document.body && !el.contains(active) ? active : null;
    stack.push(el);
    // If a field already took focus with autoFocus, that is respected; otherwise, the dialog itself (the reader announces it).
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
      // Only if the dialog already left the page: in development React unmounts and remounts as a test
      // (the node is still there) and moving focus out would steal autoFocus from the field inside.
      if (!el.isConnected && returnTo.current?.isConnected) returnTo.current.focus({ preventScroll: true });
    };
  }, [before]);

  return ref;
}
