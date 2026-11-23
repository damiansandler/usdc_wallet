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
  return source.replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

function offenders(pattern: RegExp) {
  return userUi.flatMap((f) =>
    withoutComments(readFileSync(f, 'utf8'))
      .split('\n')
      .map((line, i) => ({ line, at: `${path.relative(ROOT, f)}:${i + 1}` }))
      .filter(({ line }) => pattern.test(line))
      .map(({ at }) => at),
  );
}

describe('UI redesign rules', () => {
  it('shows no sandbox or testnet notices to the user', () => {
    const notice = /Testnet|Sandbox|sandbox only|\(sandbox\)|· sandbox|Test mode|test mode only|fake money|no real pesos|no real value|Polygon Amoy|testnet only|testnet app/;
    expect(offenders(notice)).toEqual([]);
  });

  it('has no custom on-screen keypad', () => {
    expect(existsSync(path.join(SRC, 'components/card/pin-pad.tsx'))).toBe(false);
    expect(offenders(/\bPinPad\b/)).toEqual([]);
  });

  it('has no bottom-sheet look on content areas', () => {
    expect(offenders(/rounded-t-3xl|rounded-t-\[2[0-9]px\]/)).toEqual([]);
  });

  it('loads Hanken Grotesk instead of Geist and JetBrains Mono', () => {
    const layout = readFileSync(path.join(SRC, 'app/layout.tsx'), 'utf8');
    expect(layout).toMatch(/Hanken_Grotesk/);
    expect(layout).not.toMatch(/\bGeist\b|JetBrains_Mono/);
  });

  it('defines the direction B design tokens', () => {
    const css = readFileSync(path.join(SRC, 'app/globals.css'), 'utf8');
    for (const token of ['--color-hero: #1b4e9b', '--color-ink: #0c1220', '--color-muted: #5e6676', '--color-surface: #f3f6fb', '--color-positive: #12784a', '--color-danger: #b42318']) {
      expect(css.toLowerCase()).toContain(token);
    }
  });
});
