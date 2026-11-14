# Decisions — 004 Virtual card (Immersve)

Rulings made during the build. Format: Ruling: what — why — cost if wrong.

- Ruling: Immersve access and refresh tokens are stored AES-256-GCM-sealed in `card_accounts` (key
  `CARD_TOKEN_ENCRYPTION_KEY`) — refresh tokens are single-use and must survive restarts and be shared
  across instances; no in-process cache allowed — if wrong, a leaked database still needs the key.
- Ruling: the refresh token is rotated under a per-user advisory lock — the sandbox accepted reusing an
  old refresh token once (2026-11-14), but the docs say single-use — cost if wrong: an extra lock wait.
- Ruling: `config.immersve()` defaults to the public sandbox ids (published by Immersve, not secrets) — the app works locally with zero setup and a private sandbox only changes env vars — cost if wrong: none; set the vars.
- Ruling: `.env.example` could not be updated from this session (file access is blocked by the permission settings); the variables are documented in `docs/providers/immersve.md` and `docs/status.md` — cost if wrong: someone has to copy them into `.env.example` by hand.
