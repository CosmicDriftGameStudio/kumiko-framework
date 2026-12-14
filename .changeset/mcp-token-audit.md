---
"@cosmicdrift/kumiko-bundled-features": minor
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-guards": patch
"@cosmicdrift/kumiko-server-runtime": patch
"@cosmicdrift/kumiko-dev-server": patch
---

Every token call over MCP is in the access log; admins can revoke all tokens of a tenant.

Tokens manage and read no tokens: every write handler of personal-access-tokens, the token list and the token access log refuse a token session (api or mcp) with 403 `token_session_manages_tokens`, whatever the scope. MCP results drop every personal-data field of the app (`pii`, `userOwned`, `tenantOwned`, `recordOwned`) at any depth, and the catalog offers no find tool or filter on them. The daily MCP row budget is a Redis reservation per call, so it is never exceeded, not even by parallel calls or several pods. A read result above the reservation and the remaining budget is the tool error `budget_exceeded`; a write that already committed is never turned into an error and returns only `id` and `version`.

Admins revoke a single token with the row action "Revoke" (`personal-access-tokens:write:admin-revoke`, own tenant only) and find a token in the access screen by name or prefix, also among hundreds of tokens (the token list pages with `cursor`/`nextCursor` and takes `search` and `ids`). Derived fields computed from personal data are cut from MCP results, and an Idempotency-Key only replays an identical tool call. The token access query pages with `cursor` and `nextCursor`. The access log query refuses token sessions too. Token alerts go to the roles of `access.admin`, one message per token and incident hour. The token resolver checks the feature like the dispatcher does, including the trial gate, and stamps `lastUsedAt` for api tokens as well.

A member may hold at most `mcpTokensPerUser` active MCP tokens (system config, default 5, 1 to 50), because it bounds the number of credentials; the daily row budget counts per user over all tokens, so revoking and re-creating a token brings no new budget, and count and insert of a new token run under one lock per user; creating one over the cap is refused with 422 `mcp_token_limit_reached`. The list search of an MCP tool is dropped when a searchable reference label or a searchable child field is personal data, and the manifest locale is limited to the locales the app has translations for.

MCP list tools and `/api/query` read incrementally with `changedSince` (an ISO timestamp with offset, otherwise 400), oldest change first, paged by `cursor` until `nextCursor` is null. Own query handlers are MCP tools only when the app lists them in the `queryAllowlist` option of `mcp-server`; a non-integer `limit` is an invalid tool call.

The production server (`runProdApp`) and the dev server pass `redis`, the effective-features resolver and the token audit to the token verifier, and the audit feature logs refused `/api/*` token calls.

<!-- kumiko-changes
feature: personal-access-tokens
type: improvement
title: Token audit, admin revoke, row budget and tenant-lifecycle cleanup
detail: Every token call over MCP is in the access log; admins see which token read what, revoke all tokens of a tenant, and tokens get a max lifetime and a daily row budget. Destruction requests revoke tokens; tenant destroy deletes them. MCP tokens are issued with their own kind and prefix (`kmcp_`).
-->

<!-- kumiko-changes
feature: personal-access-tokens
type: breaking
title: Token sessions no longer manage or read tokens
detail: Every write handler of personal-access-tokens, the token lists (`mine`, `admin-list`) and the token access log refuse a token session (api or mcp) with 403 `token_session_manages_tokens`, whatever the scope. A script or agent that created, listed or revoked tokens with a token now gets this error.
migration: Create, list and revoke tokens with a user session (login), not with a token. Automation that managed tokens with a token needs a user session for these calls; the token's own scopes cannot lift the refusal.
affects: personal-access-tokens, audit
-->

<!-- kumiko-changes
feature: auth-foundation
type: breaking
title: Credential revokers receive the registry
detail: `CredentialRevoker.revokeAllForUser` gets `registry` in its options (`{ keepSessionId, registry }`), and `revokeAllUserCredentials` takes a full `Registry` instead of `Pick<Registry, "getExtensionUsages">`. The personal-access-tokens revoker needs it to append its revoke event through the event pipeline. `revokeAllPatTokensForUser` and `revokeAllPatTokensForTenant` take the registry as first parameter.
migration: A custom `credentialRevoker` implementation reads `registry` from the third argument if it needs it; ignoring it stays valid. Callers of `revokeAllUserCredentials` pass the full registry (`ctx.registry` in a handler, `stack.registry` in tests); tests that fake the registry build it from `createRegistry([])` and override `getExtensionUsages`. Callers of `revokeAllPatTokensForUser` or `revokeAllPatTokensForTenant` pass the registry first.
affects: CredentialRevoker, revokeAllUserCredentials, revokeAllPatTokensForUser
-->
