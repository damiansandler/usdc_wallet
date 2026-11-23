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

  // El gris "faint" (#8A92A1) da ~3,2:1 sobre blanco: sirve para íconos y adornos, no para texto.
  it('the faint gray is only used on icons, decoration or placeholders', () => {
    const offenders = tsxFiles(path.resolve(import.meta.dirname, '../src')).flatMap((f) =>
      readFileSync(f, 'utf8')
        .split('\n')
        .map((line, i) => ({ line, at: `${path.relative(process.cwd(), f)}:${i + 1}` }))
        .filter(({ line }) => /(text-faint|#8A92A1)/i.test(line) && !/<svg|aria-hidden|placeholder:|stroke=|disabled/.test(line))
        .map(({ at }) => at),
    );
    expect(offenders).toEqual([]);
  });
});
