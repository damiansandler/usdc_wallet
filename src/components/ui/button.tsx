import { Spinner } from './icons';

type Variant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'onHero' | 'onHeroGhost' | 'danger';

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-hero text-white hover:bg-hero-deep disabled:bg-line-strong disabled:text-muted',
  secondary: 'bg-surface text-ink hover:bg-line disabled:text-muted',
  // Con borde, como las acciones de la tarjeta (referencia ether.fi).
  outline: 'border border-line-strong bg-white text-ink hover:bg-surface disabled:text-muted disabled:hover:bg-white',
  ghost: 'bg-transparent text-ink hover:bg-surface disabled:text-muted',
  onHero: 'bg-white text-hero font-bold hover:bg-white/90 disabled:opacity-60',
  onHeroGhost: 'bg-transparent text-white border border-white/40 hover:bg-white/10 disabled:opacity-60',
  danger: 'bg-surface text-danger hover:bg-danger-tint disabled:text-muted',
};

/** Botón de la dirección B: píldora de 56 px (48 px en `md`, 44 px en `sm`: el mínimo táctil), con estado de espera. */
export function Button({
  variant = 'primary',
  size = 'lg',
  busy = false,
  className = '',
  children,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'lg' | 'md' | 'sm'; busy?: boolean }) {
  const h = size === 'lg' ? 'h-14 text-lead' : size === 'md' ? 'h-12 text-copy' : 'h-11 px-4 text-sm';
  return (
    <button
      type="button"
      {...rest}
      disabled={rest.disabled || busy}
      aria-busy={busy || undefined}
      className={`b-press inline-flex items-center justify-center gap-2 rounded-full px-6 font-semibold transition-colors disabled:cursor-not-allowed ${h} ${VARIANTS[variant]} ${className}`}
    >
      {busy && <Spinner className="w-4 h-4" />}
      {children}
    </button>
  );
}

/** Enlace con forma de botón (para navegar entre pantallas). */
export function ButtonLink({
  variant = 'primary',
  className = '',
  children,
  ...rest
}: React.AnchorHTMLAttributes<HTMLAnchorElement> & { variant?: Variant }) {
  return (
    <a {...rest} className={`b-press inline-flex h-14 items-center justify-center gap-2 rounded-full px-6 text-lead font-semibold ${VARIANTS[variant]} ${className}`}>
      {children}
    </a>
  );
}

/** Botón redondo solo con ícono (volver, cerrar, actualizar). Siempre con aria-label; 44 px como mínimo táctil. */
export function IconButton({
  label,
  tone = 'light',
  size = 44,
  className = '',
  children,
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string; tone?: 'light' | 'onHero' | 'outline'; size?: number }) {
  const tones = {
    light: 'bg-surface text-ink hover:bg-line',
    onHero: 'bg-white/15 text-white hover:bg-white/25',
    outline: 'bg-white text-ink border border-line-strong hover:bg-surface',
  } as const;
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...rest}
      style={{ width: size, height: size }}
      className={`b-press inline-flex shrink-0 items-center justify-center rounded-full transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${tones[tone]} ${className}`}
    >
      {children}
    </button>
  );
}

/** Píldora chica de estado o dato ("1.27% APR", "NEW", "Soon"). */
export function Pill({ tone = 'tint', className = '', children }: { tone?: 'tint' | 'positive' | 'amber' | 'muted' | 'onHero'; className?: string; children: React.ReactNode }) {
  const tones = {
    tint: 'bg-tint text-hero',
    positive: 'bg-positive-tint text-positive',
    amber: 'bg-amber-tint text-amber',
    muted: 'bg-surface text-muted',
    onHero: 'bg-white/15 text-white',
  } as const;
  return <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold ${tones[tone]} ${className}`}>{children}</span>;
}
