import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// slate-400 sobre blanco da 2,6:1 (WCAG pide 4,5:1 para texto). El gris mínimo para texto es slate-500.
function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? tsxFiles(path.join(dir, d.name)) : d.name.endsWith('.tsx') ? [path.join(dir, d.name)] : [],
  );
}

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
  it('the faint gray is only used on icons, decoration, disabled states or large text', () => {
    const offenders = tsxFiles(path.resolve(import.meta.dirname, '../src')).flatMap((f) =>
      readFileSync(f, 'utf8')
        .split('\n')
        .map((line, i) => ({ line, at: `${path.relative(process.cwd(), f)}:${i + 1}` }))
        .map(({ line, at }) => ({ line: line.replace(/disabled:text-faint/g, ''), at }))
        .filter(({ line }) => /(text-faint|#8A92A1)/i.test(line) && !/<svg|aria-hidden|stroke=|text-\[(2[4-9]|[3-9]\d)px\]/.test(line))
        .map(({ at }) => at),
    );
    expect(offenders).toEqual([]);
  });
});
