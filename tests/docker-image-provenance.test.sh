#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DOCKERFILE="$ROOT_DIR/Dockerfile"
WORKFLOW="$ROOT_DIR/.github/workflows/build-docker-image.yml"
DOCS="$ROOT_DIR/docs/DOCKER_SETUP.md"

fail() {
  printf 'FAIL: %s\n' "$1" >&2
  exit 1
}

grep -Fq 'org.opencontainers.image.revision="${OCI_IMAGE_REVISION}"' "$DOCKERFILE" || fail 'Missing OCI revision label'
grep -Fq 'org.opencontainers.image.version="${OCI_IMAGE_VERSION}"' "$DOCKERFILE" || fail 'Missing OCI version label'
grep -Fq 'org.opencontainers.image.source="${OCI_IMAGE_SOURCE}"' "$DOCKERFILE" || fail 'Missing OCI source label'
grep -Fq 'org.opencontainers.image.created="${OCI_IMAGE_CREATED}"' "$DOCKERFILE" || fail 'Missing OCI creation timestamp label'
grep -Fq 'ARG OCI_IMAGE_REVISION=unknown' "$DOCKERFILE" || fail 'Local revision default must be unknown'
grep -Fq 'ARG OCI_IMAGE_VERSION=unknown' "$DOCKERFILE" || fail 'Local version default must be unknown'
grep -Fq 'ARG OCI_IMAGE_CREATED=unknown' "$DOCKERFILE" || fail 'Local creation timestamp default must be unknown'

for output in 'echo "sha=$sha"' 'echo "version=$version"' 'echo "source=$source"' 'echo "created=$created"'; do
  grep -Fq "$output" "$WORKFLOW" || fail "Prepare job is missing metadata output: $output"
done
grep -Fq 'version="${RELEASE_VERSION:-$package_version}"' "$WORKFLOW" \
  || fail 'Image version must derive from package.json and the requested release version'
grep -Fq 'created="$(git show -s --format=%cI "$sha")"' "$WORKFLOW" \
  || fail 'Image creation metadata must be traceable to the source commit'

grep -Fq 'OCI_IMAGE_REVISION=${{ needs.prepare.outputs.sha }}' "$WORKFLOW" || fail 'Build job is missing OCI revision argument'
grep -Fq 'OCI_IMAGE_VERSION=${{ needs.prepare.outputs.version }}' "$WORKFLOW" || fail 'Build job is missing OCI version argument'
grep -Fq 'OCI_IMAGE_SOURCE=${{ needs.prepare.outputs.source }}' "$WORKFLOW" || fail 'Build job is missing OCI source argument'
grep -Fq 'OCI_IMAGE_CREATED=${{ needs.prepare.outputs.created }}' "$WORKFLOW" || fail 'Build job is missing OCI creation timestamp argument'
grep -Fq 'docker image inspect "$IMAGE" --format' "$WORKFLOW" \
  || fail 'Candidate workflow must verify OCI labels before promotion'
grep -Fq 'Local builds default revision, version, and creation labels to `unknown`' "$DOCS" \
  || fail 'Local build provenance convention is undocumented'
grep -Fq 'A dirty tree must keep the revision as `unknown`' "$DOCS" \
  || fail 'Dirty local builds must not claim a committed revision'

echo 'Docker image provenance contract passed'
