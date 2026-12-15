#!/usr/bin/env bash
# Stop hook: while /build is active (.claude/.build-active exists),
# Claude cannot call the work done while tests are failing.
# Exit 2 = block: the stderr message goes back to Claude, which keeps working.
# The app is a single project at the root, so tests run there.
cd "${CLAUDE_PROJECT_DIR:-.}" || exit 0
[ -f .claude/.build-active ] || exit 0

if ! out=$(npm test --silent 2>&1); then
  echo "Tests are failing. Do not finish yet; fix the cause:" >&2
  echo "$out" | tail -n 30 >&2
  exit 2
fi
exit 0
