import { CheckIcon } from './icons';

/** Barra de pasos de un flujo: segmentos llenos hasta el paso actual. */
export function ProgressBar({ current, total, className = '' }: { current: number; total: number; className?: string }) {
  return (
    <div aria-hidden className={`flex gap-1.5 ${className}`}>
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className={`h-1 flex-1 rounded-full transition-colors ${i < current ? 'bg-hero' : 'bg-line-strong'}`} />
      ))}
    </div>
  );
}

export type StepState = 'done' | 'active' | 'todo' | 'failed';
export type Step = { label: string; state: StepState; detail?: string };

/**
 * Lista de pasos de una operación en curso. `onHero`: sobre el azul (pantallas de espera);
 * `light`: sobre blanco (comprobantes).
 */
/**
 * `onHero`: sobre azul. `light`: sobre blanco. `adaptive`: sobre azul en el celular y claro en el escritorio
 * (las pantallas de espera, que en el escritorio van sobre fondo claro).
 */
type Tone = 'onHero' | 'light' | 'adaptive';

// Clases por tono. Las de `adaptive` van escritas enteras: Tailwind solo genera las clases que lee tal cual.
function pick(tone: Tone, onHero: string, light: string, adaptive: string) {
  return tone === 'onHero' ? onHero : tone === 'light' ? light : adaptive;
}

export function StatusSteps({ steps, tone = 'onHero' }: { steps: Step[]; tone?: Tone }) {
  return (
    <ol className={`flex flex-col gap-3.5 rounded-[22px] px-5 py-[18px] ${pick(tone, 'bg-white/10', 'bg-white border border-line', 'bg-white/10 lg:border lg:border-line lg:bg-white')}`}>
      {steps.map((s) => {
        const muted = s.state === 'todo';
        return (
          <li key={s.label} className={`flex items-center gap-3 text-copy font-medium ${muted ? pick(tone, 'text-white/85', 'text-muted', 'text-white/85 lg:text-muted') : pick(tone, 'text-white', 'text-ink', 'text-white lg:text-ink')}`}>
            <StepDot state={s.state} tone={tone} />
            <span className="flex-1">{s.label}</span>
            {s.detail && <span className={`text-meta tabular-nums ${pick(tone, 'text-white/85', 'text-muted', 'text-white/85 lg:text-muted')}`}>{s.detail}</span>}
          </li>
        );
      })}
    </ol>
  );
}

function StepDot({ state, tone }: { state: StepState; tone: Tone }) {
  if (state === 'done')
    return (
      <span aria-hidden className={`flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full ${pick(tone, 'bg-white text-hero', 'bg-hero text-white', 'bg-white text-hero lg:bg-hero lg:text-white')}`}>
        <CheckIcon className="w-3 h-3" strokeWidth={3.2} />
      </span>
    );
  if (state === 'failed')
    return <span aria-hidden className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full bg-danger text-white text-xs font-bold">!</span>;
  if (state === 'active')
    return (
      <span aria-hidden className={`b-pulse flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full border-2 ${pick(tone, 'border-white', 'border-hero', 'border-white lg:border-hero')}`}>
        <span className={`h-2 w-2 rounded-full ${pick(tone, 'bg-white', 'bg-hero', 'bg-white lg:bg-hero')}`} />
      </span>
    );
  return <span aria-hidden className={`h-[22px] w-[22px] shrink-0 rounded-full border-2 ${pick(tone, 'border-white/35', 'border-line-strong', 'border-white/35 lg:border-line-strong')}`} />;
}
