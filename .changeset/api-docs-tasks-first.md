---
"@cosmicdrift/kumiko-framework": minor
"@cosmicdrift/kumiko-bundled-features": minor
---

API docs are ordered by task: the entry page shows what you need and the first calls in full, each call lists its response fields and possible errors, and rights, errors and lists moved to one lookup page that comes last. Locked fields no longer appear, scope names follow the locale, and write calls carry a `requestId`. New optional `apiDocs.entry` names the calls of the entry page. A token over its rate limit now gets a `Retry-After` header.
