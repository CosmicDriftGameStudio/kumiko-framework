---
status: reference
verified: 2026-12-18
evidence: ".github/workflows/ci.yml (version-pr-gate, release), scripts/guard-hotfix-line.sh, scripts/verify-version-unpublished.sh, scripts/changeset-version.sh; version arithmetic rehearsed in a local clone, no hotfix has been published this way yet"
---

# Hotfix between two release trains

Only for security issues and data loss. Everything else waits for the next train
([stability policy](../reference/stability-policy.md)).

## Limits

- Only the line npm `latest` points to can be hotfixed. `scripts/guard-hotfix-line.sh` stops the release job otherwise, because publishing an older line would move `latest` backwards.
- GitHub runs the workflow file of the pushed branch. A release tag from before this lane existed (0.429.0 and older) has no `release/**` trigger, so a branch cut from it publishes nothing. Cherry-pick the commit that added this runbook first.
- The Version PR on the hotfix branch is a release. A person merges it, never an agent session and never auto-merge.

## Publish the hotfix

1. Cut the branch from the last release tag:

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
skip the version silently. The `version-pr-gate` job turns that Version PR red. It cannot see a
forgotten carry-back when the train contains a break and moves on to 0.431.0.

```bash
git fetch origin
git switch -c chore/carry-back-0.430.1 origin/main
git merge --no-ff origin/release/0.430
bun install --frozen-lockfile --ignore-scripts
bun scripts/guard-changes-json.ts
```

While `main` has not been versioned since 0.430.0, the version files merge without a conflict. Open
the PR against `main` and delete `release/0.430` after it is merged.

### When main was versioned in the meantime

Then `bun.lock`, every `package.json`, every `CHANGELOG.md` and
`packages/framework/src/changes.json` conflict:

1. `package.json` and `bun.lock`: keep the version of `main` (`git checkout --ours -- <file>`). Take over a dependency change of the fix by hand.
2. `CHANGELOG.md`: keep both blocks, the newer version on top.
3. `changes.json`: do not edit the conflict markers, git splits the JSON inside an object. Take the file from `main` and insert the hotfix entries:

   ```bash
   file=packages/framework/src/changes.json
   git show origin/release/0.430:$file | jq '[.[] | select(.version == "0.430.1")]' > /tmp/hotfix-entries.json
   git show origin/main:$file | jq --slurpfile hotfix /tmp/hotfix-entries.json \
     '. + $hotfix[0] | sort_by(.version | split(".") | map(-tonumber))' > $file
   ```

   Repeat it for each other `changes.json` the fix touched.
4. Regenerate and check: `bun scripts/gen-migration-guide.ts`, `bun install --frozen-lockfile --ignore-scripts`, `bun scripts/guard-changes-json.ts`.
