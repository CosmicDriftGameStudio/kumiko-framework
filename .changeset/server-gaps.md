---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-testing": patch
"@cosmicdrift/kumiko-dev-server": patch
---

Jobs and the e2e seed route close two gaps found while building an app on top.

A `r.systemScope()` job reads another tenant's config with `ctx.tenants.config(tenantId)`; `ctx.config` keeps reading the job's own tenant. The `addUser` seed route now returns the existing member of the seeded tenant when the email is already seeded, rotates its password so the returned credentials log in, and ensures the requested membership roles. It refuses an email that belongs to an account outside the seeded tenant and never changes the global roles of an existing account.

<!-- kumiko-changes
feature: jobs
type: improvement
title: Jobs read another tenant's config and the seed route is idempotent
detail: Jobs of a system-scope feature read another tenant's config through `ctx.tenants.config`, and the e2e `addUser` seed route can run twice for the same email.
migration: None.
-->
