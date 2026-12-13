#!/usr/bin/env bash
# Build contract: each Dockerfile npm ci layer reuses the BuildKit npm cache.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
awk '
  /^RUN / { has_cache = 0; counted_layer = 0 }
  /--mount=type=cache,target=\/root\/\.npm/ { has_cache = 1 }
  /npm ci/ {
    if (!has_cache) {
      print "npm ci layer is missing the BuildKit npm cache mount: " $0 > "/dev/stderr"
      exit 1
    }
    # Multiple npm ci commands can intentionally share the same cached RUN layer.
    if (!counted_layer) { count++; counted_layer = 1 }
    installs++
  }
  END {
    if (installs != 4) {
      print "expected 4 cached npm ci commands, found " installs > "/dev/stderr"
      exit 1
    }
    if (count != 3) {
      print "expected 3 cached npm ci layers, found " count > "/dev/stderr"
      exit 1
    }
  }
' "$ROOT_DIR/Dockerfile"

echo 'Dockerfile npm cache contract passed'
