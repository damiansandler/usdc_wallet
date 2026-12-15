---
description: Verify, merge the current branch into main and publish it on Railway
---
Publish to production (Railway) what is on the current branch. Follow this order and stop
at any failure, explaining to me what happened in plain Spanish.

## 1. Before starting
- Run `git status`. If there are uncommitted changes, show them to me and ask whether to
  include them (in a commit) or leave them out. Never discard them.
- Note the current branch. If you're already on `main` and there are no new commits to push,
  tell me and stop.
- Run `git fetch origin`. If `origin/main` has commits the branch doesn't have, bring them
  in with a merge (never rebase or force push) and resolve conflicts only if they are
  trivial; otherwise stop and ask me.

## 2. Verify
Run, in this order, and stop if anything fails (show me the error):
1. `npx tsc --noEmit`
2. `npm run lint`
3. `npm test`
4. `npm run build`

## 3. Check for secrets
Verify that no commit about to be pushed contains the values of `PRIVY_APP_SECRET`,
`TREASURY_PRIVATE_KEY`, `COINFLOW_API_KEY` or `COINFLOW_WEBHOOK_KEY` from `.env.local`.
Compare without ever printing the values (for example, counting matches with
`git grep -c -F -f <temporary file>` over `git rev-list origin/main..HEAD` and deleting
the temporary file). If there is any match, stop and tell me without showing the value.
If the permission rules don't let you read `.env.local`, don't work around them: look for text shaped
like a key in those commits instead (file and commit only, never the value) and tell me in the summary.

## 4. Publish
- If the branch isn't `main`: `git switch main`, `git merge --no-ff <branch>` with a message
  that summarizes what is being published, and push the branch too (`git push origin <branch>`).
- `git push origin main`. Never `--force`.
- Commits carry the Claude attribution the system indicates.

## 5. Confirm it's online
Railway publishes every push to `main` on its own (it takes 2 to 4 minutes and applies the
migrations in `db/migrations/` on startup). Wait in the background, without asking me, until:
- `https://usdcwallet-testnet.up.railway.app/` responds `200`, and
- `POST https://usdcwallet-testnet.up.railway.app/api/purchases/quote` without a session responds `401`.

If after 10 minutes it doesn't respond that way, tell me to check **Deployments → View logs**
in Railway and what to look for.

## 6. Summary
End with a short summary: what was published (in product language, not code),
the `main` commit, the URL and whether anything is pending (for example, a new variable
that has to be set in Railway or a change to make in Privy or Coinflow).
