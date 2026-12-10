---
"@cosmicdrift/kumiko-framework": minor
"@cosmicdrift/kumiko-types": minor
"@cosmicdrift/kumiko-bundled-features": minor
---

ctx.events.archive and ctx.events.restore need the streamArchive grant, archive states its concurrency expectation, and an event payload schema changed without a version bump fails validate, generate and boot.

<!-- kumiko-changes
feature: framework
type: breaking
title: ctx.events.archive needs expectedVersion or blindArchiveReason
detail: Like append, archive now takes exactly one of expectedVersion (checked against the committed stream version, otherwise a version_conflict 409) or blindArchiveReason (a concrete reason; empty or placeholder reasons are rejected). Archiving takes no per-stream lock, so an append committing after the check can still land in an archived stream.
migration: Pass `expectedVersion: <version you loaded>` to ctx.events.archive, or `blindArchiveReason: "<why the current state does not matter>"` for a final archive.
affects: ctx.events.archive, ArchiveConcurrency, blindArchiveReason, expectedVersion
-->

<!-- kumiko-changes
feature: framework
type: breaking
title: ctx.events.archive and ctx.events.restore need the streamArchive escape-hatch grant
detail: A handler calling them without escapeHatch grants ["streamArchive"] fails with access_denied. Each use is reported to the escape-hatch audit log as stream-archive or stream-restore (handler, actor, tenant, reason, aggregate); nothing is written into the archived stream itself.
migration: Add `escapeHatch: { reason: "<why this handler archives>", grants: ["streamArchive"] }` to every write handler, hook or job that calls ctx.events.archive or ctx.events.restore. Run `bun run gen:agent-docs` if you vendor the agent docs.
affects: ctx.events.restore, streamArchive, stream-archive, stream-restore, EscapeHatchKind
-->

<!-- kumiko-changes
feature: framework
type: improvement
title: Event schema fingerprints in .snapshot.json catch a payload change without a version bump
detail: kumiko-schema generate records a fingerprint per event schema and version in .snapshot.json. When the payload schema differs at the same version, generate aborts, kumiko-schema validate fails and the boot drift gate reports it, with the instruction to raise the version and register an upcaster. Snapshots without fingerprints pass; the next generate records them. Label-only edits (description, title) do not count; additive optional fields still need the bump.
migration: Run `bunx kumiko-schema generate` once after upgrading and commit the updated .snapshot.json.
affects: kumiko-schema, event schema fingerprint, .snapshot.json, defineEvent
-->
