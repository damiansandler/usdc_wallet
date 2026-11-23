import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// slate-400 sobre blanco da 2,6:1 (WCAG pide 4,5:1 para texto). El gris mínimo para texto es slate-500.
function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? tsxFiles(path.join(dir, d.name)) : d.name.endsWith('.tsx') ? [path.join(dir, d.name)] : [],
  );
}

/**
 * Texto grande (≥ 24 px: WCAG pide 3:1 en vez de 4,5:1): un tamaño suelto de 24 px o más, o un paso
 * grande de la escala tipográfica de globals.css (heading 28 … amount-lg 60).
 */
const LARGE_TEXT = /text-\[(2[4-9]|[3-9]\d)px\]|\btext-(heading|page|display|amount|amount-lg)\b/;

// La escala tipográfica (spec 006, auditoría): sin tamaños sueltos en las pantallas de usuario, y nada bajo 12 px.
describe('UI type scale', () => {
  it('uses the named steps instead of ad-hoc pixel sizes', () => {
    const offenders = tsxFiles(path.resolve(import.meta.dirname, '../src'))
      .filter((f) => !/admin/.test(f))
      .flatMap((f) =>
        readFileSync(f, 'utf8')
          .split('\n')
          .map((line, i) => ({ line, at: `${path.relative(process.cwd(), f)}:${i + 1}` }))
          .filter(({ line }) => /\btext-\[\d+(\.\d+)?px\]/.test(line))
          .map(({ at }) => at),
      );
    expect(offenders).toEqual([]);
  });
});

describe('UI text contrast', () => {
  it('no text uses the low-contrast slate-400 gray', () => {
    const offenders = tsxFiles(path.resolve(import.meta.dirname, '../src')).flatMap((f) =>
      readFileSync(f, 'utf8')
        .split('\n')
        .map((line, i) => ({ line, at: `${path.relative(process.cwd(), f)}:${i + 1}` }))
        .filter(({ line }) => /(^|[\s"'`:])text-slate-400\b/.test(line))
        .map(({ at }) => at),
    );
    expect(offenders).toEqual([]);
  });

  // El gris "faint" (#8A92A1) da ~3,1:1 sobre blanco: sirve para íconos, adornos y estados deshabilitados.
  // Como texto solo vale en tamaño grande (≥ 24 px, donde WCAG pide 3:1), por ejemplo el "0" del monto.
  // Los componentes de ícono (`<SearchIcon …>`) son decorativos: siempre llevan aria-hidden.
  it('the faint gray is only used on icons, decoration, disabled states or large text', () => {
    const offenders = tsxFiles(path.resolve(import.meta.dirname, '../src')).flatMap((f) =>
      readFileSync(f, 'utf8')
        .split('\n')
        .map((line, i) => ({ line, at: `${path.relative(process.cwd(), f)}:${i + 1}` }))
        .map(({ line, at }) => ({ line: line.replace(/disabled:text-faint/g, ''), at }))
        .filter(({ line }) => /(text-faint|#8A92A1)/i.test(line) && !/<svg|<\w+Icon\b|aria-hidden|stroke=/.test(line) && !LARGE_TEXT.test(line))
        .map(({ at }) => at),
    );
    expect(offenders).toEqual([]);
  });

  // Blanco translúcido sobre el azul #1B4E9B: /70 da 4,8:1 (mínimo para texto chico). Sobre las cajas
  // con bg-white/10 hace falta /80 (4,7:1) y sobre bg-white/15, /85 (4,5:1). Más claro, solo texto grande o adorno.
  // La caja se detecta en la misma línea, o en todo progress.tsx (sus pasos van siempre en una caja /10).
  it('translucent white text on the blue keeps 4.5:1', () => {
    const files = tsxFiles(path.resolve(import.meta.dirname, '../src'));
    const low = (line: string, min: number) =>
      [...line.matchAll(/\btext-white\/(\d+)\b/g)].some((m) => Number(m[1]) < min) && !/aria-hidden/.test(line) && !LARGE_TEXT.test(line);
    const offenders = files.flatMap((f) => {
      const fileMinimum = /ui\/progress\.tsx$/.test(f) ? 80 : 70;
      const minimumFor = (line: string) => (/\bbg-white\/(1[5-9]|2\d)\b/.test(line) ? 85 : /\bbg-white\/1\d\b/.test(line) ? 80 : fileMinimum);
      return readFileSync(f, 'utf8')
        .split('\n')
        .map((line, i) => ({ line, at: `${path.relative(process.cwd(), f)}:${i + 1}` }))
        .filter(({ line }) => low(line, minimumFor(line)))
        .map(({ at }) => at);
    });
    expect(offenders).toEqual([]);
  });
});
