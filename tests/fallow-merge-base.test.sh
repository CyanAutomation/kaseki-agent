#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
resolver="$repo_root/scripts/resolve-fallow-merge-base.sh"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

git_bin="$(command -v git)"
repo="$tmp/repo"
mkdir -p "$repo"
git -C "$repo" init -q
git -C "$repo" config user.name 'Fallow merge-base fixture'
git -C "$repo" config user.email 'fixture@example.invalid'
printf 'base\n' > "$repo/file"
git -C "$repo" add file
git -C "$repo" commit -qm base
base="$(git -C "$repo" rev-parse HEAD)"
printf 'head\n' >> "$repo/file"
git -C "$repo" commit -qam head
head="$(git -C "$repo" rev-parse HEAD)"

resolved="$(cd "$repo" && "$resolver" "$base")"
[[ "$resolved" == "$base" ]]

if (cd "$repo" && "$resolver" >/dev/null 2>&1); then
  printf 'Expected a missing SHA to fail closed.\n' >&2
  exit 1
fi
if (cd "$repo" && "$resolver" "${base:0:12}" >/dev/null 2>&1); then
  printf 'Expected an abbreviated SHA to fail closed.\n' >&2
  exit 1
fi

unrelated="$tmp/unrelated"
mkdir -p "$unrelated"
git -C "$unrelated" init -q
git -C "$unrelated" config user.name 'Fallow merge-base fixture'
git -C "$unrelated" config user.email 'fixture@example.invalid'
printf 'other\n' > "$unrelated/file"
git -C "$unrelated" add file
git -C "$unrelated" commit -qm unrelated
unrelated_sha="$(git -C "$unrelated" rev-parse HEAD)"
if (cd "$repo" && "$resolver" "$unrelated_sha" >/dev/null 2>&1); then
  printf 'Expected an unrelated history to fail closed.\n' >&2
  exit 1
fi

# Simulate a criss-cross result to verify ambiguity is rejected even when Git
# returns multiple valid full SHAs successfully.
fake_bin="$tmp/fake-bin"
mkdir -p "$fake_bin"
cat > "$fake_bin/git" <<EOF
#!/usr/bin/env bash
if [[ "\${1:-}" == merge-base && "\${2:-}" == --all ]]; then
  printf '%s\\n%s\\n' '$base' '$head'
  exit 0
fi
exec '$git_bin' "\$@"
EOF
chmod +x "$fake_bin/git"
if (cd "$repo" && PATH="$fake_bin:$PATH" "$resolver" "$head" >/dev/null 2>&1); then
  printf 'Expected multiple best merge bases to fail closed.\n' >&2
  exit 1
fi

printf '✓ Fallow merge-base resolver validates exact and unique SHAs.\n'
