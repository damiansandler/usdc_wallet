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
  children: React.ReactNode;
}) {
  const col = 'px-5 lg:px-[max(2.5rem,calc((100%-600px)/2))]';
  const ref = useDialog<HTMLDivElement>(onClose, !disabled);

  if (hero) {
    return (
      <div ref={ref} tabIndex={-1} className="fixed inset-0 lg:left-64 z-50 flex bg-hero outline-none" role="dialog" aria-modal aria-label={title}>
        <div className="relative flex h-full w-full flex-col overflow-y-auto">{children}</div>
        {overlay}
      </div>
    );
  }

  return (
    <div ref={ref} tabIndex={-1} className="fixed inset-0 lg:left-64 z-50 flex justify-center bg-white lg:bg-canvas outline-none" role="dialog" aria-modal aria-label={title}>
      <div className="relative flex h-full w-full flex-col bg-white lg:overflow-y-auto lg:bg-transparent">
        <header className="flex items-center justify-between gap-3 px-5 pt-safe pb-2 lg:justify-start lg:gap-4 lg:px-10 lg:pt-7 lg:pb-2">
          {onBack ? (
            <IconButton label="Back" onClick={onBack} disabled={disabled} className="lg:!h-11 lg:!w-11 lg:border lg:border-line-strong lg:bg-white">
              <BackIcon className="w-[18px] h-[18px]" strokeWidth={2} />
            </IconButton>
          ) : (
            <span className="w-10 lg:hidden" />
          )}
          <div className="min-w-0 flex-1 text-center lg:text-left">
            <h1 className="truncate text-base font-semibold text-ink lg:text-[30px] lg:leading-tight lg:tracking-[-0.03em]">{title}</h1>
            {subtitle && <p className="truncate text-xs text-muted lg:mt-0.5 lg:text-sm">{subtitle}</p>}
          </div>
          <IconButton label="Close" onClick={onClose} disabled={disabled} className="lg:!h-11 lg:!w-11 lg:border lg:border-line-strong lg:bg-white">
            <CloseIcon className="w-[18px] h-[18px]" strokeWidth={2} />
          </IconButton>
        </header>

        {progress && <ProgressBar current={progress[0]} total={progress[1]} className={`pt-3 ${col}`} />}

        <div className={`flex flex-1 flex-col overflow-y-auto pt-6 pb-4 lg:flex-none lg:overflow-visible lg:pt-8 lg:pb-6 ${col}`}>{children}</div>

        {footer && <footer className={`bg-white pt-3 pb-safe lg:bg-transparent lg:pt-2 lg:pb-12 ${col}`}>{footer}</footer>}

        {overlay}
      </div>
    </div>
  );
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
