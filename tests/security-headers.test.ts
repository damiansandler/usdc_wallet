/** Headers every response carries (next.config.ts). */
import { describe, expect, it } from 'vitest';
import nextConfig from '../next.config';

describe('security headers', () => {
  it('apply to every path', async () => {
    const rules = await nextConfig.headers!();
    const all = rules.find((r) => r.source === '/:path*');
    const header = (name: string) => all?.headers.find((h) => h.key.toLowerCase() === name)?.value;

    // Nobody can show the wallet inside their own page and trick the user into tapping on it.
    expect(header('content-security-policy')).toMatch(/frame-ancestors 'self'/);
    expect(header('x-frame-options')).toBe('SAMEORIGIN');
    expect(header('x-content-type-options')).toBe('nosniff');
    expect(header('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(header('strict-transport-security')).toMatch(/max-age=\d{8}/);
  });
});
