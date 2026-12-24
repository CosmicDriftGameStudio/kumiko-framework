---
"@cosmicdrift/kumiko-server-runtime": patch
---

A worker or server boot that aborts closes every connection it opened.

<!-- kumiko-changes
feature: server-runtime
type: fix
title: An aborted boot leaves no open connections and no running worker
detail: runWorkerApp and runBootstrap closed their Postgres pools and Redis clients only when one of three early checks failed. A later failure, such as an unknown appOverrides key, left them open. When wireComponents or a later start step of runWorkerApp threw, the worker kept consuming jobs although the boot had failed; it now stops first. runProdApp also closes its cache sync and live-event connections when the boot aborts, and stops its job runner and event dispatcher when a late step fails, such as a port that is already in use.
-->
