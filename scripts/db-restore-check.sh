#!/usr/bin/env bash
# Comprueba que un backup de scripts/db-backup.sh se puede restaurar (spec 005, fase 0).
# Lo corre el PM en su Mac:   bash scripts/db-restore-check.sh ~/Backups/offramp/<archivo>.dump
# Restaura en una base local descartable (offramp_restore_check), compara los conteos de filas con
# los del backup, corre el chequeo previo y borra la base al terminar, también si algo falla.
#
# Solo para tests: RESTORE_DB (solo offramp_restore_check u offramp_restore_check_<número>, para que
# dos corridas de tests en paralelo no se pisen),
# PG_BIN_FALLBACK (dónde buscar las herramientas si no están en el PATH).
set -euo pipefail

TARGET="${RESTORE_DB:-offramp_restore_check}"
PG_BIN_FALLBACK="${PG_BIN_FALLBACK:-/opt/homebrew/opt/postgresql@17/bin}"
PREFLIGHT="$(cd "$(dirname "$0")/.." && pwd)/specs/005-database-audit/preflight.sql"

fail() { echo "ERROR: $*" >&2; exit 1; }

# La base de prueba tiene un nombre fijo: así este script nunca puede borrar otra.
[[ "$TARGET" =~ ^offramp_restore_check(_[0-9]+)?$ ]] || fail "refusing to use database '$TARGET': only offramp_restore_check is allowed"

DUMP="${1:-}"
[[ -n "$DUMP" ]] || fail "usage: bash scripts/db-restore-check.sh <file.dump>"
[[ -f "$DUMP" ]] || fail "file not found: $DUMP"
[[ -f "$DUMP.counts" ]] || fail "row counts not found: $DUMP.counts (made by db-backup.sh)"
# Un backup de esta app siempre tiene la tabla de migraciones: si no está, no es el backup correcto (o está vacío).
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

# 1. Restaurar: cualquier error corta (una sola transacción, salida al primer error).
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

# 2. Comparar conteos de filas con los del backup.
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

# 3. Chequeo previo sobre la copia (informativo; el que cuenta es el que se corre en Railway).
echo
echo "Pre-flight on the restored copy:"
psql -d "$TARGET" -X -q -v ON_ERROR_STOP=1 -f "$PREFLIGHT" || fail "the pre-flight check failed on the restored copy"
