import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Spec 007: la pantalla de ingreso usa la lógica de src/lib/demo.ts (probada en ui.demo.test.ts).
const root = path.resolve(import.meta.dirname, '..');
const src = (p: string) => readFileSync(path.join(root, p), 'utf8');

describe('demo: wiring (criteria 1-6)', () => {
  it('the sign-in gate runs the demo login and shows the notice on failure', () => {
    const app = src('src/components/wallet-app.tsx');
    expect(app).toMatch(/useDemoLogin\(ready, authenticated\)/);
    // Las variables NEXT_PUBLIC_ solo se incrustan si se escriben literalmente.
    expect(app).toMatch(/process\.env\.NEXT_PUBLIC_DEMO_EMAIL/);
    expect(app).toMatch(/process\.env\.NEXT_PUBLIC_DEMO_CODE/);
    expect(app).toMatch(/process\.env\.NEXT_PUBLIC_DEMO_IS_ADMIN/);
    expect(app).toMatch(/stripDemoParam/);
    // La decisión vive en src/lib/demo.ts (probada); el hook solo la usa.
    expect(app).toMatch(/shouldStartDemo\(\{ ready, authenticated, started: started\.current, creds \}\)/);
    expect(app).toMatch(/return demoStatus\(\{ authenticated, creds, result \}\)/);
    expect(app).toMatch(/runDemoLogin\(/);
    expect(app).toMatch(/<SignInScreen notice=/);
    expect(src('src/components/sign-in.tsx')).toMatch(/SignInScreen\(\{ notice/);
  });

  it('next.config exposes only a boolean, never the admin list', () => {
    const cfg = src('next.config.ts');
    expect(cfg).toMatch(/NEXT_PUBLIC_DEMO_IS_ADMIN:\s*String\(demoIsAdmin\(/);
    expect(cfg).not.toMatch(/NEXT_PUBLIC_ADMIN/);
  });
});

describe('demo: Withdraw → Mexico (Transak emails a code the demo account cannot read)', () => {
  it('Home tells the withdraw sheet whether this is the demo account', () => {
    expect(src('src/components/wallet-app.tsx')).toMatch(/<WithdrawMxSheet[\s\S]*?demo=\{isDemoAccount\(email, process\.env\.NEXT_PUBLIC_DEMO_EMAIL\)\}/);
  });

  it('the Mexico option is disabled with "Not available in demo" in the demo', () => {
    const mx = src('src/components/withdraw-mx.tsx');
    expect(mx).toMatch(/demo \?/);
    expect(mx).toMatch(/<Pill tone="muted"[^>]*>Not available in demo<\/Pill>/);
  });
});
