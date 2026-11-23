'use client';

import Link from 'next/link';
import { IconButton, Pill } from '../ui/button';
import { DepositIcon, PlusIcon, ReceiveIcon, RefreshIcon, SendIcon, ShieldIcon } from '../ui/icons';

/** "1250.5" → { whole: "1,250", cents: ".50" }: los centavos se muestran atenuados. */
export function balanceParts(value: string) {
  const [whole, cents] = Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).split('.');
  return { whole, cents: `.${cents}` };
}

/**
 * Saldo de la Home (dirección B): bloque azul con el saldo grande y las cuatro acciones.
 * Celular: ocupa la banda azul de arriba. Escritorio: tarjeta azul con el saldo a la izquierda
 * y las acciones a la derecha (estructura de producción).
 */
export function BalanceCard(props: {
  balance: string | null;
  error: string | null;
  syncing: boolean;
  isAdmin: boolean;
  canTransact: boolean;
  onSync: () => void;
  onDeposit: () => void;
  onSend: () => void;
  onWithdraw: () => void;
  onReceive: () => void;
}) {
  const parts = props.balance === null ? null : balanceParts(props.balance);
  const blocked = 'The treasury account cannot add money or send';
  return (
    <section
      aria-label="Balance"
      className="relative overflow-hidden bg-hero text-white lg:rounded-[28px] lg:shadow-lift"
    >
      <Rings />
      <div className="relative flex flex-col gap-7 px-5 pb-7 pt-4 lg:flex-row lg:items-end lg:justify-between lg:gap-10 lg:px-10 lg:py-10">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium text-white/85">Balance</span>
            <IconButton label="Refresh balance" tone="onHero" onClick={props.onSync} disabled={props.syncing} className="-my-2 !bg-transparent hover:!bg-white/10">
              <RefreshIcon className={`w-4 h-4 ${props.syncing ? 'animate-spin' : ''}`} strokeWidth={2.2} />
            </IconButton>
            {props.isAdmin && (
              <Link href="/admin" className="ml-1">
                <Pill tone="onHero">
                  <ShieldIcon className="w-3.5 h-3.5" />
                  Admin
                </Pill>
              </Link>
            )}
          </div>
          <p className="mt-1 flex items-baseline text-[52px] font-semibold leading-none tracking-[-0.05em] tabular-nums lg:text-[64px]" aria-live="polite">
            {parts ? (
              <>
                <span className="mr-0.5 text-[0.62em] font-medium text-white/75">$</span>
                {parts.whole}
                <span className="text-white/70">{parts.cents}</span>
              </>
            ) : (
              <span className="text-white/70" aria-label="Loading balance">—</span>
            )}
          </p>
          <p className="mt-2 text-sm text-white/85">{props.error ?? 'USDC · digital dollars'}</p>
        </div>

        <div className="grid grid-cols-4 gap-2 lg:flex lg:gap-6">
          <Action label="Add" onClick={props.onDeposit} disabled={!props.canTransact} title={props.canTransact ? 'Add money with a card' : blocked} primary>
            <PlusIcon className="w-6 h-6" strokeWidth={2.2} />
          </Action>
          <Action label="Send" onClick={props.onSend} disabled={!props.canTransact} title={props.canTransact ? 'Send cash or USDC' : blocked}>
            <SendIcon className="w-6 h-6" strokeWidth={2.1} />
          </Action>
          {/* Retirar es solo para usuarios: la tesorería (admin) no lo ve. */}
          {!props.isAdmin && (
            <Action label="Withdraw" onClick={props.onWithdraw} disabled={!props.canTransact} title="Withdraw to your own card">
              <DepositIcon className="w-6 h-6" strokeWidth={2.1} />
            </Action>
          )}
          <Action label="Receive" onClick={props.onReceive} title="Show your wallet address">
            <ReceiveIcon className="w-6 h-6" strokeWidth={2.1} />
          </Action>
        </div>
      </div>
    </section>
  );
}

function Action({ label, onClick, disabled, title, primary, children }: { label: string; onClick: () => void; disabled?: boolean; title?: string; primary?: boolean; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} title={title} className="group flex flex-col items-center gap-2 disabled:cursor-not-allowed">
      <span
        className={`b-press flex h-14 w-14 items-center justify-center rounded-full transition-colors group-disabled:opacity-45 ${
          primary ? 'bg-white text-hero shadow-[0_12px_24px_-12px_rgba(5,14,35,0.55)] group-hover:bg-white/90' : 'bg-white/15 text-white group-hover:bg-white/25'
        }`}
      >
        {children}
      </span>
      <span className="text-[13px] font-semibold text-white group-disabled:opacity-60">{label}</span>
    </button>
  );
}

/** Anillos finos de fondo: el único adorno del bloque azul. */
function Rings() {
  return (
    <svg aria-hidden className="pointer-events-none absolute -right-40 -top-56 lg:-right-24 lg:-top-64" width="620" height="620" viewBox="0 0 620 620" fill="none">
      <g stroke="#FFFFFF" strokeOpacity="0.07">
        {[90, 150, 210, 270].map((r) => (
          <circle key={r} cx="310" cy="310" r={r} />
        ))}
      </g>
    </svg>
  );
}
