---
"@cosmicdrift/kumiko-renderer": patch
---

Open lists no longer flood the server while a bulk job or import changes many records: the first refetches stay instant, a sustained stream of changes is refetched at most every 3 seconds.

<!-- kumiko-changes
feature: renderer
type: fix
title: Live lists slow down under a sustained stream of changes
detail: Every live query refetched up to four times a second while changes kept arriving, so a single open list could use up the rate limit of 600 requests per minute during a bulk job. After three refetches in a row the gap now doubles up to 3 seconds, and a quiet pause of 3 seconds restores the short window. The last change is always refetched.
migration: None.
-->
