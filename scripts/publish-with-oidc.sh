#!/usr/bin/env bash
# Custom publish-script für Changesets-Action mit OIDC Trusted Publishing.
#
# Warum nicht `yarn changeset publish`?
#   - Yarn-Berry unterstützt kein OIDC. Es nutzt token-Auth und kann den
#     GitHub-Actions-OIDC-Token nicht gegen einen npm-Auth-Token tauschen.
#   - npm-CLI macht das automatisch wenn id-token:write gesetzt ist UND
#     der Package-Owner einen Trusted Publisher auf npmjs.com konfiguriert
#     hat.
#
# Wie funktioniert's:
#   1. Iteriere alle `packages/*/package.json` mit Scope `@cosmicdrift/*`.
#   2. Lies lokale Version vs. published-version aus der Registry.
#   3. Wenn unterschiedlich → `npm publish --provenance --access public`.
#      npm-CLI erkennt GH-Actions-Env, holt OIDC-Token, tauscht gegen
#      kurzlebigen npm-Auth-Token, published mit Provenance-Statement.
#
# Fallback ohne Trusted-Publisher-Config: wenn NPM_TOKEN gesetzt ist nutzt
# npm den als Auth — funktioniert mit oder ohne OIDC-Setup.
#
# Fail-fast: pipefail + termination-log, sonst maskieren publish-failures
# in nachfolgenden packages den root-cause.

#
# Output-Contract für changesets/action@v1:
#   - stdout: pro getaggtem package EINE Zeile `New tag: <name>@<version>`
#     (matched action-source-Regex /New tag:\s+(@[^/]+\/[^@]+|[^/]+)@([^\s]+)/
#     — identisch zu dem was `yarn changeset publish` selbst emitted).
#   - stdout (zusätzlich, optional): JSON-Summary für eigene downstream-tools.
#   - stderr: alle Logs.
# Ohne die "New tag:"-Marker erstellt changesets/action KEINE git-tags +
# GitHub-Releases, auch wenn die packages erfolgreich auf npm landen
# (Drift-Problem 0.2.1..0.2.3 + 0.4.0..0.7.0 — letzteres weil ein früherer
# Fix-Versuch nur die JSON-Summary emitted hat, was die Action nicht parst).

set -euo pipefail

# Usage: publish-with-oidc.sh [latest|next]
# latest (default) is the release train; next is the per-merge canary, which
# must never touch `latest`, create git tags or emit "New tag:" lines.
dist_tag="${1:-latest}"
case "$dist_tag" in
  latest | next) ;;
  *) echo "[fail] unknown dist-tag '$dist_tag' (allowed: latest, next)" >&2; exit 2 ;;
esac

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_ROOT"

# Stay on 0.x — refuse to publish accidental major≥1 package.json versions.
bun scripts/guard-no-major-gt-zero.ts

published=0
skipped=0
failed=()
published_json="[]"

# @cosmicdrift/* package → its release version (this run's package.json set). The
# pin-drift guard validates each internal pin against the ACTUAL version of that
# dependency, not the depending package's own version: cli runs an independent
# version line (0.2.x) yet correctly pins dev-server@0.67.x.
workspace_versions="$(jq -s 'map({(.name): .version}) | add' packages/*/package.json)"

# The changesets `fixed` group shares one version, so only its first member is
# tagged: one tag and one GitHub Release per release instead of one per package.
lockstep_followers="$(jq -r '.fixed[]? | .[1:][]' .changeset/config.json)"

# changesets/action creates tags + GitHub Releases only from `New tag:` lines and
# pushes the local tag. A version that reached the registry without this run
# confirming it (E403 rescue, staged, interrupted earlier run) would otherwise
# never get a tag or release; a tag already on origin needs no new marker.
emit_tag_unless_on_origin() {
  local name="$1" version="$2"
  # skip: canaries get neither git tags nor GitHub Releases
  if [[ "$dist_tag" != "latest" ]]; then return 0; fi
  if grep -qxF -- "$name" <<<"$lockstep_followers"; then return 0; fi
  if [[ -n "$(git ls-remote --tags origin "refs/tags/$name@$version" 2>/dev/null)" ]]; then
    return 0
  fi
  # Lightweight (no -a/-m) like changesets/action's own tags: no user.email/name needed.
  git tag "$name@$version" >&2 || \
    echo "[warn] git tag $name@$version failed (may already exist)" >&2
  echo "New tag: $name@$version"
}

