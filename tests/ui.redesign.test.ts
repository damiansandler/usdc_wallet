import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Reglas visuales del rediseño (spec 006, ADR 0014) que se pueden verificar leyendo el código.
const ROOT = path.resolve(import.meta.dirname, '..');
const SRC = path.join(ROOT, 'src');

function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? tsxFiles(path.join(dir, d.name)) : d.name.endsWith('.tsx') ? [path.join(dir, d.name)] : [],
  );
}

/** Pantallas del usuario: todo el front menos el panel de admin (queda fuera del rediseño). */
const userUi = tsxFiles(SRC).filter((f) => !/admin/.test(path.relative(SRC, f)));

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
    const notice = /(?<![.\w/-])(testnet|sandbox|test cards?|test money|test mode|fake money|no real pesos|no real value|polygon amoy)(?![\w-])/i;
    expect(offenders(notice)).toEqual([]);
  });

  it('downloadable receipts carry no sandbox or testnet notices either', () => {
    const receipts = ['server/receipt-pdf.ts', 'server/withdrawals/receipt.ts', 'server/mx-withdrawals/receipt.ts', 'server/purchases/receipt.ts'];
    const words = /(?<![.\w/-])(testnet|sandbox|staging|simulated|test card|no real (money|pesos)|polygon amoy)(?![\w-])/i;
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
    // Solo las esquinas de arriba redondeadas, o la "manija" gris para arrastrar.
    expect(offenders(/rounded-t[lr]?-(lg|xl|2xl|3xl|\[\d+px\])|borderTop(Left|Right)?Radius/)).toEqual([]);
    expect(offenders(/\b(h-1(\.5)?\s+w-(8|9|10|12)|w-(8|9|10|12)\s+h-1(\.5)?)\b[^"'`]*rounded-full/)).toEqual([]);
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
