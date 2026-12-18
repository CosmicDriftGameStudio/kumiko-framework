---
status: reference
verified: 2026-12-18
evidence: ".github/workflows/ci.yml (version-pr-gate, release), scripts/guard-hotfix-line.sh, scripts/refuse-stale-version-merge.sh, scripts/guard-changes-json.ts, scripts/verify-version-unpublished.sh, scripts/changeset-version.sh; version arithmetic rehearsed in a local clone, no hotfix has been published this way yet"
---

# Hotfix between two release trains

Only for security issues and data loss. Everything else waits for the next train
([stability policy](../reference/stability-policy.md)).

## Limits

- Only the line npm `latest` points to can be hotfixed. `scripts/guard-hotfix-line.sh` stops the release job otherwise, because publishing an older line would move `latest` backwards.
- GitHub runs the workflow file of the pushed branch. A release tag from before this lane existed (0.429.0 and older) has no `release/**` trigger, so a branch cut from it publishes nothing. Cherry-pick the commit that added this runbook first.
- A ruleset must protect `release/**` before the first hotfix: PR required, the same required checks as `main`, no force push. Without it a push to the branch publishes unreviewed code.
- The branch must be cut from the tag of the version `latest` points to. A branch from an older tag stops in `guard-hotfix-line.sh`, because its version is below `latest`. `publish-with-oidc.sh` additionally refuses to move `latest` backwards on any branch.
- The Version PR on the hotfix branch is a release. A person merges it, never an agent session and never auto-merge.

## Publish the hotfix

1. Cut the branch from the tag of the version `npm view @cosmicdrift/kumiko-framework dist-tags.latest` prints (here 0.430.0):

   ```bash
   git fetch origin --tags
   git switch -c release/0.430 @cosmicdrift/kumiko-framework@0.430.0
   git push -u origin release/0.430
   ```

   The push starts a full run. Its release job finds every version on npm and publishes nothing.
2. Fix the bug on `main` first if it exists there, then cherry-pick the fix onto a branch from `release/0.430`. Add a `patch` changeset and open the PR against `release/0.430`.
3. After the merge the release job opens a second PR, `changeset-release/release/0.430`, with version 0.430.1.
4. Merge it once its checks are green. The release job publishes 0.430.1 under `latest`.
5. Check the result:

   ```bash
   npm view @cosmicdrift/kumiko-framework dist-tags
   ```

## Carry it back to main

Do this right after the publish, before the next Version PR is merged. Without it `main` still
says 0.430.0, computes 0.430.1 again for a train without a break, and the publish script would
skip the version silently. Two blocks catch a forgotten carry-back: the `version-pr-gate` job turns
that Version PR red, and the release job on `main` runs `refuse-stale-version-merge.sh`, which
aborts when the version in `packages/framework/package.json` is already tagged on origin on another
commit. Neither sees it when the train contains a break and moves on to 0.431.0.

```bash
git fetch origin
git switch -c chore/carry-back-0.430.1 origin/main
git merge --no-ff origin/release/0.430
bun install --frozen-lockfile --ignore-scripts
bun scripts/guard-changes-json.ts
```

While `main` has not been versioned since 0.430.0, the version files merge without a conflict.
`guard-changes-json.ts` accepts the new `changes.json` entries on a branch named
`chore/carry-back-<version>` only when the same entries exist in the release tag of that version
and no old entry changed. Open the PR against `main` and delete `release/0.430` after it is merged.

### The fix changeset on main

If the same fix with its changeset is already on `main` and not yet consumed by a Version PR, the
merge keeps `.changeset/<name>.md` there (release added and deleted it, so git sees no change).
Left alone it would produce a second entry in the next release. Delete it in the carry-back:

```bash
git rm .changeset/<name>.md
git commit -m "chore: drop the changeset the hotfix already released"
```

If `main` was versioned in the meantime, the Version PR already consumed it and there is nothing to delete.

### When main was versioned in the meantime

Then `bun.lock`, every `package.json`, every `CHANGELOG.md`,
`packages/framework/src/changes.json` and `docs/reference/migration-guide.md` conflict:

1. `package.json` and `bun.lock`: keep the version of `main` (`git checkout --ours -- <file>`). Take over a dependency change of the fix by hand.
2. `CHANGELOG.md`: keep both blocks, the newer version on top.
3. `changes.json`: do not edit the conflict markers, git splits the JSON inside an object. Take the file from `main` and insert the hotfix entries:

   ```bash
   file=packages/framework/src/changes.json
   git show origin/release/0.430:$file | jq '[.[] | select(.version == "0.430.1")]' > /tmp/hotfix-entries.json
   git show origin/main:$file | jq --slurpfile hotfix /tmp/hotfix-entries.json \
     '. + $hotfix[0] | sort_by(.version | split(".") | map(-tonumber))' > $file
   bunx biome format --write $file
   ```

   Repeat it for each other `changes.json` the fix touched.
4. `migration-guide.md`: do not resolve the conflict markers by hand. `bun scripts/gen-migration-guide.ts` overwrites the file, then `git add docs/reference/migration-guide.md`.
5. Check: `bun install --frozen-lockfile --ignore-scripts`, `bun scripts/guard-changes-json.ts`.
