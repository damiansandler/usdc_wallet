#!/usr/bin/env bash
# Hook Stop: mientras /build esté activo (existe .claude/.build-active),
# Claude no puede dar el trabajo por terminado con los tests en rojo.
# Exit 2 = bloquear: el mensaje de stderr vuelve a Claude y sigue trabajando.
# La app es un solo proyecto en la raíz, así que los tests se corren ahí.
cd "${CLAUDE_PROJECT_DIR:-.}" || exit 0
[ -f .claude/.build-active ] || exit 0

if ! out=$(npm test --silent 2>&1); then
  echo "Tests en rojo. No termines todavía; arreglá la causa:" >&2
  echo "$out" | tail -n 30 >&2
  exit 2
fi
exit 0
