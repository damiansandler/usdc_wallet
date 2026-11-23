'use client';

import { useDialog } from '@/lib/use-dialog';

/** Ventana chica centrada sobre un fondo oscuro (confirmar pago, editar). Dirección B: bordes suaves, sombra profunda. */
export function Modal({
  label,
  onClose,
  canClose = true,
  children,
}: {
  label: string;
  onClose: () => void;
  canClose?: boolean;
  children: React.ReactNode;
}) {
  const ref = useDialog<HTMLDivElement>(onClose, canClose);
  return (
    // El clic en el fondo no se propaga: si esta ventana está sobre un panel, el panel no se cierra.
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-ink/50 p-4 backdrop-blur-[3px]" onClick={(e) => e.stopPropagation()}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal aria-label={label} className="b-rise w-full max-w-sm space-y-4 rounded-[28px] bg-white p-6 text-ink shadow-dialog outline-none">
        {children}
      </div>
    </div>
  );
}
