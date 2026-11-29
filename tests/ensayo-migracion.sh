#!/usr/bin/env bash
# Ensayo de migración y vuelta atrás con datos ficticios:
#   1) la versión ANTERIOR crea datos (y se le agregan datos repetidos: un 2.º pago pendiente y un correo repetido)
#   2) la versión NUEVA no aplica la actualización, entra en mantenimiento sin borrar nada; el dueño resuelve y reintenta
#   3) se vuelve a la ANTERIOR y sigue funcionando.
# Uso: bash tests/ensayo-migracion.sh <commit-anterior>   (por defecto 2445ce5)
set -euo pipefail
cd "$(dirname "$0")/.."
VIEJO="${1:-2445ce5}"
TMP="$(mktemp -d)"; PERSIST="$TMP/db"; mkdir -p "$PERSIST"
git worktree add -q "$TMP/viejo" "$VIEJO"
trap 'pkill -f "persist-to $PERSIST" 2>/dev/null || true; pkill -f "tests/mock-ia.mjs" 2>/dev/null || true; git worktree remove --force "$TMP/viejo" || true' EXIT
for d in . "$TMP/viejo"; do printf 'ANTHROPIC_API_KEY=clave-falsa-de-prueba\nIA_URL_PRUEBA=http://127.0.0.1:8799\nCODIGO_DUENO=codigo-de-prueba-local-123\n' > "$d/.dev.vars"; done
sql() { npx wrangler d1 execute cuantito --local --persist-to "$PERSIST" --command "$1" > /dev/null; }
setsid node tests/mock-ia.mjs > "$TMP/mock.log" 2>&1 & MOCK=$!
servidor() { # $1 = carpeta del código
  pkill -f "persist-to $PERSIST" 2>/dev/null || true; sleep 2
  (cd "$1" && setsid npx --prefix "$OLDPWD" wrangler pages dev public --port 8788 --ip 127.0.0.1 --persist-to "$PERSIST" > "$TMP/wr-$(basename $1).log" 2>&1 & echo $! > "$TMP/wr.pid")
  for i in $(seq 1 90); do curl -s -o /dev/null http://127.0.0.1:8788/api/config && return 0; sleep 1; done; echo "no arrancó"; exit 1
}
echo "== 1. Versión anterior ($VIEJO) crea datos"; servidor "$TMP/viejo"; node tests/ensayo-pasos.mjs 1
echo "== 1b. Datos repetidos como los que pudo dejar la versión anterior"
CLI_WA=$(node -e 'console.log(JSON.parse(require("fs").readFileSync("/tmp/cuantito-ensayo.json","utf8")).cli.wa)')
OTRO_WA=$(node -e 'console.log(JSON.parse(require("fs").readFileSync("/tmp/cuantito-ensayo.json","utf8")).otro.wa)')
sql "INSERT INTO pagos (id, uid, plan, monto, foto, estado, nota, creado, revisado) SELECT 'duplicado1', id, 'personal', 40, 'comprobantes/duplicado1', 'pendiente', '', $(date +%s)000, NULL FROM usuarios WHERE wa='$CLI_WA'"
sql "UPDATE usuarios SET email=(SELECT email FROM usuarios WHERE wa='$CLI_WA') WHERE wa='$OTRO_WA'"
echo "== 2. Versión nueva: se detiene por los repetidos, el dueño resuelve y la base se migra"; servidor "$PWD"; node tests/ensayo-pasos.mjs 2
echo "== 3. Vuelta atrás: versión anterior sobre la base ya migrada"; servidor "$TMP/viejo"; node tests/ensayo-pasos.mjs 3
