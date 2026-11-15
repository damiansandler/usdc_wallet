'use client';

import { useDialog } from '@/lib/use-dialog';
import { iconBtnCls } from './cash-out';

/**
 * Pantalla completa de un flujo (Send, Send cash, Send USDC), con el mismo marco que el retiro a COP:
 * header con atrás/cerrar, columna de 600px en escritorio con el menú lateral visible y la acción
 * principal siempre abajo.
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
  children,
}: {
  title: string;
  subtitle?: string;
  onBack?: () => void;
  onClose: () => void;
  disabled?: boolean;
  /** Barra de pasos: [actual, total]. */
  progress?: [number, number];
  footer?: React.ReactNode;
  overlay?: React.ReactNode;
  children: React.ReactNode;
}) {
  const col = 'px-5 lg:px-[max(2.5rem,calc((100%-600px)/2))]';
  const ref = useDialog<HTMLDivElement>(onClose, !disabled);
  return (
    <div ref={ref} tabIndex={-1} className="fixed inset-0 lg:left-64 z-50 flex justify-center bg-slate-100 lg:bg-slate-50 outline-none" role="dialog" aria-modal aria-label={title}>
      <div className="relative w-full max-w-md lg:max-w-none h-full flex flex-col bg-slate-50 border-x border-slate-200/80 shadow-xl lg:border-0 lg:shadow-none lg:overflow-y-auto">
        <header className="flex items-center justify-between gap-3 px-5 pt-safe pb-3 bg-slate-50/90 backdrop-blur border-b border-slate-200/70 lg:justify-start lg:gap-5 lg:px-10 lg:pt-8 lg:pb-6 lg:border-0 lg:bg-transparent lg:backdrop-blur-none">
          {onBack ? (
            <button type="button" onClick={onBack} disabled={disabled} aria-label="Back" className={`${iconBtnCls} lg:w-12 lg:h-12`}>
              ←
            </button>
          ) : (
            <span className="w-9" />
          )}
          <div className="text-center lg:text-left min-w-0">
            <p className="text-sm font-bold text-slate-900 lg:text-3xl lg:font-semibold lg:tracking-tight">{title}</p>
            {subtitle && <p className="text-[11px] text-slate-500 lg:text-sm lg:mt-1">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} disabled={disabled} aria-label="Close" className={`${iconBtnCls} lg:ml-auto lg:w-11 lg:h-11`}>
            ✕
          </button>
        </header>

        {progress && (
          <div className={`flex gap-1.5 pt-3 ${col}`} aria-hidden>
            {Array.from({ length: progress[1] }, (_, i) => (
              <span key={i} className={`h-1 flex-1 rounded-full ${i < progress[0] ? 'bg-slate-900' : 'bg-slate-200'}`} />
            ))}
          </div>
        )}

        <div className={`flex-1 overflow-y-auto pt-5 pb-4 flex flex-col lg:flex-none lg:overflow-visible lg:pt-6 lg:pb-6 ${col}`}>{children}</div>

        {footer && <footer className={`pt-3 pb-safe border-t border-slate-200/70 bg-slate-50 lg:border-0 lg:bg-transparent lg:pt-2 lg:pb-12 ${col}`}>{footer}</footer>}

        {overlay}
      </div>
    </div>
  );
}

/** Logo de USDC (círculo azul con el signo). */
export function UsdcLogo({ className = 'w-10 h-10' }: { className?: string }) {
  return (
    <span className={`${className} rounded-full bg-usdc flex items-center justify-center shrink-0`} aria-hidden>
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