# Clears kumiko-tmp left behind by releases that still published under it. The
# CI token gets E403 on this DELETE (0.355.0 run) while `dist-tag add` works, so
# a failure only warns instead of failing a release that otherwise landed.
remove_tmp_tag() {
  local name="$1"
  if ! npm dist-tag rm "$name" kumiko-tmp >&2; then
    local message="$name: removing the kumiko-tmp dist-tag failed; drop it manually with npm dist-tag rm $name kumiko-tmp"
    echo "::warning::$message" >&2
    if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
      printf '%s\n' "- :warning: $message" >>"$GITHUB_STEP_SUMMARY"
    fi
  fi
}

# npm answers E409 "Cannot publish over previously staged version" when an
# interrupted earlier run already staged this exact version (#2576). The
# registry finalizes such a version on its own, so it counts as released — but
# it stays unresolvable for a while, so the `latest` move can still fail. On the
# staged path the move is retried for a bounded window; if the version still does
# not resolve, the package counts as skipped (no tag/release) and the repair is
# left to the registry-repair in the skip branch of a later release run. A
# genuine publish already carries `latest` and needs no move.
publish_and_tag() {
  local tarball="$1" name="$2" version="$3" log staged=0 attempt
  already_published_via_e403=0
  staged_unconfirmed=0
  # tee streams the publish output live (a hung OIDC exchange or upload stays
  # visible, and a cancelled job keeps its log) while $log still captures it
  # for the E403/E409 matching; pipefail keeps npm's exit status. The echo loop
  # writes to the inherited fd 2 instead of `tee /dev/stderr`, which re-opens
  # the device path and fails (ENXIO) when stderr is a socket (CI runners).
  # Sigstore's transparency log answers 500 for a share of entries on a bad day. npm aborts
  # before the upload, so nothing is published and the same tarball can go again.
  local published=0 tlog_attempt tlog_max="${TLOG_RETRY_ATTEMPTS:-4}"
  local latest_state versions_before="unknown"
  if [[ "$dist_tag" = "latest" ]]; then
    versions_before="$(published_versions_snapshot "$name")"
  fi
  for ((tlog_attempt = 1; tlog_attempt <= tlog_max; tlog_attempt++)); do
    # A concurrent release run can move `latest` between attempts, and `--tag latest` moves it unconditionally.
    if [[ "$dist_tag" = "latest" ]]; then
      latest_state="$(latest_dist_tag_state "$name" "$version")"
      if [[ "$latest_state" != "ok" ]]; then
        echo "[fail] $name@$version: npm latest is $latest_state right before publish; not publishing" >&2
        return 1
      fi
    fi
    if log="$(npm publish "$tarball" --provenance --access public --tag "$dist_tag" 2>&1 \
      | while IFS= read -r line || [[ -n "$line" ]]; do
        printf '%s\n' "$line"
        printf '%s\n' "$line" >&2
      done)"; then
      published=1
      break
    fi
    grep -q 'TLOG_CREATE_ENTRY_ERROR' <<<"$log" || break
    [[ "$tlog_attempt" -lt "$tlog_max" ]] || break
    echo "[wait] $name@$version: transparency log refused the entry; retrying publish ($tlog_attempt/$tlog_max)" >&2
    sleep "${TLOG_RETRY_INTERVAL_SECONDS:-20}"
  done
  if [[ "$published" = 1 ]]; then
    restore_higher_latest "$name" "$version" "$versions_before"
    return 0
  else
    # Registry replication lag (#2586): the exact-version check above (`npm
    # view "$name@$version"`) can still answer with the prior version for a
    # short while after another job's publish already landed, so this rescue
    # run reaches `npm publish` for a version that is, in fact, already live.
    # npm's E403 body names the exact version it rejected in its human-readable
    # message line — matching that against $version keeps a real auth/tarball
    # failure, or an E403 for a *different* version, a hard failure. Match on
    # that message alone, not a companion `npm error code E403` line: the
    # 0.238.0 release job hit this exact rescue case with npm printing only
    # the message line (no `code E403` line above it), so the old code-gated
    # check missed it and hard-failed a release that had actually landed.
    if grep -qF "previously published versions: ${version}." <<<"$log"; then
      already_published_via_e403=1
      # npm also answers this for an unpublished version, which never resolves
      # on the registry; surface it so a green run can't hide that case.
      echo "::warning::$name@$version rejected as already published (E403) and counted as skipped; verify it resolves on the registry" >&2
    else
      grep -q 'Cannot publish over previously staged version' <<<"$log" || return 1
      staged=1
    fi
  fi

  if [[ "$already_published_via_e403" = 1 ]]; then
    # No `latest` move here: the version is still unresolvable in this
    # replication window (that's the whole reason npm rejected the publish
    # above), so the move would just 404. The next run's early-skip branch
    # repairs `latest` once the registry catches up.
    return 0
  fi

  if npm dist-tag add "$name@$version" "$dist_tag" >&2; then
    restore_higher_latest "$name" "$version" "$versions_before"
    return 0
  fi
  [[ "$staged" = 1 ]] || return 1
  local max_attempts="${STAGED_POLL_ATTEMPTS:-10}" interval="${STAGED_POLL_INTERVAL_SECONDS:-15}"
  for ((attempt = 1; attempt <= max_attempts; attempt++)); do
    echo "[wait] $name@$version staged, not yet resolvable; retrying $dist_tag move ($attempt/$max_attempts)" >&2
    sleep "$interval"
    if npm dist-tag add "$name@$version" "$dist_tag" >&2; then
      restore_higher_latest "$name" "$version" "$versions_before"
      return 0
    fi
  done
  staged_unconfirmed=1
  local message="$name@$version staged but still not resolvable; the $dist_tag dist-tag was not moved and stays on the previous version until a later release run repairs it"
  echo "::warning::$message" >&2
  if [[ -n "${GITHUB_STEP_SUMMARY:-}" ]]; then
    printf '%s\n' "- :warning: $message" >>"$GITHUB_STEP_SUMMARY"
  fi
  return 0
}

