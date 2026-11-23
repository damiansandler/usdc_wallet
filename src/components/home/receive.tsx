'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import QRCode from 'qrcode';
import type { Address } from 'viem';
import { ApiError, type FaucetStatus } from '@/lib/api';
import { groupAddress } from '@/lib/ui/format';
import { waitForTx } from '@/lib/usdc';
import { SheetFrame } from '../sheet';
import { Button } from '../ui/button';
import { CheckIcon, CopyIcon, DropIcon, ExternalIcon, ShareIcon, ShieldIcon, Spinner } from '../ui/icons';

const EXPLORER = 'https://amoy.polygonscan.com';

/**
 * Receive (y "Manage wallet" del menú): QR de la dirección, Copy / Share, la nota de red Polygon
 * (se mantiene: evita que manden USDC por otra red y lo pierdan) y la fila para pedir USDC de prueba.
 */
export function ReceiveSheet({
  address,
  isAdmin,
  onCopy,
  onClose,
  faucet,
}: {
  address: Address;
  isAdmin: boolean;
  onCopy: () => Promise<boolean>;
  onClose: () => void;
  faucet: React.ReactNode;
}) {
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // Share solo existe en algunos navegadores (sobre todo en el celular). La pantalla se abre con un clic,
  // nunca se dibuja en el servidor, así que se puede leer `navigator` al crearla.
  const [canShare] = useState(() => typeof navigator !== 'undefined' && typeof navigator.share === 'function');

  useEffect(() => {
    let cancelled = false;
    // Corrección de errores alta: la marca tapa el centro del QR y igual se lee.
    QRCode.toDataURL(address, { margin: 0, width: 440, errorCorrectionLevel: 'H', color: { dark: '#0C1220', light: '#FFFFFF' } })
      .then((url) => !cancelled && setQr(url))
      .catch(() => !cancelled && setQr(null));
    return () => {
      cancelled = true;
    };
  }, [address]);

  return (
    // Como el lienzo: fondo gris claro, el QR, la dirección y los botones en una tarjeta blanca.
    <SheetFrame title="Receive" subtitle="USDC on Polygon" onBack={onClose} aside={<span className="w-11" />} onClose={onClose} surface>
      <div className="flex flex-col items-center">
        <section className="flex w-full max-w-md flex-col items-center rounded-[28px] bg-white px-[22px] pb-[22px] pt-[26px] shadow-[0_20px_40px_-28px_rgba(12,18,32,0.35)] lg:border lg:border-line">
          <div className="relative h-[200px] w-[200px]">
            {qr ? (
              // eslint-disable-next-line @next/next/no-img-element -- data URL generada en el navegador
              <img src={qr} alt="QR code of your wallet address" width={200} height={200} className="h-[200px] w-[200px]" />
            ) : (
              <span className="flex h-full w-full items-center justify-center text-muted" aria-busy>
                <Spinner className="w-6 h-6" />
              </span>
            )}
            {qr && (
              <span aria-hidden className="absolute left-1/2 top-1/2 flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-[13px] border-4 border-white bg-hero">
                <span className="h-3.5 w-3.5 rounded-full border-[3px] border-white" />
              </span>
            )}
          </div>

          <p className="mt-[22px] text-[13px] font-medium text-muted">Your USDC address</p>
          <p className="mt-1.5 max-w-[250px] text-center text-base font-semibold leading-[1.45] tracking-[0.02em] tabular-nums text-ink [word-spacing:4px] break-words">
            0x{groupAddress(address)}
          </p>

          <div className={`mt-5 grid w-full gap-2.5 ${canShare ? 'grid-cols-2' : 'grid-cols-1'}`}>
            <Button
            variant="primary"
            size="md"
            onClick={async () => {
              if (await onCopy()) {
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }
            }}
          >
            {copied ? <CheckIcon className="w-[18px] h-[18px]" strokeWidth={2.6} /> : <CopyIcon className="w-[18px] h-[18px]" />}
            {copied ? 'Copied' : 'Copy'}
          </Button>
          {canShare && (
            <Button variant="secondary" size="md" onClick={() => navigator.share({ text: address }).catch(() => undefined)}>
              <ShareIcon className="w-[18px] h-[18px]" />
              Share
            </Button>
          )}
          </div>
        </section>

        <p className="mx-6 mt-4 max-w-sm text-center text-[13px] leading-[1.45] text-muted">Only send USDC on the Polygon network. Other coins or networks can&apos;t be recovered.</p>

        {/* Regla 7 del spec: lo técnico (el explorador de la red) va dentro de "Technical details". */}
        <details className="mt-3 w-full max-w-sm text-center">
          <summary className="inline-flex min-h-11 cursor-pointer list-none items-center px-2 text-sm font-semibold text-muted hover:text-ink">Technical details</summary>
          <a
            href={`${EXPLORER}/address/${address}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center gap-1.5 px-2 text-sm font-semibold text-hero hover:underline"
          >
            View on Polygonscan
            <ExternalIcon className="w-4 h-4" />
          </a>
        </details>
      </div>

      {(faucet || isAdmin) && (
        <div className="mt-6 flex flex-col gap-3">
          {faucet}
          {isAdmin && (
            <Link href="/admin" className="flex min-h-14 items-center justify-between rounded-2xl border border-line-strong bg-white px-4 text-[15px] font-semibold text-ink hover:bg-surface">
              <span className="flex items-center gap-3">
                <ShieldIcon className="w-5 h-5 text-muted" />
                Treasury admin
              </span>
              <ExternalIcon className="w-4 h-4 text-muted" />
            </Link>
          )}
        </div>
      )}
    </SheetFrame>
  );
}

type FaucetPhase =
  | { kind: 'idle' }
  | { kind: 'sending' }
  | { kind: 'confirming'; hash: `0x${string}`; amount: string; since: number }
  | { kind: 'done'; hash: `0x${string}`; amount: string }
  | { kind: 'slow'; hash: `0x${string}` };

const formatUsdc = (value: string) => Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 });

function timeFrom(ts: number) {
  const mins = Math.max(1, Math.round((ts - Date.now()) / 60000));
  if (mins < 60) return `in ${mins} min`;
  return `in ${Math.round(mins / 60)} h`;
}

/** Segundos transcurridos desde `since` (se actualiza cada segundo). */
function useElapsed(since: number | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (since === null) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [since]);
  return since === null ? 0 : Math.max(0, Math.floor((now - since) / 1000));
}

/** Pedir USDC gratis para probar la app (límite diario del servidor). */
export function FaucetRow({
  status,
  error,
  request,
  onSettled,
  showToast,
}: {
  status: FaucetStatus | null;
  error: string | null;
  request: () => Promise<{ txHash: `0x${string}`; amount: string }>;
  onSettled: () => Promise<void>;
  showToast: (m: string) => void;
}) {
  const [phase, setPhase] = useState<FaucetPhase>({ kind: 'idle' });
  const [message, setMessage] = useState<string | null>(null);
  const elapsed = useElapsed(phase.kind === 'confirming' ? phase.since : null);

  const busy = phase.kind === 'sending' || phase.kind === 'confirming';
  const remaining = status ? Number(status.remaining) : 0;
  const canRequest = !!status && !status.paused && remaining >= Number(status.drip) && !busy;

  async function onClick() {
    setMessage(null);
    setPhase({ kind: 'sending' });
    let res: { txHash: `0x${string}`; amount: string };
    try {
      res = await request();
    } catch (e) {
      setPhase({ kind: 'idle' });
      const msg = e instanceof ApiError && e.body.reason === 'cooldown' ? 'Wait a few seconds and try again.' : e instanceof Error ? e.message : 'Request failed';
      setMessage(msg);
      showToast(msg);
      onSettled();
      return;
    }

    // Desde acá la transacción ya tiene hash: nunca se muestra como "failed" por una demora.
    setPhase({ kind: 'confirming', hash: res.txHash, amount: res.amount, since: Date.now() });
    try {
      const receipt = await waitForTx(res.txHash);
      if (receipt.status !== 'success') throw new Error('reverted');
      setPhase({ kind: 'done', hash: res.txHash, amount: res.amount });
      showToast(`Received ${res.amount} USDC`);
    } catch (e) {
      if (e instanceof Error && e.message === 'reverted') {
        setPhase({ kind: 'idle' });
        setMessage('The transaction was reverted on-chain.');
      } else {
        setPhase({ kind: 'slow', hash: res.txHash });
      }
    }
    await onSettled();
  }

  let hint: string;
  if (error) hint = error;
  else if (!status) hint = 'Loading…';
  else if (status.paused) hint = 'Paused by the admin.';
  else if (remaining < Number(status.drip)) hint = `Daily limit reached. Available again ${status.nextAllowedAt ? timeFrom(status.nextAllowedAt) : 'later'}.`;
  else hint = `${formatUsdc(status.drip)} per tap · ${formatUsdc(status.remaining)} of ${formatUsdc(status.maxPerDay)} left today`;

  const progress =
    phase.kind === 'sending'
      ? { text: 'Sending…', tone: 'text-muted' }
      : phase.kind === 'confirming'
        ? { text: `Confirming… ${elapsed}s`, tone: 'text-muted' }
        : phase.kind === 'done'
          ? { text: `Received ${phase.amount} USDC`, tone: 'text-positive' }
          : phase.kind === 'slow'
            ? { text: 'Taking longer than usual. It will arrive.', tone: 'text-amber' }
            : null;

  const txHash = phase.kind === 'confirming' || phase.kind === 'done' || phase.kind === 'slow' ? phase.hash : null;

  return (
    <section className="rounded-[22px] bg-white p-4 lg:border lg:border-line">
      <div className="flex items-center gap-3">
        <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${phase.kind === 'done' ? 'bg-positive-tint text-positive' : 'bg-tint text-hero'}`}>
          {phase.kind === 'done' ? <CheckIcon className="w-5 h-5" strokeWidth={2.4} /> : <DropIcon className="w-5 h-5" />}
        </span>
        <div className="min-w-0 flex-1">
          {/* Texto del lienzo aprobado por el PM ("Get test USDC"); no es un aviso de sandbox. */}
          <p className="text-[15px] font-semibold text-ink">Get test USDC</p>
          <p aria-live="polite" className={`text-[13px] leading-snug ${progress ? progress.tone : error || message ? 'text-danger' : 'text-muted'}`}>
            {progress?.text ?? message ?? hint}
          </p>
        </div>
        <Button size="sm" disabled={!canRequest} busy={busy} onClick={onClick} className="shrink-0 !bg-ink hover:!bg-body disabled:!bg-line-strong">
          {phase.kind === 'sending' ? 'Sending' : phase.kind === 'confirming' ? 'Confirming' : 'Request'}
        </Button>
      </div>
      {txHash && (
        <a
          href={`${EXPLORER}/tx/${txHash}`}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-3 flex min-h-11 items-center justify-between border-t border-line pt-3 text-[13px] font-medium text-muted hover:text-ink"
        >
          <span>{phase.kind === 'done' ? 'Last transfer' : 'View transaction'}</span>
          <span className="inline-flex items-center gap-1 font-mono">
            {txHash.slice(0, 8)}…{txHash.slice(-6)}
            <ExternalIcon className="w-3.5 h-3.5" />
          </span>
        </a>
      )}
    </section>
  );
}
