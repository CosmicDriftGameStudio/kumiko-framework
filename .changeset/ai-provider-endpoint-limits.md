---
"@cosmicdrift/kumiko-ai-provider-anthropic": patch
"@cosmicdrift/kumiko-ai-provider-openai-compat": patch
---

A custom endpoint can no longer exhaust the server's memory or hold a call open, read-aloud respects privacy settings, and model profiles are unique per connection.

<!-- kumiko-changes
feature: ai-provider-anthropic
type: fix
title: Response size limit and a deadline that covers the whole Anthropic call
detail: Answers, streams and model listings of an endpoint are limited in size. The call deadline now also cuts a body or stream that stalls after the response headers.
affects: connections of kind anthropic
-->

<!-- kumiko-changes
feature: ai-provider-openai-compat
type: fix
title: Response size limits, privacy settings for read-aloud, tool calls without an index
detail: Answers, error bodies, streams, transcripts, audio and model listings of an endpoint are limited in size. Read-aloud over a connection that requires zero data retention or denies data collection is now rejected instead of sent without that setting. Streamed tool calls of servers that omit the index are no longer merged into one.
affects: connections of kind openai and openai-compatible
-->

<!-- kumiko-changes
feature: ai-provider-openai-compat
type: fix
title: A connection can have its own model profile next to the tenant-wide one
detail: The unique index on model profiles now includes the connection. A tenant-wide profile and one for a single connection can exist for the same model and modality.
affects: model profiles
migration: Run `kumiko schema generate model-profile-connection-unique` in the app and commit the generated migration. It recreates the table `ai_openai_compat_model_profiles` with the two new unique indexes and rebuilds its rows from the events; until that rebuild has finished, profiles read as missing.
-->
