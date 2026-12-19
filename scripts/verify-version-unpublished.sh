#!/usr/bin/env bash
# Version-PR gate: a changesets Version PR for main whose framework version is
# already on npm would publish nothing new (or, after a hotfix, collide with it).
# Prints the reason on stdout and exits non-zero; only a clean E404 passes.
set -uo pipefail

cd "$(dirname "$0")/.."

package_name="@cosmicdrift/kumiko-framework"

if ! version="$(jq -er '.version' packages/framework/package.json)" || [[ -z "$version" ]]; then
  echo "could not read the version from packages/framework/package.json"
  exit 1
fi
if ! [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "unexpected version in packages/framework/package.json: $version"
  exit 1
fi

if out="$(npm view "${package_name}@${version}" version 2>&1)"; then
  if [[ -n "$out" ]]; then
    echo "$package_name@$version is already published on npm"
  else
    echo "npm returned an empty answer for $package_name@$version"
  fi
  exit 1
fi

if printf '%s\n' "$out" | grep -q 'E404'; then
  exit 0
fi

echo "npm lookup for $package_name@$version failed: $(printf '%s' "$out" | head -n 1)"
exit 1
