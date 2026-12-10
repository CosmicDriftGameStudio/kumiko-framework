---
"@cosmicdrift/kumiko-guards": patch
---

Guards rest of the event-sourcing round: migrations are checked for DML on projection tables, testing folders in app code, scripts and bin are scanned, and a standalone push runs the guards.

<!-- kumiko-changes
feature: guards
type: breaking
title: New Migration-DML Guard: SQL migrations must not run DML on read_* and kumiko_* tables without a marker
detail: The new Migration-DML Guard fails an INSERT, UPDATE, DELETE or TRUNCATE on a read_* table or any other kumiko_* table (except the event-store tables, which stay with the RLS-Session-Settings Guard) in a .sql file under migrations/. Hits in migrations that already ran are counted per file in .kumiko-migration-dml-baseline.json and may not grow, because a run migration is pinned by checksum and cannot get a comment. A deliberate backfill in a new migration passes with the comment -- kumiko-lint-ignore migration-dml <reason> on the statement's first line or the line above; one marker covers one statement and needs a reason.
migration: In an app with old migrations that do DML, freeze them once with bunx kumiko-guards guards --write-baseline --guard="Migration-DML Guard" and commit .kumiko-migration-dml-baseline.json. For a new migration let a projection rebuild fill the table, or add the migration-dml marker with the reason the rebuild does not do it.
affects: migration-dml, INSERT INTO read_, UPDATE read_, DELETE FROM read_, kumiko_pending_rebuilds
-->

<!-- kumiko-changes
feature: guards
type: breaking
title: guard-direct-entity-writes scans app testing folders, scripts and bin, and accepts apply only inside a projection registration
detail: Only the testing helpers of framework packages (packages/testing, packages/<pkg>/src/**/testing and testing.ts) are excluded now; a testing/ folder or testing.ts in app code is scanned. scripts/ and bin/ are scanned (packages/*/bin too in the framework repo). A tx receiver counts as projection apply only when the apply property belongs to a definition passed to r.projection, r.multiStreamProjection or r.extendEntityProjection (directly or through a variable), or sits inside defineApply.
migration: Write event-fed tables through the entity write handlers or an r.projection apply, also in test helpers of the app, scripts and bin.
affects: testing.ts, defineApply, r.multiStreamProjection, r.extendEntityProjection, apply
-->

<!-- kumiko-changes
feature: guards
type: fix
title: A standalone pre-push runs the guards when the repo declares kumiko-guards
detail: The pre-push hook of a clone without a parent workspace and without scripts/check-wt.sh ran only bun run test. It now also runs guards, ui (with uiRoots) and checks, and refuses the push when the declared kumiko-guards bin cannot be resolved.
-->
