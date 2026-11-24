'use client';

import { useDialog } from '@/lib/use-dialog';
import { IconButton } from './ui/button';
import { BackIcon, CloseIcon } from './ui/icons';
import { ProgressBar } from './ui/progress';

/**
 * Pantalla completa de un flujo (Send, Add money, Withdraw…), dirección B (spec 006):
 * - Celular: blanco, encabezado con atrás / título / cerrar, la acción principal siempre abajo.
 * - Escritorio: misma estructura que producción — el menú lateral queda visible, título grande arriba
 *   a la izquierda y el contenido en una columna centrada de 600 px.
 * - `hero`: el contenido ocupa toda la pantalla (esperas y comprobantes en azul); trae sus propios botones.
 * Bordes rectos: nada con aspecto de "bottom sheet".
 */
export function SheetFrame({
  title,
  subtitle,
  onBack,
  onClose,
  disabled,
  progress,
  footer,
  overlay,
  hero = false,
  surface = false,
  mobileTitle = 'small',
  center,
  aside,
  children,
}: {
  title: string;
  subtitle?: React.ReactNode;
  onBack?: () => void;
  onClose: () => void;
  disabled?: boolean;
  /** Barra de pasos: [actual, total]. */
  progress?: [number, number];
  footer?: React.ReactNode;
  overlay?: React.ReactNode;
  hero?: boolean;
  /** Fondo gris claro en el celular (pantallas con tarjetas blancas encima, como Receive). */
  surface?: boolean;
  /**
   * Celular: `small` = título chico centrado en el encabezado; `large` = título grande debajo
   * (pantallas para elegir, como Send money); `none` = el contenido trae su propio título.
   */
  mobileTitle?: 'small' | 'large' | 'none';
  /** Celular: reemplaza al título chico del centro (ej. el destinatario elegido). */
  center?: React.ReactNode;
  /** Celular: a la derecha del encabezado (ej. "$280.06 available"). Si no se pasa, va el botón de cerrar. */
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  // Columna del flujo: todo el ancho en el celular, 560 px en tablet y 600 px en el escritorio.
  const col = 'px-5 md:px-[max(1.25rem,calc((100%-560px)/2))] lg:px-[max(2.5rem,calc((100%-600px)/2))]';
  const ref = useDialog<HTMLDivElement>(onClose, !disabled);

  if (hero) {
    return (
      // Escritorio: fondo claro (pedido del PM); el contenido de la espera y el comprobante va centrado encima.
      <div ref={ref} tabIndex={-1} className="fixed inset-0 lg:left-64 z-50 flex bg-hero outline-none lg:bg-canvas" role="dialog" aria-modal aria-label={title}>
        <div className="relative flex h-full w-full flex-col overflow-y-auto">{children}</div>
        {overlay}
      </div>
    );
  }

  // Sobre el fondo gris (surface) el botón va blanco; si no, gris claro sobre blanco.
  const btn = `lg:!h-11 lg:!w-11 lg:border lg:border-line-strong lg:bg-white ${surface ? '!bg-white' : ''}`;
  const closeBtn = (
    <IconButton label="Close" onClick={onClose} disabled={disabled} className={btn}>
      <CloseIcon className="w-[18px] h-[18px]" strokeWidth={2} />
    </IconButton>
  );

  return (
    // Fondo blanco también en el escritorio: sobre el gris de la app, los bloques gris claro del diseño no se distinguían.
    <div ref={ref} tabIndex={-1} className={`fixed inset-0 lg:left-64 z-50 flex justify-center outline-none ${surface ? 'bg-surface lg:bg-canvas' : 'bg-white'}`} role="dialog" aria-modal aria-label={title}>
      <div className={`relative flex h-full w-full flex-col lg:overflow-y-auto lg:bg-transparent ${surface ? 'bg-surface' : 'bg-white'}`}>
        <header className="flex min-h-14 items-center justify-between gap-3 px-5 pt-safe pb-2 lg:justify-start lg:gap-4 lg:px-10 lg:pt-7 lg:pb-2">
          {/* Celular: sin "atrás", la X va a la izquierda (pantallas de inicio de un flujo). */}
          {onBack ? (
            <IconButton label="Back" onClick={onBack} disabled={disabled} className={btn}>
              <BackIcon className="w-[18px] h-[18px]" strokeWidth={2} />
            </IconButton>
          ) : (
            <span className="lg:hidden">{closeBtn}</span>
          )}
          <div className="flex min-w-0 flex-1 justify-center lg:hidden">
            {center ??
              (mobileTitle === 'small' ? (
                <div className="min-w-0 text-center">
                  <h1 className="truncate text-base font-semibold text-ink">{title}</h1>
                  {subtitle && <p className="truncate text-xs text-muted">{subtitle}</p>}
                </div>
              ) : null)}
          </div>
          <div className="hidden min-w-0 flex-1 lg:block">
            <h1 className="truncate text-heading font-semibold leading-tight tracking-[-0.03em] text-ink">{title}</h1>
            {subtitle && <p className="truncate text-sm text-muted lg:mt-0.5">{subtitle}</p>}
          </div>
          <span className="flex shrink-0 justify-end lg:hidden">{aside ?? (onBack ? closeBtn : <span className="w-11" />)}</span>
          <span className="hidden lg:inline-flex">{closeBtn}</span>
        </header>

        {progress && <ProgressBar current={progress[0]} total={progress[1]} className={`pt-3 ${col}`} />}

        {mobileTitle === 'large' && (
          <div className={`pt-5 lg:hidden ${col}`}>
            <h1 className="text-page font-semibold leading-[1.05] tracking-[-0.035em] text-ink">{title}</h1>
          </div>
        )}

        <div className={`flex flex-1 flex-col overflow-y-auto pt-6 pb-4 lg:flex-none lg:overflow-visible lg:pt-8 lg:pb-6 ${col}`}>{children}</div>

        {footer && <footer className={`bg-white pt-3 pb-safe lg:bg-transparent lg:pt-2 lg:pb-12 ${col}`}>{footer}</footer>}

        {overlay}
      </div>
    </div>
  );
}

/** "$280.06 available": el saldo que se muestra arriba en los flujos que mueven plata. */
export function AvailableBalance({ balance }: { balance: string | null }) {
  if (balance === null) return null;
  const v = Number(balance).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return <span className="text-meta font-medium text-muted tabular-nums">${v} available</span>;
}

/** Logo de USDC (círculo azul con el signo). */
export function UsdcLogo({ className = 'w-10 h-10' }: { className?: string }) {
  return (
    <span className={`${className} rounded-full bg-hero flex items-center justify-center shrink-0`} aria-hidden>
      <svg viewBox="0 0 24 24" className="w-3/5 h-3/5" fill="none" stroke="white" strokeWidth={2.2} strokeLinecap="round">
        <path d="M15 8.5c-.6-1-1.7-1.5-3-1.5-1.9 0-3 1-3 2.3 0 3 6 1.7 6 4.8 0 1.3-1.2 2.4-3 2.4-1.4 0-2.6-.6-3.1-1.6M12 5v2M12 17v2" />
      </svg>
    </span>
  );
}

/** Iniciales a partir de un email (para el avatar del destinatario). */
export function initialsOf(email: string) {
  return (
    email
      .split('@')[0]
      .split(/[._-]+/)
      .filter(Boolean)
      .map((p) => p[0])
      .join('')
      .slice(0, 2)
      .toUpperCase() || '?'
  );
}