# `next` carries the newest canary, which sorts below the release it previews, so
# after the train moves `latest` the old canary would hand `@next` users an older
# build than `latest` until the next canary merge. Only lifts `next` when its
# canary belongs to this release or an older one; a newer canary stays. A failed
# move only warns, the next canary run sets `next` anyway.
lift_next_to_release() {
  local name="$1" version="$2" next_version next_core
  # A missing tag is exit 0 with empty output; a failed lookup must not read as "no next".
  if ! next_version="$(npm view "$name" dist-tags.next 2>/dev/null)"; then
    echo "::warning::$name@$version: reading the next dist-tag failed; leaving it where it is" >&2
    return 0
  fi
  # A hotfix branch lacks the unreleased changes of main, so it must not pull `next` down from a
  # canary of main. A plain release on `next` is the version the hotfix replaces: lift that one.
  if [[ "${GITHUB_REF_NAME:-}" == release/* && "$next_version" == *-* ]]; then
    return 0
  fi
  if [[ -n "$next_version" ]]; then
    next_core="${next_version%%-*}"
    if [[ "$(printf '%s\n%s\n' "$next_core" "$version" | sort -V | tail -n 1)" != "$version" ]]; then
      return 0
    fi
  fi
  if ! npm dist-tag add "$name@$version" next >&2; then
    echo "::warning::$name@$version: moving the next dist-tag to the release failed; it stays on the older canary until the next canary run" >&2
  fi
}

# Reads `latest` fresh, right before a write that would move it. Prints "ahead"
# when the tag already sits above $2, "unknown" when the lookup failed for any
# reason but E404 (a package never released has no latest to protect), else "ok".
# Compared against dist-tags.latest, not the highest version on npm: the
# stranded 1.0.0 sits above the whole 0.x line without being `latest`.
latest_dist_tag_state() {
  local name="$1" version="$2" current err_file
  err_file="$(mktemp)"
  if ! current="$(npm view "$name" dist-tags.latest 2>"$err_file")"; then
    if grep -q 'E404' "$err_file"; then echo "ok"; else echo "unknown"; fi
    rm -f "$err_file"
    return 0
  fi
  rm -f "$err_file"
  if [[ -n "$current" ]] && [[ "$current" != "$version" ]] \
    && [[ "$(printf '%s\n%s\n' "$current" "$version" | sort -V | tail -n 1)" = "$current" ]]; then
    echo "ahead"
  else
    echo "ok"
  fi
}

# Snapshot of what npm lists before a publish: the JSON from npm, "[]" for a package it has never seen,
# or "unknown" when the lookup failed.
published_versions_snapshot() {
  local name="$1" versions err_file
  err_file="$(mktemp)"
  if versions="$(npm view "$name" versions --json 2>"$err_file")" && [[ -n "$versions" ]]; then
    echo "$versions"
  elif grep -q 'E404' "$err_file"; then
    echo "[]"
  else
    echo "unknown"
  fi
  rm -f "$err_file"
}

# The check before a publish and the publish itself are not atomic: a concurrent run can release a higher
# version in between, which this run's `latest` write then displaces. Only versions missing from the
# pre-publish snapshot qualify, because an older higher one may have been taken off `latest` on purpose.
# Also only stable 0.x (the stranded 1.0.0 must never become `latest`) and not deprecated, i.e. withdrawn.
# Never fails the release.
restore_higher_latest() {
  local name="$1" version="$2" before="$3" known="" versions candidates candidate deprecated
  # skip: canaries never write `latest`
  if [[ "$dist_tag" != "latest" ]]; then return 0; fi
  if ! versions="$(npm view "$name" versions --json 2>/dev/null)" \
    || ! candidates="$(jq -r 'if type == "array" then .[] else . end | select(test("^0\\.[0-9]+\\.[0-9]+$"))' <<<"$versions" | sort -rV)"; then
    echo "::warning::$name@$version: reading the published versions failed; cannot tell whether latest displaced a newer one" >&2
    return 0
  fi
  if [[ "$before" != "unknown" ]] && ! known="$(jq -r 'if type == "array" then .[] else . end' <<<"$before")"; then
    before="unknown"
  fi
  while IFS= read -r candidate; do
    [[ -n "$candidate" && "$candidate" != "$version" ]] || break
    [[ "$(printf '%s\n%s\n' "$candidate" "$version" | sort -V | tail -n 1)" = "$candidate" ]] || break
    if grep -qxF -- "$candidate" <<<"$known"; then continue; fi
    if ! deprecated="$(npm view "$name@$candidate" deprecated 2>/dev/null </dev/null)"; then
      echo "::warning::$name@$candidate: reading its deprecation failed; check the latest dist-tag manually" >&2
      return 0
    fi
    [[ -z "$deprecated" ]] || continue
    if [[ "$before" = "unknown" ]]; then
      echo "::warning::$name: $candidate is higher than $version, but the versions before this publish are unknown; latest not moved, check it manually" >&2
      return 0
    fi
    if npm dist-tag add "$name@$candidate" latest >&2 </dev/null; then
      echo "::warning::$name: $candidate was published next to $version; latest points at $candidate again" >&2
    else
      echo "::warning::$name: moving latest back to $candidate failed; run npm dist-tag add $name@$candidate latest" >&2
    fi
    return 0
  done <<<"$candidates"
}

for pkg_json in packages/*/package.json; do
  pkg_dir="$(dirname "$pkg_json")"
  name="$(jq -r .name "$pkg_json")"
  version="$(jq -r .version "$pkg_json")"

  # Publishable: own scope OR the explicit unscoped bun-create wrapper(s).
  # `bun create kumiko-app` resolves to bunx create-kumiko-app, which forces
  # an unscoped npm name (create-kumiko-app); the @cosmicdrift/* allowlist
  # alone would silently skip it. Fallback name `create-kumiko` is included
  # so the rename path stays one bash edit, not a re-publish-script ripple.
  case "$name" in
    @cosmicdrift/* | create-kumiko-app | create-kumiko) ;;
    *) echo "[skip] $name (foreign scope)" >&2; continue ;;
  esac

  # Privates Workspace? Nicht publishen.
  if [[ "$(jq -r '.private // false' "$pkg_json")" = "true" ]]; then
    echo "[skip] $name@$version (private)" >&2
    skipped=$((skipped + 1))
    continue
  fi

  # `npm view "$name" version` resolves the `latest` dist-tag, which can lag
  # the registry CDN by seconds-to-minutes right after a package's first-ever
  # publish. Using it as the skip check produces a false negative on a fresh
  # package (empty registry_version), re-triggering `npm publish` and failing
  # with E403 (cannot republish an already-existing version). Check the exact
  # version instead of the tag.
  registry_lookup="found"
  registry_view_stderr="$(mktemp)"
  if ! registry_version="$(npm view "$name" version 2>"$registry_view_stderr")"; then
    registry_version=""
    if grep -q 'E404' "$registry_view_stderr"; then
      registry_lookup="not-found"
    else
      registry_lookup="failed"
    fi
  fi
  rm -f "$registry_view_stderr"
  exact_version="$(npm view "$name@$version" version 2>/dev/null || echo "")"

  if [[ "$version" = "$exact_version" ]]; then
    echo "[skip] $name@$version (already on registry)" >&2
    # A prior run may have published this version but died before moving
    # `latest` below — repair it here so a skip never leaves consumers
    # pinned to an older `latest`. A canary publish sets `next` atomically, and
    # a re-run of an older canary must not pull `next` back.
    if [[ "$dist_tag" = "latest" ]] && [[ "$registry_version" != "$version" ]]; then
      case "$(latest_dist_tag_state "$name" "$version")" in
        ok)
          npm dist-tag add "$name@$version" latest >&2
          lift_next_to_release "$name" "$version"
          ;;
        ahead)
          echo "::warning::$name@$version: npm latest is already newer; leaving it where it is" >&2
          ;;
        *)
          echo "::warning::$name@$version: reading the latest dist-tag failed; leaving it where it is" >&2
          ;;
      esac
    fi
    # Leftover from releases that published under the old throwaway tag; only
    # when the tag exists, so the common case needs no write.
    if npm dist-tag ls "$name" | grep -q '^kumiko-tmp:'; then
      remove_tmp_tag "$name"
    fi
    emit_tag_unless_on_origin "$name" "$version"
    skipped=$((skipped + 1))
    continue
  fi

  # A canary under `latest` or a release under `next` would hand the wrong build
  # to every consumer of that channel; npm only refuses an untagged prerelease.
  if { [[ "$dist_tag" = "next" ]] && [[ "$version" != *-* ]]; } \
    || { [[ "$dist_tag" = "latest" ]] && [[ "$version" == *-* ]]; }; then
    echo "[fail] $name@$version does not belong on the $dist_tag dist-tag" >&2
    failed+=("$name@$version (wrong channel)")
    continue
  fi

  # `npm publish --tag latest` below moves `latest` unconditionally, so a version
  # below the current `latest` (a hotfix cut from an old tag, main behind a
  # hotfix) must never get that far.
  if [[ "$dist_tag" = "latest" ]]; then
    latest_state="$(latest_dist_tag_state "$name" "$version")"
    if [[ "$latest_state" = "ahead" ]]; then
      echo "[fail] $name@$version is older than npm latest; publishing it would move latest backwards" >&2
      failed+=("$name@$version (npm latest is newer)")
      continue
    elif [[ "$latest_state" != "ok" ]]; then
      echo "[fail] $name@$version: reading the latest dist-tag failed, not publishing blind" >&2
      failed+=("$name@$version (latest dist-tag lookup failed)")
      continue
    fi
  fi

  # The registry points `latest` at a package's first-ever version whatever tag
  # the publish names, so a canary would become the latest build of a new package.
  # Only E404 proves the package is new; skipping on an outage would leave the
  # other canaries pinned to a version of it that never reaches the registry.
  if [[ "$dist_tag" = "next" ]] && [[ "$registry_lookup" = "failed" ]]; then
    echo "[fail] $name@$version: npm view failed without E404, cannot tell whether it was ever released" >&2
    failed+=("$name@$version (registry lookup failed)")
    continue
  fi
  if [[ "$dist_tag" = "next" ]] && [[ -z "$registry_version" ]]; then
    echo "[skip] $name@$version (not on npm yet, its first publish goes through the release train)" >&2
    echo "::warning::$name has no release on npm yet; the canary skips it, so canary packages depending on it stay uninstallable until the release train ships it" >&2
    skipped=$((skipped + 1))
    continue
  fi

  echo "[publish] $name@$version (registry has '${registry_version:-<none>}')" >&2
  # Wir packen via `bun pm pack` (rewrited workspace:* → echte Versionen) und
  # publishen die Tarball via `npm publish` (für OIDC + provenance). Direkt
  # `npm publish` würde workspace:* in die registry schreiben → Konsumenten
  # bekommen "Workspace not found" beim install. `bun publish` rewrited richtig,
  # unterstützt aber kein OIDC-Trusted-Publishing.
  # pack-with-publish-config.sh prints the tarball basename (created in
  # pkg_dir). bun pm pack ignores publishConfig.exports, so for packages that
  # declare it the script rebuilds dist and swaps exports inside the tarball.
  # The pack substitution stays in the if-condition so `set -e` turns a pack
  # failure into a failed package instead of aborting the whole run.
  TARBALL=""
  pin_drift=""
  if TARBALL="$(bash "$REPO_ROOT/scripts/pack-with-publish-config.sh" "$pkg_dir")" \
     && [[ -n "$TARBALL" ]]; then
    # Guard (#410): the packed manifest must pin every internal @cosmicdrift/*
    # dependency to that dependency's release version. workspace:* is substituted
    # from bun.lock at pack time — a lock left stale by `changeset version` ships a
    # lagging pin (e.g. renderer@0.64 → framework@0.57) that breaks consumers
    # without full `overrides`. Each pin is checked against the dependency's actual
    # version ($workspace_versions), not $version — cli has an independent 0.2.x
    # line but pins dev-server@0.67.x correctly. Refuse to publish on drift.
    pin_drift="$(tar -xzOf "$pkg_dir/$TARBALL" package/package.json \
      | jq -r --argjson expected "$workspace_versions" -f "$REPO_ROOT/scripts/pin-drift.jq")"
  fi

  if [[ -z "$TARBALL" ]]; then
    echo "[fail] $name@$version: pack produced no tarball" >&2
    failed+=("$name@$version")
  elif [[ -n "$pin_drift" ]]; then
    echo "[fail] $name@$version: internal pin(s) drift from the release version — $pin_drift." >&2
    echo "[fail] bun.lock is stale; the version step must run 'changeset version && bun install'." >&2
    failed+=("$name@$version (pin drift)")
  # npm refuses to IMPLICITLY move the `latest` dist-tag backward when a higher
  # version already sits on the registry (the accidental 1.0.0 misfire is stranded
  # above the 0.10x line until the real 1.0.1 milestone ships — publishing 0.10x
  # then errors "Cannot implicitly apply the latest tag ..."). That guard is
  # client-side and only runs for the default tag, so the explicit `--tag latest`
  # in publish_and_tag bypasses it. dist-tag moves auth via NODE_AUTH_TOKEN.
  elif publish_and_tag "$pkg_dir/$TARBALL" "$name" "$version"; then
    if [[ "$already_published_via_e403" = 1 ]] || [[ "$staged_unconfirmed" = 1 ]]; then
      # Detected late (#2586), or staged without ever resolving (#2576): this
      # run did not confirm the version, so it counts as skipped rather than
      # published (not in published_json). No `latest` move
      # here — the version is still unresolvable in this window (that's the
      # whole reason npm rejected the publish), the next run's early-skip
      # branch above repairs `latest` once the registry catches up.
      echo "[skip] $name@$version (not confirmed on registry: E403 or staged)" >&2
      emit_tag_unless_on_origin "$name" "$version"
      skipped=$((skipped + 1))
    else
      published=$((published + 1))
      if [[ "$dist_tag" = "latest" ]]; then lift_next_to_release "$name" "$version"; fi
      published_json="$(jq -c \
        --arg name "$name" --arg version "$version" \
        '. + [{name: $name, version: $version}]' <<<"$published_json")"
      # changesets/action@v1 parses one "New tag: <name>@<version>" line per
      # tagged package from stdout (regex: /New tag:\s+(@[^/]+\/[^@]+|[^/]+)@([^\s]+)/)
      # and creates git tags + GitHub Releases from it. The JSON summary emitted
      # later is a trace for our own tooling, NOT an action input. Without these
      # marker lines (release 0.4.0..0.7.0) npm publish succeeded but no
      # tags/releases were created. Pattern matches 1:1 what `yarn changeset
      # publish` itself emits (action source: packages/action-utils/src/run.ts).
      #
      # The local git tag must exist too, otherwise the action's subsequent
      # `git push origin <tag>` fails with "src refspec does not match any":
      # under `yarn changeset publish`'s default flow yarn creates the tags,
      # with our custom script we have to do it ourselves. Otherwise the
      # release job goes red despite a successful npm publish.
      emit_tag_unless_on_origin "$name" "$version"
    fi
  else
    failed+=("$name@$version")
  fi
  if [[ -n "$TARBALL" ]]; then rm -f "$pkg_dir/$TARBALL"; fi
done

echo "" >&2
echo "Summary: $published published, $skipped skipped, ${#failed[@]} failed" >&2

if [[ "${#failed[@]}" -gt 0 ]]; then
  printf '  failed: %s\n' "${failed[@]}" >&2
  exit 1
fi

# stdout: das einzige strukturierte Output für changesets/action.
echo "$published_json"
