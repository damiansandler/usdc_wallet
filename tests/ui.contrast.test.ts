import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// slate-400 on white gives 2.6:1 (WCAG asks for 4.5:1 for text). The minimum gray for text is slate-500.
function tsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
    d.isDirectory() ? tsxFiles(path.join(dir, d.name)) : d.name.endsWith('.tsx') ? [path.join(dir, d.name)] : [],
  );
}

/**
 * Large text (≥ 24 px: WCAG asks for 3:1 instead of 4.5:1): a loose size of 24 px or more, or a large step
 * of the globals.css type scale (heading 28 … amount-lg 60).
 */
const LARGE_TEXT = /text-\[(2[4-9]|[3-9]\d)px\]|\btext-(heading|page|display|amount|amount-lg)\b/;

// The type scale (spec 006, audit): no loose sizes in user screens, and nothing below 12 px.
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

  // The "faint" gray (#8A92A1) gives ~3.1:1 on white: fine for icons, decoration and disabled states.
  // As text it is only valid at large sizes (≥ 24 px, where WCAG asks for 3:1), e.g. the "0" of the amount.
  // Icon components (`<SearchIcon …>`) are decorative: they always carry aria-hidden.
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

  // Translucent white on the blue #1B4E9B: /70 gives 4.8:1 (minimum for small text). On boxes
  // with bg-white/10 /80 is needed (4.7:1) and on bg-white/15, /85 (4.5:1). Lighter only for large text or decoration.
  // The box is detected on the same line, or across all of progress.tsx (its steps always sit in a /10 box).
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
