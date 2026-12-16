---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-guards": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

<!-- kumiko-changes
feature: framework
type: fix
title: Forget-subject snapshot sweep, projection progress, stream uploads, token audit and two guards corrected
detail: The snapshot sweep of forget-subject only reads events of streams that have a snapshot instead of scanning the whole event log. `ctx.dispatch.projectionProgress` answers a caller from a foreign tenant with `access_denied` (403) instead of `internal_error`, and its timestamp is documented as a lower bound (`created_at` is the transaction start). An MP4-family stream whose track directory lies behind the first bytes is refused as `stream_unverifiable` instead of "unrecognized", and a cut-off track directory no longer counts as sound-only. The MCP daily row budget seeds and reserves in one Redis step, sums the seed in SQL, and the token search stops after 20 pages. A PAT used on the wrong route or of the wrong kind is logged as `wrong_route` or `wrong_kind` instead of `scope`. The Migration-DML guard also flags `COPY ... FROM` into read_* and kumiko_* tables, and its upgrade entry stays open for a baseline with headroom. The Direct-Entity-Writes guard excludes `packages/*/src/testing` only in the framework repo, and an upgrade entry with a detector is decided by the detector alone.
migration: none
-->
