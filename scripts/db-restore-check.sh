#!/usr/bin/env bash
# Checks that a backup from scripts/db-backup.sh can be restored (spec 005, phase 0).
# The PM runs it on their Mac:   bash scripts/db-restore-check.sh ~/Backups/offramp/<file>.dump
# Restores into a throwaway local database (offramp_restore_check), compares row counts with
# the backup's, runs the pre-flight check and drops the database when done, even if something fails.
#
# Tests only: RESTORE_DB (only offramp_restore_check or offramp_restore_check_<number>, so that
# two parallel test runs don't clobber each other),
# PG_BIN_FALLBACK (where to look for the tools if they are not on the PATH).
set -euo pipefail

TARGET="${RESTORE_DB:-offramp_restore_check}"
PG_BIN_FALLBACK="${PG_BIN_FALLBACK:-/opt/homebrew/opt/postgresql@17/bin}"
PREFLIGHT="$(cd "$(dirname "$0")/.." && pwd)/specs/005-database-audit/preflight.sql"

fail() { echo "ERROR: $*" >&2; exit 1; }

# The test database has a fixed name: this way the script can never drop another one.
[[ "$TARGET" =~ ^offramp_restore_check(_[0-9]+)?$ ]] || fail "refusing to use database '$TARGET': only offramp_restore_check is allowed"

DUMP="${1:-}"
[[ -n "$DUMP" ]] || fail "usage: bash scripts/db-restore-check.sh <file.dump>"
[[ -f "$DUMP" ]] || fail "file not found: $DUMP"
[[ -f "$DUMP.counts" ]] || fail "row counts not found: $DUMP.counts (made by db-backup.sh)"
# A backup of this app always has the migrations table: if it is missing, this is the wrong backup (or an empty one).
grep -q '^schema_migrations|' "$DUMP.counts" || fail "$DUMP.counts has no schema_migrations table: this is not a backup of the app's database"
[[ -f "$PREFLIGHT" ]] || fail "pre-flight check not found: $PREFLIGHT"

for tool in pg_restore psql createdb dropdb pg_isready; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    if [[ -x "$PG_BIN_FALLBACK/$tool" ]]; then
      PATH="$PG_BIN_FALLBACK:$PATH"
    else
      fail "'$tool' not found. Install PostgreSQL: brew install postgresql@17"
    fi
  fi
done
pg_isready -q || fail "the local PostgreSQL is not running: brew services start postgresql@17"

cleanup() { dropdb --if-exists --force "$TARGET" >/dev/null 2>&1 || echo "WARNING: could not drop $TARGET; drop it by hand: dropdb --force $TARGET" >&2; }
trap cleanup EXIT

dropdb --if-exists --force "$TARGET"
createdb "$TARGET"

# 1. Restore: any error stops it (a single transaction, exit on first error).
ERR="$(mktemp)"
if ! pg_restore --exit-on-error --single-transaction --no-owner --no-privileges --dbname="$TARGET" "$DUMP" 2>"$ERR"; then
  echo "RESTORE FAILED. pg_restore said:" >&2
  cat "$ERR" >&2
  rm -f "$ERR"
  exit 1
fi
if [[ -s "$ERR" ]]; then
  echo "RESTORE FAILED: pg_restore printed errors or warnings:" >&2
  cat "$ERR" >&2
  rm -f "$ERR"
  exit 1
fi
rm -f "$ERR"

# 2. Compare row counts with the backup's.
COUNT_SQL="SELECT table_name || '|' || (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text
FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name"
RESTORED="$(psql -d "$TARGET" -XAt -v ON_ERROR_STOP=1 -c "$COUNT_SQL")"

mismatch=0
printf '%-28s %12s %12s\n' "table" "backup" "restored"
while IFS='|' read -r table expected; do
  [[ -n "$table" ]] || continue
  actual="$(printf '%s\n' "$RESTORED" | awk -F'|' -v t="$table" '$1 == t { print $2 }')"
  mark=""
  if [[ "$actual" != "$expected" ]]; then mark="  <-- DIFFERENT"; mismatch=1; fi
  printf '%-28s %12s %12s%s\n' "$table" "$expected" "${actual:-missing}" "$mark"
done <"$DUMP.counts"
while IFS='|' read -r table _; do
  [[ -n "$table" ]] || continue
  if ! awk -F'|' -v t="$table" '$1 == t { found = 1 } END { exit !found }' "$DUMP.counts"; then
    printf '%-28s %12s %12s  <-- DIFFERENT\n' "$table" "missing" "present"
    mismatch=1
  fi
done <<<"$RESTORED"

if (( mismatch )); then
  echo "RESULT: row counts differ. If the app was writing during the backup, run the backup again; otherwise do not migrate." >&2
  exit 1
fi
echo "RESULT: restore OK, every table has the same number of rows as the backup."

# 3. Pre-flight check on the copy (informational; the one that counts is the one run on Railway).
echo
echo "Pre-flight on the restored copy:"
psql -d "$TARGET" -X -q -v ON_ERROR_STOP=1 -f "$PREFLIGHT" || fail "the pre-flight check failed on the restored copy"
