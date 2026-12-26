---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

API docs are ordered by task: the entry page shows what you need and the first calls in full, each call lists its response fields and possible errors, and rights, errors and lists moved to one lookup page that comes last. Locked fields no longer appear, scope names follow the locale, and write calls carry a `requestId`. New optional `apiDocs.entry` names the calls of the entry page and may end with a `closing` section, such as one program that makes all calls. A token over its rate limit now gets a `Retry-After` header. Field tables also list the fields of objects inside a list (`items[].name`), and write calls on a named record list `not_found`. Webhook events keep the order in which the app registers them, and what you need before the first call is a numbered list. Recorded examples move `modifiedAt` with `version` and keep messages a minute apart.

<!-- kumiko-changes
feature: framework
type: improvement
title: API docs ordered by task
detail: The entry page shows the first calls in full, each call lists response fields and errors, and a token over its rate limit gets a Retry-After header. apiDocs.entry is optional.
-->
