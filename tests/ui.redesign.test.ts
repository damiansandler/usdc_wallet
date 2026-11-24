import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Reglas visuales del rediseño (spec 006, ADR 0014) que se pueden verificar leyendo el código.
const ROOT = path.resolve(import.meta.dirname, '..');
const SRC = path.join(ROOT, 'src');

function filesIn(dir: string, ext: RegExp): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? filesIn(path.join(dir, d.name), ext) : ext.test(d.name) ? [path.join(dir, d.name)] : [],
  );
}
const tsxFiles = (dir: string) => filesIn(dir, /\.tsx$/);

/**
 * Pantallas del usuario: todo el front menos el panel de admin (queda fuera del rediseño),
 * más los .ts del cliente que arman textos visibles (src/components, src/lib).
 */
const userUi = [...tsxFiles(SRC), ...filesIn(path.join(SRC, 'components'), /\.ts$/), ...filesIn(path.join(SRC, 'lib'), /\.ts$/)].filter(
  (f) => !/admin/.test(path.relative(SRC, f)),
);

/** Quita comentarios: las reglas hablan de lo que ve el usuario, no de las notas del código. */
function withoutComments(source: string) {
  // Se conservan los saltos de línea de los comentarios para que los números de línea sigan siendo los reales.
  const blank = (m: string) => m.replace(/[^\n]/g, '');
  return source.replace(/\{\/\*[\s\S]*?\*\/\}/g, blank).replace(/\/\*[\s\S]*?\*\//g, blank).replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

/** Campos de tipo como `sandbox: boolean;`: código, no texto en pantalla. */
const typeFields = /\b(sandbox|testnet)\??:\s*(boolean|string|number)\b/g;

function offenders(pattern: RegExp) {
  return userUi.flatMap((f) =>
    withoutComments(readFileSync(f, 'utf8'))
      .replace(typeFields, '')
      .split('\n')
      .map((line, i) => ({ line, at: `${path.relative(ROOT, f)}:${i + 1}` }))
      .filter(({ line }) => pattern.test(line))
      .map(({ at }) => at),
  );
}

describe('UI redesign rules', () => {
  it('shows no sandbox or testnet notices to the user', () => {
    // Solo palabras sueltas de texto: no cuentan nombres de código (`sent_sandbox`, `testnetAssumed`,
    // `w.sandbox`) ni la URL del explorador (amoy.polygonscan.com). Los campos de tipo se quitan antes.
    const notice = /(?<![.\w/-])(testnet|sandbox|test card\w*|test money|test mode|fake money|no real (money|pesos|value)|polygon amoy)(?!\w)/i;
    expect(offenders(notice)).toEqual([]);
  });

  it('text the server builds for the user (receipts, activity) carries no sandbox notices either', () => {
    const receipts = [
      'server/receipt-pdf.ts', 'server/withdrawals/receipt.ts', 'server/mx-withdrawals/receipt.ts', 'server/purchases/receipt.ts',
      'server/activity.ts', 'server/transfers/activity.ts', 'server/cards/activity.ts', 'server/transfers/receipt.ts',
    ];
    const words = /(?<![.\w/-])(testnet|sandbox|staging|simulated|test card\w*|test money|test mode|test faucet|fake money|no real (money|pesos|value)|polygon amoy)(?!\w)/i;
    const found = receipts.flatMap((rel) =>
      withoutComments(readFileSync(path.join(SRC, rel), 'utf8'))
        .split('\n')
        .map((line, i) => ({ line, at: `src/${rel}:${i + 1}` }))
        // Solo el texto entre comillas: los nombres de código (ASSUMED_PAID_TESTNET, w.sandbox) no se imprimen.
        .filter(({ line }) => (line.match(/(['"`])(?:(?!\1).)*\1/g) ?? []).some((str) => words.test(str)))
        .map(({ at }) => at),
    );
    expect(found).toEqual([]);
  });

  it('has no custom on-screen keypad', () => {
    expect(existsSync(path.join(SRC, 'components/card/pin-pad.tsx'))).toBe(false);
    expect(offenders(/\bPinPad\b/)).toEqual([]);
  });

  it('has no bottom-sheet look on content areas', () => {
    // Solo las esquinas de arriba redondeadas (físicas o lógicas, en clase o en style).
    expect(offenders(/\brounded-(t|tl|tr|ss|se|s)-(?!none\b)|borderTop(Left|Right)?Radius|borderStart(Start|End)Radius|borderRadius:\s*['"`][^'"`]*\s0(px)?\s+0(px)?['"`]/)).toEqual([]);
    // La "manija" para arrastrar: una barrita (alto ≤ 6 px, ancho 32–64 px) redondeada, en cualquier orden.
    const handle = (cls: string) => {
      const t = cls.split(/\s+/);
      const short = t.some((c) => /^h-(1|1\.5|\[[3-6]px\])$/.test(c));
      const wide = t.some((c) => /^w-(8|9|10|11|12|14|16|\[(3[2-9]|[4-5]\d|6[0-4])px\])$/.test(c));
      return short && wide && t.includes('rounded-full');
    };
    const handles = userUi.flatMap((f) =>
      [...readFileSync(f, 'utf8').matchAll(/className=["'`{]+([^"'`}]+)/g)].filter((m) => handle(m[1])).map(() => path.relative(ROOT, f)),
    );
    expect(handles).toEqual([]);
  });

  it('loads Hanken Grotesk instead of Geist and JetBrains Mono', () => {
    const layout = readFileSync(path.join(SRC, 'app/layout.tsx'), 'utf8');
    expect(layout).toMatch(/Hanken_Grotesk/);
    expect(layout).not.toMatch(/Geist|JetBrains_Mono/);
  });

  it('defines the direction B design tokens', () => {
    const css = readFileSync(path.join(SRC, 'app/globals.css'), 'utf8');
    const tokens = {
      hero: '#1b4e9b', 'hero-deep': '#0e2a57', ink: '#0c1220', body: '#3b4352', muted: '#5e6676', faint: '#8a92a1',
      surface: '#f3f6fb', canvas: '#f7f9fc', tint: '#eaf0fa', line: '#edf0f5', 'line-strong': '#dce3ee',
      positive: '#12784a', 'positive-tint': '#eaf6ef', danger: '#b42318', 'danger-tint': '#fdecea', amber: '#8a5a00', 'amber-tint': '#fff5e0',
    };
    for (const [name, hex] of Object.entries(tokens)) expect(css.toLowerCase()).toContain(`--color-${name}: ${hex}`);
  });

  it('turns animations off, delays included, when the user asks for reduced motion', () => {
    const css = readFileSync(path.join(SRC, 'app/globals.css'), 'utf8');
    const rule = css.match(/@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*?\}\s*\}/)?.[0] ?? '';
    expect(rule).toMatch(/animation-duration:\s*0\.01ms !important/);
    expect(rule).toMatch(/animation-delay:\s*0s !important/);
    expect(rule).toMatch(/transition-duration:\s*0\.01ms !important/);
  });
});
