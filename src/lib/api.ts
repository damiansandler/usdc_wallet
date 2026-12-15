'use client';

import { useCallback } from 'react';
import { usePrivy } from '@privy-io/react-auth';

export class ApiError extends Error {
  constructor(public status: number, message: string, public body: Record<string, unknown>) {
    super(message);
  }
}

/** fetch authenticated with the Privy access token. */
export function useApi() {
  const { getAccessToken } = usePrivy();
  return useCallback(
    async <T,>(path: string, init: RequestInit = {}): Promise<T> => {
      const token = await getAccessToken();
      const res = await fetch(path, {
        ...init,
        headers: {
          ...(init.body ? { 'content-type': 'application/json' } : {}),
          ...init.headers,
          authorization: `Bearer ${token}`,
        },
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new ApiError(res.status, body.error ?? `Request failed (${res.status})`, body);
      return body as T;
    },
    [getAccessToken],
  );
}

export type FaucetStatus = {
  isAdmin: boolean;
  paused: boolean;
  drip: string;
  maxPerDay: string;
  usedLast24h: string;
  remaining: string;
  nextAllowedAt: number | null;
};
