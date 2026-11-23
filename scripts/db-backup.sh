#!/usr/bin/env bash
# Backup lógico de la base de Railway antes de una migración (spec 005, fase 0).
# Lo corre el PM en su Mac:   bash scripts/db-backup.sh pre008
# La URL de la base es una credencial: se pide oculta, vive solo en la memoria de este proceso y
# nunca se escribe en archivos, en el historial ni en la salida.
#
# Solo para tests (el PM no los necesita): BACKUP_DIR (carpeta destino), ALLOW_LOCAL_DB=1 (acepta
# una base local), PG_BIN_FALLBACK (dónde buscar las herramientas si no están en el PATH).
# Si la entrada no es una terminal, la URL se lee de stdin.
set -euo pipefail

LABEL="${1:-manual}"
BACKUP_DIR="${BACKUP_DIR:-$HOME/Backups/offramp}"
PG_BIN_FALLBACK="${PG_BIN_FALLBACK:-/opt/homebrew/opt/postgresql@17/bin}"

fail() { echo "ERROR: $*" >&2; exit 1; }

if [[ ! "$LABEL" =~ ^[A-Za-z0-9_-]+$ ]]; then fail "the label may only contain letters, numbers, - and _"; fi

# 1. Herramientas: si faltan en el PATH se buscan en la instalación de Homebrew.
for tool in pg_dump psql; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    if [[ -x "$PG_BIN_FALLBACK/$tool" ]]; then
      PATH="$PG_BIN_FALLBACK:$PATH"
    else
      fail "'$tool' not found. Install PostgreSQL client tools: brew install postgresql@17"
    fi
  fi
done

# 2. URL, oculta. Nunca se imprime.
DB_URL=""
if [[ -t 0 ]]; then
  printf 'Paste the Railway database URL (it will not be shown), then press Enter: ' >&2
  IFS= read -rs DB_URL || true
  echo >&2
else
  IFS= read -r DB_URL || true
fi
[[ -n "$DB_URL" ]] || fail "no database URL was given"
[[ "$DB_URL" =~ ^postgres(ql)?:// ]] || fail "the URL must start with postgres:// or postgresql://"
LOCAL_MSG="that URL points to this Mac, not to Railway"
# Primer filtro por texto (sin conectar); el definitivo es preguntarle al servidor (paso 3).
url_lower="$(printf '%s' "$DB_URL" | tr '[:upper:]' '[:lower:]')"
if [[ "$url_lower" =~ ^postgres(ql)?:///|[@/](localhost|127\.[0-9.]+|0\.0\.0\.0|\[::1\])([:/?]|$)|host=/ ]]; then
  [[ "${ALLOW_LOCAL_DB:-}" == "1" ]] || fail "$LOCAL_MSG"
fi

# 3. Versiones: pg_dump no puede ser más viejo que el servidor.
server_info="$(psql "$DB_URL" -XAt -F '|' -v ON_ERROR_STOP=1 \
  -c "SELECT current_setting('server_version_num'), coalesce(host(inet_server_addr()), 'socket')" 2>/dev/null)" \
  || fail "could not connect to the database (check the URL and that the public proxy is on)"
server_num="${server_info%%|*}"
server_addr="${server_info#*|}"
# El servidor dice por dónde lo conectamos: socket local o loopback = esta Mac, se escriba como se escriba la URL.
if [[ "$server_addr" == "socket" || "$server_addr" =~ ^127\. || "$server_addr" == "::1" ]]; then
  [[ "${ALLOW_LOCAL_DB:-}" == "1" ]] || fail "$LOCAL_MSG"
fi
server_major=$((server_num / 10000))
dump_major="$(pg_dump --version | sed -E 's/^[^0-9]*([0-9]+).*/\1/')"
(( dump_major >= server_major )) || fail "pg_dump $dump_major is older than the server ($server_major): brew install postgresql@$server_major"

# 4. Carpeta privada y archivos solo para el usuario.
umask 077
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
OUT="$BACKUP_DIR/railway-$(date +%Y%m%d-%H%M%S)-$LABEL.dump"

# 5. Dump.
if ! pg_dump --format=custom --no-owner --no-privileges --file="$OUT" "$DB_URL"; then
  rm -f "$OUT"
  fail "pg_dump failed; no backup was written"
fi
[[ -s "$OUT" ]] || { rm -f "$OUT"; fail "the dump file is empty"; }
chmod 600 "$OUT"

# 6. Conteo de filas por tabla, justo después del dump (para comparar al restaurar).
COUNT_SQL="SELECT table_name || '|' || (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', table_schema, table_name), false, true, '')))[1]::text
FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name"
if ! psql "$DB_URL" -XAt -v ON_ERROR_STOP=1 -c "$COUNT_SQL" >"$OUT.counts"; then
  fail "the dump was written but the row counts could not be read"
fi
chmod 600 "$OUT.counts"

# 7. Resumen.
if command -v shasum >/dev/null 2>&1; then sha="$(shasum -a 256 "$OUT" | cut -d' ' -f1)"; else sha="$(sha256sum "$OUT" | cut -d' ' -f1)"; fi
echo "Backup written:   $OUT"
echo "Row counts:       $OUT.counts ($(wc -l <"$OUT.counts" | tr -d ' ') tables)"
echo "SHA-256:          $sha"
echo "Next step:        bash scripts/db-restore-check.sh \"$OUT\""
