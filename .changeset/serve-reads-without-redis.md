---
"@cosmicdrift/kumiko-framework": patch
---

A Redis outage no longer takes every replica out of rotation. `/health/ready` answers 200 with status `degraded` when only the Redis ping fails. Query handlers can declare `rateLimit.whenUnavailable: "allow"` to keep answering; without it they are refused with 503 as before. The Redis readiness check answers within 500 ms. This covers a disconnected Redis: on a connection that stays up but delivers nothing, readiness still answers, but requests already waiting on Redis stay queued until it answers again.

<!-- kumiko-changes
feature: framework
type: improvement
title: Public reads can stay reachable while Redis is down
detail: /health/ready reports "degraded" with 200 on a Redis-only failure; queries opt in with rateLimit.whenUnavailable "allow".
-->
