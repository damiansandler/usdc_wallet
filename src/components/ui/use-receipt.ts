'use client';

import { useCallback, useState } from 'react';
import { usePrivy } from '@privy-io/react-auth';

/**
 * Downloads an operation's PDF receipt (`/api/…/receipt` routes, with the user's session).
 * Used by each flow's receipts and the Activity detail.
 */
export function useReceiptDownload() {
  const { getAccessToken } = usePrivy();
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const download = useCallback(
    async (path: string, filename: string) => {
      setDownloading(true);
      setError(null);
      try {
        const token = await getAccessToken();
        const res = await fetch(path, { headers: { authorization: `Bearer ${token}` } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const url = URL.createObjectURL(await res.blob());
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      } catch {
        setError('Could not download the receipt. Try again.');
      } finally {
        setDownloading(false);
      }
    },
    [getAccessToken],
  );

  return { download, downloading, error };
}
