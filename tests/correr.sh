#!/usr/bin/env bash
# Corre las pruebas de la API con bases locales NUEVAS y la IA simulada. No toca producción ni gasta saldo.
#   Servidor A (8788): el normal, con fallas simuladas a pedido (PRUEBA_FALLOS=1, solo aquí).
#   Servidor B (8787): igual pero con Turnstile (anti-robots) y aprobación manual de cuentas nuevas activados.
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -f .dev.vars ] && grep -q "sk-ant" .dev.vars; then echo "Hay una clave real en .dev.vars: quítala antes de correr las pruebas."; exit 1; fi
PERSIST="$(mktemp -d)"; PERSIST_B="$PERSIST/b"; mkdir -p "$PERSIST_B"
export PERSIST PERSIST_B
export LEASE_COTIZAR_MS=10000
cat > .dev.vars <<VARS
ANTHROPIC_API_KEY=clave-falsa-de-prueba
IA_URL_PRUEBA=http://127.0.0.1:8799
CODIGO_DUENO=codigo-de-prueba-local-123
PRUEBA_FALLOS=1
LEASE_COTIZAR_MS=$LEASE_COTIZAR_MS
VARS
python3 tools/build.py >/dev/null
for p in 8787 8788 8799; do if curl -s -m 3 -o /dev/null http://127.0.0.1:$p/; then echo "El puerto $p ya está en uso: cierra el servidor anterior."; exit 1; fi; done
# cada servidor en su propio grupo de procesos, para cerrarlos completos al terminar (wrangler abre procesos hijos)
setsid node tests/mock-ia.mjs > "$PERSIST/mock.log" 2>&1 & MOCK=$!
setsid npx wrangler pages dev public --port 8788 --ip 127.0.0.1 --inspector-port 9231 --persist-to "$PERSIST" > "$PERSIST/wrangler.log" 2>&1 & WR=$!
setsid npx wrangler pages dev public --port 8787 --ip 127.0.0.1 --inspector-port 9232 --persist-to "$PERSIST_B" \
  --binding TURNSTILE_SECRET=secreto-turnstile-prueba --binding TURNSTILE_SITE=sitio-turnstile-prueba --binding TURNSTILE_URL_PRUEBA=http://127.0.0.1:8799 --binding PILOTO_APROBACION=1 \
  > "$PERSIST/wrangler-b.log" 2>&1 & WRB=$!
trap 'kill -- -$MOCK -$WR -$WRB 2>/dev/null || true; pkill -f "persist-to $PERSIST" 2>/dev/null || true' EXIT
for p in 8788 8787; do for i in $(seq 1 90); do curl -s -o /dev/null http://127.0.0.1:$p/api/config && break; sleep 1; done; done
echo "Bases de pruebas: $PERSIST"
if [ "${SIN_API:-}" != "1" ]; then node --test --test-concurrency=1 ${SOLO:-tests/api.test.mjs tests/reauditoria.test.mjs tests/presupuesto-escalonado.test.mjs tests/mejora-etiqueta.test.mjs}; fi
if [ "${SIN_NAVEGADOR:-}" != "1" ]; then
  if [ -n "${SOLO_NAV:-}" ] && [ -f "${SOLO_NAV}" ]; then node "$SOLO_NAV"; else
    [ -n "${SOLO_NAV:-}" ] || node tests/navegador.cjs
    node tests/navegador-r2.cjs
    node tests/navegador-mas.cjs
    node tests/navegador-motor.cjs
    node tests/navegador-etiqueta.cjs
  fi
fi
