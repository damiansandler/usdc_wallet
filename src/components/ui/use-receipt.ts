'use client';

import { useCallback, useState } from 'react';
import { usePrivy } from '@privy-io/react-auth';

/**
 * Descarga el comprobante PDF de una operación (rutas `/api/…/receipt`, con la sesión del usuario).
 * Lo usan los comprobantes de cada flujo y el detalle de la Actividad.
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
