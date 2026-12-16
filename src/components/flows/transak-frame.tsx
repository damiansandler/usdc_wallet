'use client';

import { useEffect, useRef } from 'react';

/** Transak iframe: listens to its events (order created / close). Only accepts messages from the iframe itself. */
export function TransakFrame({ url, onOrder, onClose }: { url: string; onOrder: (orderId: string) => Promise<boolean>; onClose: () => void }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const sent = useRef(false);
  useEffect(() => {
    function onMessage(e: MessageEvent) {
      if (e.source !== ref.current?.contentWindow) return;
      if (!/^https:\/\/([a-z0-9-]+\.)*transak\.com$/.test(e.origin)) return;
      const data = (e.data ?? {}) as { event_id?: string; data?: Record<string, unknown> };
      // The widget opens in "the app sends the crypto" mode: Transak reports the order instead of showing the address.
      if (data.event_id === 'TRANSAK_WALLET_REDIRECTION' || data.event_id === 'TRANSAK_ORDER_CREATED') {
        const d = data.data ?? {};
        const orderId = (d.orderId ?? d.id ?? (d.status as Record<string, unknown> | undefined)?.id) as string | undefined;
        if (orderId && !sent.current) {
          sent.current = true;
          // If the order couldn't be verified, a new notice (or the close) from the widget is accepted.
          onOrder(String(orderId)).then((ok) => {
            if (!ok) sent.current = false;
          });
        }
      }
      if (data.event_id === 'TRANSAK_WIDGET_CLOSE' && !sent.current) onClose();
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [onOrder, onClose]);
  return (
    <div className="-mx-5 mt-4 overflow-hidden bg-white lg:mx-0 lg:rounded-3xl lg:border lg:border-line">
      <iframe ref={ref} src={url} title="Transak" allow="camera;microphone;payment" className="h-[640px] w-full border-0" />
    </div>
  );
}
