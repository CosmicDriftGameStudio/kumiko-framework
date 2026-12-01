---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-server-runtime": patch
"@cosmicdrift/kumiko-dev-server": patch
---

An aborted request no longer crashes the process, `rewrapSubjectKeys` skips subjects a concurrent run is rewrapping, boot seeds can run once per key, and a worker writes a heartbeat file.

<!-- kumiko-changes
feature: framework
type: fix
title: A request abort during parallel reads no longer raises an unhandled rejection
detail: The tenant-db statement runner returned a synchronous throw for an already aborted request signal, so sibling reads inside `Promise.all` were left without a handler and the process crashed. It now returns a rejected promise. The fatal handler is unchanged and still treats an AbortError like any other.
-->

<!-- kumiko-changes
feature: framework
type: fix
title: Write-result masking keeps binary values intact
detail: `ArrayBuffer` and typed-array values in a write result are passed through instead of being walked as objects and emptied.
-->

<!-- kumiko-changes
feature: framework
type: fix
title: A failing auth-claims or principal lookup no longer poisons the handler transaction
detail: Claims resolution, the active-membership lookup and the member profile read run in a savepoint on a handler transaction, so a failed statement does not leave the transaction in 25P02. A failing claims factory is logged without values and the request continues without those claims.
-->

<!-- kumiko-changes
feature: framework
type: fix
title: KEK rewrap reports concurrent runs and failures without leaking secrets
detail: `rewrapSubjectKeys` counts a row that a parallel run already moved as `skippedConcurrent` instead of erased, refuses a target version below the source version or the same KEK on both sides, checks a target-version row against the target KEK even in a dry run, names the side (source or target) in KEK configuration errors, and reports a failed UPDATE by its SQLSTATE only, never key material or database message text.
-->

<!-- kumiko-changes
feature: server-runtime
type: improvement
title: Boot seeds can be keyed and run until they report done
detail: A seed entry in `runProdApp` and `runDevApp` can be `{ key, run }` where `run` resolves "done" or "retry". The marker `boot-seed:<key>` is stored in `kumiko_es_operations` (operation type `boot-seed`), so the app needs no migration. A throw or "retry" leaves no marker and the seed runs again on the next boot; parallel replicas run it once. Duplicate or empty keys fail the boot. Plain seed functions still run on every boot.
-->

<!-- kumiko-changes
feature: server-runtime
type: improvement
title: The worker writes a heartbeat file for an exec readiness probe
detail: With `KUMIKO_WORKER_HEARTBEAT_FILE` set, the worker writes that file after a successful boot immediately and every 10 seconds, and deletes it on shutdown. A write failure logs one warning and never crashes the worker. A probe such as `find <file> -mmin -1` works only on a writable path. Without the variable no file is written.
-->

`runInOwnSavepoint` is exported from `@cosmicdrift/kumiko-framework/db`.
