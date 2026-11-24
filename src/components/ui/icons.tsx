/**
 * Íconos de la dirección B: trazo fino, redondeado, 24×24. Todos son decorativos (aria-hidden):
 * el texto del botón o un aria-label dice qué hacen.
 */
type IconProps = { className?: string; strokeWidth?: number };

function Svg({ className = 'w-5 h-5', strokeWidth = 1.9, children }: IconProps & { children: React.ReactNode }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {children}
    </svg>
  );
}

export const PlusIcon = (p: IconProps) => <Svg {...p}><path d="M12 5v14M5 12h14" /></Svg>;
export const SendIcon = (p: IconProps) => <Svg {...p}><path d="M7 17L17 7M8 7h9v9" /></Svg>;
export const ReceiveIcon = (p: IconProps) => <Svg {...p}><path d="M17 7L7 17M16 17H7V8" /></Svg>;
export const DepositIcon = (p: IconProps) => <Svg {...p}><path d="M12 5v14M6 13l6 6 6-6" /></Svg>;
export const BankIcon = (p: IconProps) => <Svg {...p}><path d="M3 10l9-6 9 6M5 10v8M19 10v8M9.5 10v8M14.5 10v8M3 20h18" /></Svg>;
export const HomeIcon = (p: IconProps) => <Svg {...p}><path d="M4 10.5L12 4l8 6.5V20H14.5v-5.5h-5V20H4z" /></Svg>;
export const CardIcon = (p: IconProps) => <Svg {...p}><rect x="3" y="5.5" width="18" height="13" rx="2.5" /><path d="M3 10h18" /></Svg>;
export const ListIcon = (p: IconProps) => <Svg {...p}><path d="M4 7h16M4 12h16M4 17h10" /></Svg>;
export const CheckIcon = (p: IconProps) => <Svg {...p}><path d="M5 12.5l4.5 4.5L19 7.5" /></Svg>;
export const CheckCircleIcon = (p: IconProps) => <Svg {...p}><circle cx="12" cy="12" r="9" /><path d="M8.5 12.2l2.4 2.4 4.6-4.8" /></Svg>;
export const CloseIcon =(p: IconProps) => <Svg {...p}><path d="M6 6l12 12M18 6L6 18" /></Svg>;
export const BackIcon = (p: IconProps) => <Svg {...p}><path d="M15 6l-6 6 6 6" /></Svg>;
export const ChevronRightIcon = (p: IconProps) => <Svg {...p}><path d="M9 6l6 6-6 6" /></Svg>;
export const ChevronDownIcon = (p: IconProps) => <Svg {...p}><path d="M6 9l6 6 6-6" /></Svg>;
export const ArrowRightIcon = (p: IconProps) => <Svg {...p}><path d="M5 12h14M13 6l6 6-6 6" /></Svg>;
export const RefreshIcon = (p: IconProps) => <Svg {...p}><path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v5h-5" /></Svg>;
export const CopyIcon = (p: IconProps) => <Svg {...p}><path d="M9 9h10v10H9zM5 15V5h10" /></Svg>;
export const ShareIcon = (p: IconProps) => <Svg {...p}><path d="M12 15V4M8 8l4-4 4 4M5 13v6h14v-6" /></Svg>;
export const DownloadIcon = (p: IconProps) => <Svg {...p}><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></Svg>;
export const LockIcon = (p: IconProps) => <Svg {...p}><rect x="5" y="10.5" width="14" height="9.5" rx="2.5" /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" /></Svg>;
export const EyeIcon = (p: IconProps) => <Svg {...p}><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3" /></Svg>;
export const SnowflakeIcon = (p: IconProps) => <Svg {...p}><path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9" /></Svg>;
export const CoinsIcon = (p: IconProps) => (
  <Svg {...p}><ellipse cx="12" cy="6.5" rx="7" ry="2.8" /><path d="M5 6.5v5c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8v-5M5 11.5v5c0 1.5 3.1 2.8 7 2.8s7-1.3 7-2.8v-5" /></Svg>
);
export const SearchIcon = (p: IconProps) => <Svg {...p}><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4-4" /></Svg>;
export const PersonIcon = (p: IconProps) => <Svg {...p}><circle cx="12" cy="8.5" r="3.5" /><path d="M5 20c.8-3.6 3.6-5.5 7-5.5s6.2 1.9 7 5.5" /></Svg>;
export const MailIcon = (p: IconProps) => <Svg {...p}><rect x="3.5" y="5.5" width="17" height="13" rx="2.5" /><path d="M4 7l8 6 8-6" /></Svg>;
export const InfoIcon = (p: IconProps) => <Svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></Svg>;
export const AlertIcon = (p: IconProps) => <Svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5.5M12 16.5h.01" /></Svg>;
export const ClockIcon = (p: IconProps) => <Svg {...p}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></Svg>;
export const DropIcon = (p: IconProps) => <Svg {...p}><path d="M12 3.5c3 3.6 5 6.4 5 9a5 5 0 0 1-10 0c0-2.6 2-5.4 5-9z" /></Svg>;
export const LogoutIcon = (p: IconProps) => <Svg {...p}><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 8l-4 4 4 4M6 12h10" /></Svg>;
export const WalletIcon = (p: IconProps) => <Svg {...p}><rect x="3" y="6" width="18" height="13" rx="3" /><path d="M16 12.5h2M3 9.5h18" /></Svg>;
export const ShieldIcon = (p: IconProps) => <Svg {...p}><path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3Z" /></Svg>;
export const BagIcon = (p: IconProps) => <Svg {...p}><path d="M4 8h16l-1.5 11h-13z" /><path d="M9 8V6a3 3 0 0 1 6 0v2" /></Svg>;
export const IdCardIcon = (p: IconProps) => (
  <Svg {...p}><rect x="3" y="5" width="18" height="14" rx="2.5" /><circle cx="9" cy="11" r="2.2" /><path d="M5.8 16c.6-1.6 1.8-2.4 3.2-2.4s2.6.8 3.2 2.4M14.5 10h4M14.5 13.5h3" /></Svg>
);
export const FaceScanIcon = (p: IconProps) => (
  <Svg {...p}><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" /><circle cx="12" cy="11" r="3" /><path d="M8.5 17c.8-1.5 2-2.2 3.5-2.2s2.7.7 3.5 2.2" /></Svg>
);
export const PhoneIcon = (p: IconProps) => <Svg {...p}><rect x="7" y="2.5" width="10" height="19" rx="2.5" /><path d="M11 18.5h2" /></Svg>;
export const GlobeIcon = (p: IconProps) => (
  <Svg {...p}><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.4 2.4 3.5 5.2 3.5 8.5s-1.1 6.1-3.5 8.5M12 3.5C9.6 5.9 8.5 8.7 8.5 12s1.1 6.1 3.5 8.5" /></Svg>
);
export const BulbIcon = (p: IconProps) => <Svg {...p}><path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9V15h7v-1.1A6 6 0 0 0 12 3z" /></Svg>;
export const ExternalIcon = (p: IconProps) => <Svg {...p}><path d="M7 17L17 7M8 7h9v9" /></Svg>;

