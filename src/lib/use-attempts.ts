import { useState } from 'react';

/**
 * Idempotency keys of a send screen, one per send (`id`: who gets it and how much). Confirming the same send
 * again, even after going back or typing it again, finds the first one instead of starting another. Release an id only when
 * that send certainly didn't move money.
 */
export function useAttempts() {
  const [attempts] = useState(() => {
    const keys = new Map<string, string>();
    return {
      keyFor(id: string) {
        const key = keys.get(id) ?? crypto.randomUUID();
        keys.set(id, key);
        return key;
      },
      release: (id: string) => void keys.delete(id),
    };
  });
  return attempts;
}
