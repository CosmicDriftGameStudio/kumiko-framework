---
"@cosmicdrift/kumiko-server-runtime": patch
---

The production start waits until Redis is ready before it serves requests. A pod that cannot reach Redis within 10 seconds stops with a message naming Redis, instead of starting and answering every rate-limited request with 503.

<!-- kumiko-changes
feature: server-runtime
type: fix
title: Boot waits for Redis before serving
detail: runProdApp opened the port while the Redis client was still connecting, so the first rate-limited requests failed with "rate-limit redis connection not ready" (503). Boot now waits for Redis to be ready, up to 10 seconds, and aborts with a message naming Redis when it is unreachable.
migration: None.
-->
