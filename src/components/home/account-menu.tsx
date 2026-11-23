'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronDownIcon, LogoutIcon, ShieldIcon, WalletIcon } from '../ui/icons';

export function initials(email: string) {
  const name = email.split('@')[0] ?? '';
  const parts = name.split(/[._-]+/).filter(Boolean);
  const letters = parts.length >= 2 ? parts[0][0] + parts[1][0] : name.slice(0, 2);
  return (letters || '··').toUpperCase();
}

/** Cuenta arriba a la derecha: email, Personal / Admin, Manage wallet y Log out. */
export function AccountMenu({
  email,
  isAdmin,
  tone = 'light',
  onManageWallet,
  onLogout,
}: {
  email: string;
  isAdmin: boolean;
  tone?: 'light' | 'onHero';
  onManageWallet: () => void;
  onLogout: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('click', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const onHero = tone === 'onHero';
  const role = isAdmin ? 'Admin · Treasury' : 'Personal';
  const item = 'flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-[15px] font-medium transition-colors';

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Account: ${email}`}
        onClick={() => setOpen((v) => !v)}
        className={`b-press flex h-11 items-center gap-2.5 rounded-full pl-1 pr-3 transition-colors ${
          onHero ? 'bg-white/15 text-white hover:bg-white/25' : 'border border-line-strong bg-white text-ink hover:bg-surface'
        }`}
      >
        <span className={`flex h-9 w-9 items-center justify-center rounded-full text-xs font-bold tracking-wide ${onHero ? 'bg-white text-hero' : 'bg-hero text-white'}`}>{initials(email)}</span>
        <span className="hidden flex-col items-start leading-tight sm:flex">
          <span className={`text-[11px] font-medium ${onHero ? 'text-white/85' : 'text-muted'}`}>{role}</span>
          <span className="max-w-[180px] truncate text-[13px] font-semibold">{email}</span>
        </span>
        <ChevronDownIcon className={`w-4 h-4 transition-transform duration-200 ${open ? 'rotate-180' : ''}`} strokeWidth={2.2} />
      </button>

      {open && (
        <div role="menu" className="b-rise absolute right-0 z-50 mt-2 w-72 rounded-3xl border border-line bg-white p-2 text-ink shadow-dialog">
          <div className="flex items-center gap-3 px-3 pb-3 pt-2.5">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-hero text-xs font-bold text-white">{initials(email)}</span>
            <span className="flex min-w-0 flex-col">
              <span className="truncate text-[15px] font-semibold">{email}</span>
              <span className="mt-0.5 w-fit rounded-full bg-tint px-2 py-0.5 text-[11px] font-bold text-hero">{isAdmin ? 'Admin' : 'Personal'}</span>
            </span>
          </div>
          <div className="mx-2 h-px bg-line" />
          <div className="py-1">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onManageWallet();
              }}
              className={`${item} hover:bg-surface`}
            >
              <WalletIcon className="w-5 h-5 text-muted" />
              Manage wallet
            </button>
            {isAdmin && (
              <Link href="/admin" role="menuitem" className={`${item} hover:bg-surface`}>
                <ShieldIcon className="w-5 h-5 text-muted" />
                Admin · Treasury
              </Link>
            )}
          </div>
          <div className="mx-2 h-px bg-line" />
          <div className="pt-1">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onLogout();
              }}
              className={`${item} text-danger hover:bg-danger-tint`}
            >
              <LogoutIcon className="w-5 h-5" />
              Log out
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
