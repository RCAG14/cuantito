#!/usr/bin/env bash
# Compara la forma de los motores 1.1 y 1.2 con la IA simulada y tiempos simulados (no gasta saldo). Ver tests/banco-motores.mjs.
set -euo pipefail
cd "$(dirname "$0")/.."
export MOCK_LATENCIA=1 SIN_NAVEGADOR=1
# correr.sh levanta los servidores; aquí solo cambia qué se corre y el plazo del intento (4 min, como en Cloudflare)
T=tests/.correr-banco.sh
sed -e 's#node --test --test-concurrency=1 ${SOLO:-tests/api.test.mjs tests/reauditoria.test.mjs tests/presupuesto-escalonado.test.mjs}#node tests/banco-motores.mjs#' -e 's#LEASE_COTIZAR_MS=10000#LEASE_COTIZAR_MS=240000#' tests/correr.sh > "$T"
trap 'rm -f "$T"' EXIT
bash "$T"
