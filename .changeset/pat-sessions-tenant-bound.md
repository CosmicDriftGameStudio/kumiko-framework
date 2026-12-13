---
"@cosmicdrift/kumiko-bundled-features": minor
"@cosmicdrift/kumiko-framework": minor
"@cosmicdrift/kumiko-types": minor
---

PAT sessions are bound to their tenant; events record the write channel.

<!-- kumiko-changes
feature: personal-access-tokens
type: breaking
title: PAT sessions are bound to their tenant; events record the write channel
detail: A token session never leaves its tenant. The rule: every handler with an escape hatch grant (`crossTenantReads`, `unsafeRaw`, `globalWrites`), including generated entity handlers with `escapeHatch` and hooks that declare `unsafeRaw`, and every handler of an `r.systemScope()` feature answers 403 for a token, even when it only touches the token's own tenant. `tenantIdOverride` is refused for tokens as well, and so is deleting a row of an entity with `subjectForgetAfterDeleteHook` (the forget it triggers erases keys across tenants); the delete fails with 403 before anything is written. For example `secrets:write:set`, `secrets:write:delete`, `set-custom-field`, `clear-custom-field`, `form-draft` save and discard, `inbound-mail-foundation` disconnect and reactivate, and the handlers of the system-scope features `user`, `tenant`, `config`, `metrics`, `waitlist`, `auth-passkey`, `delivery`, `jobs`, `audit`, `cap-overview` and `helpdesk` are affected; they are dropped from the generated token API docs. Generated entity handlers with `escapeHatch` now also answer 403 for agent tool calls and drop out of the agent catalog. The rate-limit bucket status of a foreign tenant is refused for a SystemAdmin token as well. Every event now carries `metadata.channel` (`ui`, `api`, `mcp`, `agent`) and, for tokens, `metadata.patId`; the framework derives both from the request scope and drops caller-supplied values. Public auth routes record `ui` and signed webhook routes `api`; a missing channel means a system run (job, seed, boot write). `dispatchToolCall` takes an optional `channel` (default `agent`).
migration: Integrations that call such a handler with a token must move that call to a user session or a job. Checked against the token scopes of publicstatus, kumiko-studio, money-horse, solon and offlot-app: none of them reaches one of these handlers.
affects: tenantIdOverride, crossTenantReads, unsafeRaw
-->
