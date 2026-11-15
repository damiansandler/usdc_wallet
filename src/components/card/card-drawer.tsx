'use client';

import { useEffect, useState } from 'react';
import { ApiError, useApi } from '@/lib/api';
import { CardArt } from './card-art';
import { useDialog } from '@/lib/use-dialog';
import { Modal } from '../modal';
import { PinPad } from './pin-pad';
import { expiryLabel, formatMoney, holderLabel, type CardState, type SecureDetails } from './types';

const REVEAL_SECONDS = 60;

/**
 * Panel lateral con los detalles de la tarjeta (spec 004). Los datos completos se piden a Immersve
 * desde el navegador con un enlace de un solo uso: nuestro servidor nunca los ve. Se tapan a los 60 s.
 */
export function CardDrawer({ state, onClose, onChange }: { state: CardState; onClose: () => void; onChange: (s: CardState) => void }) {
  const api = useApi();
  const card = state.card!;
  const [details, setDetails] = useState<SecureDetails | null>(null);
  // Hora límite (no un contador): aunque el navegador atrase los timers en segundo plano, se tapan a tiempo.
  const [until, setUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const left = Math.max(0, Math.ceil((until - now) / 1000));
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [address, setAddress] = useState<string | null | undefined>(undefined);
  const [modal, setModal] = useState<'pin' | 'edit' | null>(null);
  const [pin, setPin] = useState('');
  const [nickname, setNickname] = useState(card.nickname ?? '');

  useEffect(() => {
    if (!details) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [details]);
  useEffect(() => {
    // Se tapan solos al llegar a cero.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (details && left === 0) setDetails(null);
  }, [left, details]);

  const act = async (name: string, fn: () => Promise<void>) => {
    setBusy(name);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(null);
    }
  };

  const reveal = () =>
    act('reveal', async () => {
      const { url } = await api<{ url: string }>('/api/card/details-token', { method: 'POST' });
      // El navegador pide los datos directo a Immersve (enlace de un solo uso).
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw new ApiError(res.status, 'Tap Show card details again.', {});
      const d = (await res.json()) as { pan: string; expiry: string; cvv2: string; embossedName?: string };
      setDetails({ pan: String(d.pan), expiry: expiryLabel(String(d.expiry)), cvv: String(d.cvv2), name: d.embossedName ? holderLabel(d.embossedName) : null });
      setNow(Date.now());
      setUntil(Date.now() + REVEAL_SECONDS * 1000);
    });

  const update = (name: string, path: string, init: RequestInit, after?: () => void) =>
    act(name, async () => {
      const r = await api<{ state: CardState }>(path, init);
      onChange(r.state);
      after?.();
    });

  const toggleAddress = () => {
    if (address !== undefined) return setAddress(undefined);
    void act('address', async () => setAddress((await api<{ address: string | null }>('/api/card/billing-address')).address));
  };

  const closeModal = () => {
    setModal(null);
    setError(null);
  };
  const drawerRef = useDialog<HTMLElement>(onClose);

  const btn = 'w-full rounded-2xl px-5 py-3 text-sm font-semibold disabled:opacity-50';
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/40" onClick={onClose}>
      <aside ref={drawerRef} tabIndex={-1} className="h-full w-full max-w-md space-y-5 overflow-y-auto bg-white p-6 shadow-2xl outline-none" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal aria-label="Card details">
        <div className="flex items-center justify-between">
          <p className="font-semibold text-slate-900">Card details</p>
          <div className="flex items-center gap-3">
            <span className="rounded-full border border-slate-200 px-2 py-0.5 text-[10px] font-semibold">VIRTUAL</span>
            <button type="button" onClick={onClose} aria-label="Close" className="text-xl text-slate-500 hover:text-slate-900">
              ✕
            </button>
          </div>
        </div>
        <CardArt card={card} details={details} size="md" />
        <div>
          <p className="text-xs text-slate-500">Available to spend</p>
          <p className="text-3xl font-semibold tracking-tight tabular-nums">${formatMoney(state.availableUsdc)}</p>
          <p className="text-[11px] text-slate-500">{state.mirror === 'pending' ? 'Syncing with your balance…' : 'Same as your USDC balance'}</p>
        </div>
        {details ? (
          <button type="button" onClick={() => setDetails(null)} className={`${btn} border border-slate-200 text-slate-800`}>
            Hide details ({left}s)
          </button>
        ) : (
          <button type="button" onClick={reveal} disabled={busy !== null} className={`${btn} border border-slate-200 text-slate-800 hover:bg-slate-50`}>
            {busy === 'reveal' ? 'Loading…' : '👁 Show card details'}
          </button>
        )}
        <p className="-mt-3 text-[11px] text-slate-500">Details come straight from Immersve to this browser and hide after 60 s.</p>
        {error && <p className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p>}

        {!card.pinSet && (
          <div className="rounded-2xl border border-slate-200 p-4">
            <p className="text-sm font-semibold">🔑 Set a PIN for your card</p>
            <p className="mt-1 text-xs text-slate-500">You&apos;ll need it when a terminal asks for it.</p>
            <button type="button" onClick={() => { setPin(''); setModal('pin'); }} className={`${btn} mt-3 bg-slate-900 text-white`}>
              Set PIN
            </button>
          </div>
        )}
        <button type="button" disabled className={`${btn} border border-slate-200 text-slate-500`}>
          Add to Apple / Google Wallet · not in test mode
        </button>

        <div className="border-t border-slate-100 pt-3">
          <p className="text-sm font-semibold">{holderLabel(card.holderName)}</p>
          <button type="button" onClick={toggleAddress} className="flex w-full justify-between border-b border-slate-100 py-3 text-sm">
            <span>Billing address</span>
            <span aria-hidden>{address !== undefined ? '⌃' : '⌄'}</span>
          </button>
          {address !== undefined && (
            <div className="py-2">
              <p className="text-sm text-slate-600">{address ?? 'Not available'}</p>
              <p className="text-[11px] text-slate-500">From your verified ID. Use it when a store asks for a billing address.</p>
            </div>
          )}
          <a href="#card-transactions" onClick={onClose} className="flex w-full justify-between border-b border-slate-100 py-3 text-sm">
            <span>View card transactions</span>
            <span aria-hidden>›</span>
          </a>
        </div>

        <button
          type="button"
          onClick={() => update('freeze', '/api/card/freeze', { method: 'POST', body: JSON.stringify({ frozen: !card.frozen }) })}
          disabled={busy !== null}
          className={`${btn} ${card.frozen ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-800 hover:bg-slate-200'}`}
        >
          {busy === 'freeze' ? 'Saving…' : card.frozen ? 'Unfreeze card' : 'Freeze card'}
        </button>
        <button type="button" onClick={() => { setNickname(card.nickname ?? ''); setModal('edit'); }} className={`${btn} bg-slate-100 text-slate-800 hover:bg-slate-200`}>
          Edit card
        </button>
        {card.pinSet && (
          <button type="button" onClick={() => { setPin(''); setModal('pin'); }} className={`${btn} bg-slate-100 text-slate-800 hover:bg-slate-200`}>
            Change PIN
          </button>
        )}
      </aside>

      {modal && (
        <Modal label={modal === 'pin' ? `${card.pinSet ? 'Change' : 'Set'} your PIN` : 'Edit card'} onClose={closeModal} canClose={busy === null}>
            {modal === 'pin' ? (
              <>
                <h3 className="text-center text-lg font-semibold">{card.pinSet ? 'Change' : 'Set'} your PIN</h3>
                <PinPad value={pin} onChange={setPin} />
                {error && <p className="text-sm text-rose-700">{error}</p>}
                <button
                  type="button"
                  disabled={pin.length !== 4 || busy !== null}
                  onClick={() => update('pin', '/api/card/pin', { method: 'POST', body: JSON.stringify({ pin }) }, () => { setPin(''); setModal(null); })}
                  className={`${btn} bg-slate-900 text-white`}
                >
                  {busy === 'pin' ? 'Saving…' : 'Continue'}
                </button>
              </>
            ) : (
              <>
                <h3 className="text-lg font-semibold">Edit card</h3>
                <label className="block">
                  <span className="text-xs text-slate-500">Card nickname</span>
                  <input value={nickname} onChange={(e) => setNickname(e.target.value)} maxLength={20} className="mt-1 w-full rounded-2xl border border-slate-200 px-4 py-3 text-sm" />
                </label>
                {error && <p className="text-sm text-rose-700">{error}</p>}
                <button type="button" disabled={busy !== null} onClick={() => update('edit', '/api/card', { method: 'PATCH', body: JSON.stringify({ nickname }) }, () => setModal(null))} className={`${btn} bg-slate-900 text-white`}>
                  Save
                </button>
              </>
            )}
            <button type="button" onClick={closeModal} className="w-full text-sm text-slate-500">
              Cancel
            </button>
        </Modal>
      )}
    </div>
  );
}
