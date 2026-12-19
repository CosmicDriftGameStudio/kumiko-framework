#!/usr/bin/env bash
# Release-job guard for hotfix branches: publish-with-oidc.sh names `--tag latest`
# explicitly, which bypasses npm's refusal to move a dist-tag backwards. Aborts
# before changesets/action opens a Version PR or publishes anything;
# publish-with-oidc.sh repeats the `latest` check per package.
set -euo pipefail

cd "$(dirname "$0")/.."

branch="${1:-}"
package_name="@cosmicdrift/kumiko-framework"

if ! [[ "$branch" =~ ^release/(0\.[0-9]+)$ ]]; then
  echo "::error::Hotfix branch must be named release/0.X, got: ${branch:-<empty>}"
  exit 1
fi
branch_line="${BASH_REMATCH[1]}"

if ! version="$(jq -er '.version' packages/framework/package.json)" \
  || ! [[ "$version" =~ ^(0\.[0-9]+)\.[0-9]+$ ]]; then
  echo "::error::Could not read a 0.X.Y version from packages/framework/package.json"
  exit 1
fi
version_line="${BASH_REMATCH[1]}"

if [[ "$version_line" != "$branch_line" ]]; then
  echo "::error::Version $version in packages/framework/package.json is not on the $branch_line line of $branch"
  exit 1
fi

if ! latest="$(npm view "$package_name" dist-tags.latest 2>/dev/null)" || [[ -z "$latest" ]]; then
  echo "::error::Could not read dist-tags.latest of $package_name from npm; refusing to publish blind"
  exit 1
fi

if ! [[ "$latest" =~ ^(0\.[0-9]+)\.[0-9]+$ ]]; then
  echo "::error::Unexpected dist-tags.latest value: $latest"
  exit 1
fi
latest_line="${BASH_REMATCH[1]}"

if [[ "$latest_line" != "$branch_line" ]]; then
  echo "::error::npm latest is $latest, not on the $branch_line line: publishing from $branch would move latest backwards or sideways. Hotfix the current line instead."
  exit 1
fi

if [[ "$latest" != "$version" ]] \
  && [[ "$(printf '%s\n%s\n' "$latest" "$version" | sort -V | tail -n1)" = "$latest" ]]; then
  echo "::error::Version $version is older than npm latest $latest: publishing it would move latest backwards. Cut the hotfix branch from the tag of the current latest version."
  exit 1
fi

echo "guard-hotfix-line: $branch, version $version, latest $latest"