/** Ruedita de espera (hereda el color del texto). */
export function Spinner({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg className={`${className} animate-spin`} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.2" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

/** Marca provisoria de la app (el nombre definitivo está pendiente). */
export function Mark({ size = 32, tone = 'onHero' }: { size?: number; tone?: 'onHero' | 'onLight' }) {
  const ring = Math.round(size * 0.38);
  return (
    <span
      aria-hidden
      className={`inline-flex items-center justify-center shrink-0 ${tone === 'onHero' ? 'bg-white' : 'bg-hero'}`}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.31) }}
    >
      <span
        className={tone === 'onHero' ? 'border-hero' : 'border-white'}
        style={{ width: ring, height: ring, borderRadius: 999, borderWidth: Math.max(2, Math.round(size * 0.08)), borderStyle: 'solid' }}
      />
    </span>
  );
}

/** Banderas simples en círculo (no emoji). */
export function Flag({ country, size = 36, muted = false }: { country: 'CO' | 'MX'; size?: number; muted?: boolean }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      aria-hidden
      className={`shrink-0 rounded-full ring-1 ring-line ${muted ? 'grayscale opacity-60' : ''}`}
    >
      <clipPath id={`flag-${country}`}>
        <circle cx="18" cy="18" r="18" />
      </clipPath>
      {country === 'CO' ? (
        <g clipPath={`url(#flag-${country})`}>
          <rect width="36" height="18" fill="#FCD116" />
          <rect y="18" width="36" height="9" fill="#003893" />
          <rect y="27" width="36" height="9" fill="#CE1126" />
        </g>
      ) : (
        <g clipPath={`url(#flag-${country})`}>
          <rect width="12" height="36" fill="#006847" />
          <rect x="12" width="12" height="36" fill="#FFFFFF" />
          <rect x="24" width="12" height="36" fill="#CE1126" />
          <circle cx="18" cy="18" r="3" fill="#8C6A2E" />
        </g>
      )}
    </svg>
  );
}
