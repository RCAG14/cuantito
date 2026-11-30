#!/usr/bin/env bash
# Compatibilidad con el comando de pruebas utilizado por CI y los ensayos locales.
set -euo pipefail
cd "$(dirname "$0")/.."
exec node tests/correr.mjs
