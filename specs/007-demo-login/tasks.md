# 007 — Demo login: tasks

No API contract change: the feature is client-only (no endpoint, no server code), so there is no
backend task and `openapi.yaml` is untouched.

## T1 — Demo decision logic (no React) ✅
Files: `src/lib/demo.ts` (pure, no React, importable from `next.config.ts`), `tests/ui.demo.test.ts`.
1. `demoIsAdmin(email, adminEmailsCsv)`: true if the demo email is in the admin list (same
   normalisation as `config.adminEmails()`: trim + lowercase). → criterion 3.
2. `demoCredentials(env)`: `{ email, code }` only when both `NEXT_PUBLIC_DEMO_EMAIL` and
   `NEXT_PUBLIC_DEMO_CODE` are set and the build-time flag `NEXT_PUBLIC_DEMO_IS_ADMIN` isn't `'true'`;
   otherwise `null`. → criteria 2, 3.
3. `wantsDemo(search)`: true when the query string has `demo` (`?demo`, `?demo=1`). → criterion 2.
4. `stripDemoParam(href)`: the same URL without `demo`, other params kept. → criterion 6.
5. `runDemoLogin({ sendCode, loginWithCode }, creds)`: sends the code, then logs in; returns `'ok'`
   or `'failed'` (never throws). → criteria 1, 4.
6. `DEMO_UNAVAILABLE` message text. → criterion 4.
Tests: `tests/ui.demo.test.ts` (fakes for the two Privy calls).

## T2 — Wire it into the sign-in gate ✅
Files: `next.config.ts`, `src/components/wallet-app.tsx`, `src/components/sign-in.tsx`.
1. `next.config.ts`: `env.NEXT_PUBLIC_DEMO_IS_ADMIN` computed at build time with `demoIsAdmin`
   (only a boolean reaches the browser, never `ADMIN_EMAILS`). → criterion 3.
2. `wallet-app.tsx`: `useDemoLogin(ready, authenticated)` — runs once (ref guard) when Privy is
   ready, there is no session, `?demo` is present and credentials exist; removes `?demo` from the
   address bar first (`history.replaceState`); shows the existing loading screen while running;
   on failure passes `DEMO_UNAVAILABLE` to `SignInScreen`. An open session never reaches it, because
   the hook only runs while `!authenticated`. → criteria 1, 2, 4, 5, 6.
3. `sign-in.tsx`: `SignInScreen({ notice })` shows it as the initial error. → criterion 4.
Tests: `tests/ui.demo.test.ts` adds source checks that the gate uses the helpers and that only the
boolean, not the admin list, is exposed by `next.config.ts`.

## T3 — Docs and configuration ✅
Files: `docs/providers/privy.md`, `.env.example`, `docs/status.md`, `ARCHITECTURE.md`, `AGENTS.md`.
1. Privy test accounts: enable/rotate, rate limit, credentials are public (ADR 0016), what's still
   to confirm by hand (criteria 7–8). → criterion 10 (partly; the confirmations come from the manual run).
2. `.env.example`: the two variables with a pointer to ADR 0016.
3. `status.md`: feature row and the PM's manual checks.

## Manual (PM, Railway) — criteria 7, 8, 9
See "How to test it" in the build summary.
