---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-testing": patch
"@cosmicdrift/kumiko-dev-server": patch
---

Jobs, tenant destruction and the e2e seed route close three gaps found while building an app on top.

A `r.systemScope()` job reads another tenant's config with `ctx.tenants.config(tenantId)`; `ctx.config` keeps reading the job's own tenant. A projection or multi-stream projection can declare `tenantRef: "<column>"` for a table that holds rows about another tenant: the app-data stage of tenant destruction deletes every row whose column equals the destroyed tenant, and a `tenantRef` naming a missing column fails at boot. The purge only deletes projection rows: a rebuild of that projection brings them back unless the source streams are archived too. The `addUser` seed route now returns the existing member of the seeded tenant when the email is already seeded, rotates its password so the returned credentials log in, and ensures the requested membership roles. It refuses an email that belongs to an account outside the seeded tenant and never changes the global roles of an existing account.

<!-- kumiko-changes
feature: tenant-lifecycle
type: improvement
title: Tenant destruction clears projection rows that reference the tenant
detail: Declare `tenantRef` on a projection whose table holds rows about another tenant; destroying that tenant deletes them. Jobs of a system-scope feature read another tenant's config through `ctx.tenants.config`, and the e2e `addUser` seed route can run twice for the same email.
migration: None. A rebuild of such a projection restores the rows unless the source streams are archived as well.
-->
