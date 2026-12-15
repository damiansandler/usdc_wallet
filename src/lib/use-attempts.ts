import { useState } from 'react';

/** A send the user signed and whose result they haven't seen yet. */
type Signed = { key: string; sendId: string; at: number };

const STORE = 'signed-sends';
/** The signature is valid for 15 minutes: after that, Activity already shows whether the send went out. */
const REMEMBER_MS = 15 * 60 * 1000;

function readSigned(): Record<string, Signed> {
  try {
    const all = JSON.parse(sessionStorage.getItem(STORE) ?? '{}') as Record<string, Signed>;
    return Object.fromEntries(Object.entries(all).filter(([, s]) => Date.now() - s.at < REMEMBER_MS));
  } catch {
    return {}; // storage blocked or unreadable: the attempt still lives while the screen is open
  }
}

function writeSigned(all: Record<string, Signed>) {
  try {
    sessionStorage.setItem(STORE, JSON.stringify(all));
  } catch {
    // same as above
  }
}

/**
 * Idempotency keys of a send screen, one per send (`id`: who gets it and how much). Confirming the same send again
 * finds the first one instead of starting another. Once signed, a send is remembered in this tab until its result is
 * shown, even if the user goes back, closes the screen or reloads the page.
 */
export function useAttempts() {
  const [attempts] = useState(() => {
    const keys = new Map<string, string>();
    const signed = new Map<string, string>();
    return {
      /** The key to send, and the id of the send if the user had already signed it. */
      start(id: string): { key: string; signedId: string | null } {
        const stored = readSigned()[id];
        const key = keys.get(id) ?? stored?.key ?? crypto.randomUUID();
        keys.set(id, key);
        return { key, signedId: signed.get(id) ?? stored?.sendId ?? null };
      },
      signed(id: string, sendId: string) {
        signed.set(id, sendId);
        writeSigned({ ...readSigned(), [id]: { key: keys.get(id)!, sendId, at: Date.now() } });
      },
      /** The user saw the result, or the send certainly didn't move money: the next one is a new attempt. */
      release(id: string) {
        keys.delete(id);
        signed.delete(id);
        const rest = readSigned();
        delete rest[id];
        writeSigned(rest);
      },
    };
  });
  return attempts;
}
