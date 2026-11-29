#!/usr/bin/env bash
# Corre las pruebas de la API con una base local NUEVA y la IA simulada. No toca producción ni gasta saldo.
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -f .dev.vars ] && grep -q "sk-ant" .dev.vars; then echo "Hay una clave real en .dev.vars: quítala antes de correr las pruebas."; exit 1; fi
PERSIST="$(mktemp -d)"
export PERSIST
cat > .dev.vars <<VARS
ANTHROPIC_API_KEY=clave-falsa-de-prueba
IA_URL_PRUEBA=http://127.0.0.1:8799
CODIGO_DUENO=codigo-de-prueba-local-123
VARS
python3 tools/build.py >/dev/null
if curl -s -m 3 -o /dev/null http://127.0.0.1:8788/ || curl -s -m 3 -o /dev/null http://127.0.0.1:8799/; then echo "Los puertos 8788 u 8799 ya están en uso: cierra el servidor anterior."; exit 1; fi
# cada servidor en su propio grupo de procesos, para cerrarlos completos al terminar (wrangler abre procesos hijos)
setsid node tests/mock-ia.mjs > "$PERSIST/mock.log" 2>&1 & MOCK=$!
setsid npx wrangler pages dev public --port 8788 --ip 127.0.0.1 --persist-to "$PERSIST" > "$PERSIST/wrangler.log" 2>&1 & WR=$!
trap 'kill -- -$MOCK -$WR 2>/dev/null || true; pkill -f "persist-to $PERSIST" 2>/dev/null || true' EXIT
for i in $(seq 1 90); do curl -s -o /dev/null http://127.0.0.1:8788/api/config && break; sleep 1; done
echo "Base de pruebas: $PERSIST"
node --test --test-concurrency=1 tests/api.test.mjs
if [ "${SIN_NAVEGADOR:-}" != "1" ]; then node tests/navegador.cjs; fi
