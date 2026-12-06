#!/usr/bin/env bash
# Exercise the patched registry client without registry access or lifecycle scripts.
set -euo pipefail
cli="$(realpath "${1:?path to npm-cli.js required}")"
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
mkdir "$scratch/source" "$scratch/consumer"
printf '{"name":"image-npm-tar-smoke","version":"1.0.0","bin":{"image-npm-tar-smoke":"index.js"}}\n' >"$scratch/source/package.json"
printf '#!/usr/bin/env node\nmodule.exports = "archive round-trip";\n' >"$scratch/source/index.js"
printf '{"name":"consumer","version":"1.0.0","private":true,"dependencies":{"image-npm-tar-smoke":"file:../image-npm-tar-smoke-1.0.0.tgz"}}\n' >"$scratch/consumer/package.json"
# Keep the cache separate for extraction so npm must read the local archive.
opts=(--offline --ignore-scripts --no-audit --no-fund)
(cd "$scratch/source" && node "$cli" pack "${opts[@]}" --cache "$scratch/pack-cache" --pack-destination "$scratch")
(cd "$scratch/consumer"
 node "$cli" install --package-lock-only "${opts[@]}" --cache "$scratch/lock-cache"
 node "$cli" ci "${opts[@]}" --cache "$scratch/install-cache"
 test -x node_modules/image-npm-tar-smoke/index.js
 node -e 'if (require("image-npm-tar-smoke") !== "archive round-trip") process.exit(1)')
