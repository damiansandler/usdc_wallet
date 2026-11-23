# Roll back the UI redesign (spec 006)

**Symptom:** after the direction B redesign reaches `main`, something in the new screens is wrong
enough that the previous design must come back while it is fixed.

The redesign is **code only**: no database migration, no change to how money moves. Rolling back
is a code deploy; the data stays as it is and keeps working with the old screens.

## What the redesign changed (so you know what goes back)
- Every user screen under `src/components/` (Home, Sign in, Send, Cash to Colombia, Add money,
  Withdraw to Mexico, Card, Activity, Receive) and the shared pieces in `src/components/ui/` and
  `src/lib/ui/`. The admin panel only inherited the font and colors.
- **Display text on the server:** the activity descriptions (`src/server/activity.ts`) and the PDF
  receipts (`src/server/*/receipt.ts`, `src/server/receipt-pdf.ts`) no longer say "sandbox" or
  "testnet".
- **One new read-only route:** `GET /api/transfers/{id}/receipt` (PDF of a confirmed USDC send).
  Rolling back removes it; nothing else depends on it.

## Anchor
- Git tag **`pre-redesign`** = commit `c5cf4a3`, the version that was live on Railway on 2026-11-23
  before the redesign. It is pushed to `origin`.
- The redesign reaches `main` as **one merge commit** of `build/ui-redesign`.

## Option A — revert the merge (preferred: keeps later work)
Use this when other commits landed on `main` after the redesign.

1. Find the merge commit:
   ```bash
   git log --merges --oneline main | grep -i "ui-redesign"
   ```
2. Revert it on a branch and open a PR:
   ```bash
   git switch main && git pull
   git switch -c fix/rollback-ui-redesign
   git revert -m 1 <merge-commit>
   ```
3. Run the checks: `npx tsc --noEmit && npx eslint src tests && npm test`. The UI rule tests added by
   the redesign are reverted with it.
4. Merge into `main`. Railway publishes `main` automatically.

## Option B — redeploy the tag (fastest, only if nothing else landed after the redesign)
1. Check that `main` has nothing after the redesign merge besides the redesign itself:
   ```bash
   git log --oneline pre-redesign..main
   ```
2. In Railway → `usdc_wallet` service → *Deployments*, redeploy the deployment built from
   `c5cf4a3`, or point a temporary deploy at the tag. Keep `main` unchanged until the fix is ready.

## Check after rolling back
- Open the app: the sign-in screen is the old one (dark side panel, "Polygon Amoy testnet" footer).
- Sign in: Home shows the white balance card with Deposit / Send / Withdraw / Receive.
- Activity loads; a completed purchase still downloads its PDF receipt.
- `/admin` loads for the admin account.

## Going forward again
Fix on `build/ui-redesign` (or a new branch from it), test on the separate Railway environment, and
merge again. Do not revert the revert by hand: re-merge the fixed branch.
