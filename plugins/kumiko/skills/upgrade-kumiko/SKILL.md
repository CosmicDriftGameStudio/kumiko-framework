---
name: upgrade-kumiko
description: Upgrade a Kumiko app to a newer framework version. Use when the user wants to update @cosmicdrift/kumiko-framework or related @cosmicdrift packages, or when boot or typecheck fails after a Kumiko version bump.
---

Upgrades go in one pass: bump, run the codemods, fix the manual steps, verify.

1. Work in the app root on a clean git branch. Note the current version in `package.json` as the old version, and check whether `.kumiko/upgrade-state.json` exists (the scaffold does not write it).
2. Bump every `@cosmicdrift/kumiko-*` dependency to the same new version (all of them together) and run `bun install`.
3. Run `bun kumiko-upgrade --apply --verbose --from <old version>` if `.kumiko/upgrade-state.json` is missing, otherwise `bun kumiko-upgrade --apply --verbose`. It runs the codemods for each breaking change between the old and new version. Changes it cannot make are listed as manual steps (`pendingManual`); only `--verbose` prints their migration text.
4. Do each manual step, then mark it: `bun kumiko-upgrade --resolve <id> --reason "<what you did>"`. When it does not apply to this app, add `--not-applicable` and say why in `--reason`. Release notes are at https://github.com/CosmicDriftGameStudio/kumiko-framework/releases and docs at https://docs.kumiko.rocks.
5. Restore framework-owned files: `bun run check` reports drift, `bunx kumiko sync-managed --write` fixes it. Files with `# kumiko-managed: local <reason>` on line 2 stay.
6. If entities or mounted bundled features changed, run `bun run schema:generate <name>` and review the migration. Do not apply it to a production database.
7. Verify: `bun run check`, `bun run typecheck`, `bun run test`, and `bun run test:integration` (needs `docker compose up -d`).
8. Re-read `node_modules/@cosmicdrift/kumiko-framework/AGENTS.md`; it matches the new version.

Report the version change, the codemods that ran, the manual steps and the test results. Do not use npm or npx.
