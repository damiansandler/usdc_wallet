# The card service (Immersve sandbox) is unavailable

Spec 004 (virtual card) runs on Immersve's **public, shared** sandbox. Immersve says its public
credentials "may be revoked at any time" (the published API keys already were, 2026-11-14).

**Symptom:** every card screen shows *The card service is unavailable. Nothing was charged or moved.*;
`logs/immersve.jsonl` shows `status: null` (unreachable) or 4xx codes such as `ORIGIN_NOT_ALLOWED`,
`CLIENT_APPLICATION_MISMATCH` or `FORBIDDEN` on `login-init` / `token-refresh`.

**What to check**
1. Is https://test.immersve.com reachable? If not, wait: nothing moved (card actions fail before
   touching the chain).
2. Compare https://docs.immersve.com/resources/public-sandbox-account/ with the defaults in
   `src/server/config.ts` (`config.immersve()`). If the client application id, card program or
   funding channel changed, set `IMMERSVE_*` in `.env.local` / Railway.
3. If the public client application was revoked, the card needs a private Immersve sandbox: set all
   `IMMERSVE_*` variables to its values (no code change). Existing users sign the login message again
   (`login_required`).
