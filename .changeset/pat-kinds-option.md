---
"@cosmicdrift/kumiko-bundled-features": minor
---

An app can limit which kinds of personal access token it offers.

<!-- kumiko-changes
feature: personal-access-tokens
type: improvement
title: `kinds` limits the token kinds an app offers
detail: `createPersonalAccessTokensFeature({ kinds: ["mcp"] })` removes the kind choice from the create form, makes `create` refuse other kinds with 422 `kind_not_allowed` and rejects already stored tokens of other kinds when they are resolved, so an MCP-only app has no `api` token that reads past the MCP protections. The first kind is preselected; default is all kinds with `api` first, as before.
-->
