import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Spec 007: the sign-in screen uses the logic in src/lib/demo.ts (tested in ui.demo.test.ts).
const root = path.resolve(import.meta.dirname, '..');
const src = (p: string) => readFileSync(path.join(root, p), 'utf8');

describe('demo: wiring (criteria 1-6)', () => {
  it('the sign-in gate runs the demo login and shows the notice on failure', () => {
    const app = src('src/components/wallet-app.tsx');
    expect(app).toMatch(/useDemoLogin\(ready, authenticated\)/);
    // NEXT_PUBLIC_ variables are only inlined if written literally.
    expect(app).toMatch(/process\.env\.NEXT_PUBLIC_DEMO_EMAIL/);
    expect(app).toMatch(/process\.env\.NEXT_PUBLIC_DEMO_CODE/);
    expect(app).toMatch(/process\.env\.NEXT_PUBLIC_DEMO_IS_ADMIN/);
    expect(app).toMatch(/stripDemoParam/);
    // The decision lives in src/lib/demo.ts (tested); the hook only uses it.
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
    expect(src('src/components/wallet-app.tsx')).toMatch(/<WithdrawMexicoSheet[\s\S]*?demo=\{isDemoAccount\(email, process\.env\.NEXT_PUBLIC_DEMO_EMAIL\)\}/);
  });

  it('the Mexico option is disabled with "Not available in demo" in the demo', () => {
    const mx = src('src/components/flows/withdraw-mexico.tsx');
    expect(mx).toMatch(/demo \?/);
    expect(mx).toMatch(/<Pill tone="muted"[^>]*>Not available in demo<\/Pill>/);
  });
});
