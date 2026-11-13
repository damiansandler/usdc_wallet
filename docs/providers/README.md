# Providers

One file per provider (for example `muralpay.md`, `coinbase.md`, `bre-b.md`).
Each one should answer:

- What we use it for in the flow.
- How it authenticates and where the sandbox is.
- Endpoints we use, with request and response examples.
- Webhooks: which events it sends and how the signature is verified.
- Typical errors and what to do with each one.
- Idempotency: how it accepts the key and what happens if it repeats.
- How it is simulated in tests (sample responses).

Never put credentials or real personal data in these files.
