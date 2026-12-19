#!/usr/bin/env bash
# Release-job guard: when HEAD is the merge of the changesets Version PR, refuse a stale one
# before anything is published. Version PRs land as a merge commit (subject "Merge pull request
# ... from .../changeset-release/main", second parent "chore: version packages") or, when
# squashed, as a commit whose own subject is "chore: version packages".
set -uo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
version_subject="chore: version packages"
# The commit holding the version bump: the PR tip for a merge commit, HEAD itself when squashed.
pr_tip="HEAD"

is_version_merge() {
  if git rev-parse -q --verify HEAD^2 >/dev/null; then
    pr_tip="HEAD^2"
    case "$(git log -1 --format=%s HEAD^2)" in "$version_subject"*) return 0 ;; esac
    case "$(git log -1 --format=%s)" in *changeset-release/main*) return 0 ;; esac
    return 1
  fi
  case "$(git log -1 --format=%s)" in "$version_subject"*) return 0 ;; esac
  return 1
}

if ! is_version_merge; then
  echo "HEAD is not a version commit, nothing to check"
  exit 0
fi

# The version of this merge may already be tagged on another commit: a hotfix
# release/0.X reaching the same version as main, or a Version PR rebuilt after a
# publish. A re-run on the tagged commit itself stays possible.
package_name="@cosmicdrift/kumiko-framework"
if ! version="$(jq -er '.version' packages/framework/package.json 2>/dev/null)" \
  || ! [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "::error::Could not read the version from packages/framework/package.json to check it against the release tags."
  exit 1
fi
tag_ref="refs/tags/${package_name}@${version}"
if ! remote_tag="$(git ls-remote origin "$tag_ref" "${tag_ref}^{}")"; then
  echo "::error::Could not look up the tag ${package_name}@${version} on origin. Nothing was published; re-run the job."
  exit 1
fi
# An annotated tag lists the tag object and, peeled, the commit; a lightweight one only the commit.
tagged_commit="$(printf '%s\n' "$remote_tag" | awk -v ref="${tag_ref}^{}" '$2 == ref {print $1}')"
if [[ -z "$tagged_commit" ]]; then
  tagged_commit="$(printf '%s\n' "$remote_tag" | awk -v ref="$tag_ref" '$2 == ref {print $1}')"
fi
if [[ -n "$tagged_commit" ]] && [[ "$tagged_commit" != "$(git rev-parse HEAD)" ]]; then
  echo "::error::${package_name}@${version} is already tagged on ${tagged_commit}, not on this commit. Nothing was published. The branch carries a version that was released elsewhere; see docs/runbooks/hotfix-release.md."
  exit 1
fi

if ! reason="$(bash "$script_dir/verify-version-pr-fresh.sh" "$pr_tip" HEAD^1)"; then
  echo "::error::Stale Version PR merged: ${reason}"
  # Exiting here also skips changesets/action, so no fresh Version PR is opened
  # until the next push to this branch runs this job again.
  echo "::error::Nothing was published. Merge any commit to this branch; its release run opens a fresh Version PR that consumes the leftover changesets."
  exit 1
fi
