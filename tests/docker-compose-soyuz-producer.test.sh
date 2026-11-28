#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

grep -Fq 'SOYUZ_KIRISAME_PRODUCER_ENABLED: "${SOYUZ_KIRISAME_PRODUCER_ENABLED:-false}"' "$ROOT_DIR/docker-compose.yml" \
  || { echo 'Compose must pass the trusted-host producer flag with a false default' >&2; exit 1; }
grep -Fq 'SOYUZ_KIRISAME_PRODUCER_ENABLED=false' "$ROOT_DIR/.env.example" \
  || { echo '.env.example must document the trusted-host producer default' >&2; exit 1; }
grep -Fq 'SOYUZ_KIRISAME_PRODUCER_ENABLED' "$ROOT_DIR/src/integrations/soyuz/config.ts" \
  || { echo 'The runtime must consume the configured trusted-host producer flag' >&2; exit 1; }

echo 'Docker Compose Soyuz producer contract passed'
