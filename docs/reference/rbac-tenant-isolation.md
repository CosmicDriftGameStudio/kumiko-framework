---
status: reference
verified: 2026-11-17
---

# RBAC & Tenant-Isolation: role origins and the membership-role invariant

Restrict a field or a handler (your server function for one action) to a role. Roles of one tenant can never give platform-wide access.

```ts illustration source="samples/recipes/field-access/src/feature.ts#salary" {2}
salary: createNumberField({
  access: { read: ["Admin", "Accounting"], write: ["Admin"] },
}),
```

This is one field of your entity; `createNumberField` comes from `@cosmicdrift/kumiko-framework/engine`. An `Employee` does not see `salary`, and writing it fails with `field_access_denied`. Only the listed roles pass; `SystemAdmin` is not added for you.

## Two kinds of roles

| Kind | Stored in | Valid for |
| --- | --- | --- |
| Global, such as `SystemAdmin` | `users.roles` | the whole platform |
| Membership, such as `Admin` | `tenant_memberships.roles` | one tenant |

A membership can never hold `system`, `SystemAdmin`, `all` or `anonymous`.

## Work across tenants

Every read or write outside the own tenant has to be declared in code, usually with a reason. To show that your app keeps customers apart, see [Prove tenant isolation](/en/guides/prove-tenant-isolation/).

| You want to | Use |
| --- | --- |
| only look at other tenants | `ctx.crossTenantReads`, with `escapeHatch: { reason, grants: ["crossTenantReads"] }` |
| read and write in one system feature | `ctx.systemDb.acknowledgeCrossTenant(reason)` |
| run raw SQL across tenants | `escapeHatch: { reason, grants: ["unsafeRaw"] }` and `ctx.db.unsafeRawAllTenants()` |

## Let your own role see job failures

```ts illustration
createJobsFeature({ readRoles: ["PropertyManager"] });
```

## Details

<details>
<summary>Full field access example</summary>

```ts illustration source="samples/recipes/field-access/src/feature.ts"
import {
  createEntity,
  createEntityExecutor,
  createNumberField,
  createTextField,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import { z } from "zod";

export const employeeEntity = createEntity({
  name: "employee",
  table: "read_sample_employees",
  fields: {
    name: createTextField({ personal: { of: "id" }, find: "none", required: true }),
    email: createTextField({ personal: { of: "id" }, find: "none", required: true }),
    salary: createNumberField({
      access: { read: ["Admin", "Accounting"], write: ["Admin"] },
    }),
    internalNotes: createTextField({
      personal: { of: "id" },
      find: "none",
      access: { read: ["Admin"], write: ["Admin"] },
    }),
  },
});

const allRoles = { access: { roles: ["Admin", "Accounting", "Employee"] } } as const;

export const employeeFeature = defineFeature("hr", (r) => {
  const { executor } = createEntityExecutor(employeeEntity);
  r.crud(employeeEntity, {
    write: allRoles,
    read: allRoles,
    verbs: { delete: false, list: false, restore: false },
  });

  r.writeHandler({
    name: "employee:set-salary",
    schema: z.object({
      id: z.uuid(),
      version: z.number(),
      changes: z.object({ salary: z.number() }),
    }),
    access: { roles: ["Admin"] },
    handler: async (event, ctx) => executor.update(event.payload, event.user, ctx.db),
  });
});
```

For an `Employee`, `salary` is missing from query results, writing it fails with `field_access_denied`, and `employee:set-salary` is denied. Only the listed roles pass; `SystemAdmin` is not added for you. In a feature with restricted fields, name write handlers `entity:verb`, and give a standalone query handler `resultEntity` (or `unfilteredResult: { reason }`). A tested field example is [`samples/recipes/field-access`](https://github.com/CosmicDriftGameStudio/kumiko-framework/tree/main/samples/recipes/field-access).

</details>

<a id="context"></a>

<details>
<summary>Where to find what in the decisions below</summary>

| I want to… | Section |
| --- | --- |
| understand platform roles and tenant roles | [Role origins](#decision-1--roles-have-two-origins-hasaccess-is-origin-blind) |
| know when the active membership is checked | [Active membership](#decision-1a--active-membership-is-resolved-before-roles-are-assembled) |
| know which roles a tenant can never grant | [Reserved roles](#decision-2--reserved-roles-are-global-only-the-invariant) |
| read or write across tenants | [Cross-tenant paths](#decision-5--one-declaration-per-cross-tenant-path) |
| use Postgres row level security | [Postgres RLS](#postgres-rls) |
| let an app role see job failures | [Job status](#job-status-for-app-roles) |
| know what CI checks | [Enforcement](#enforcement) |

Kumiko is multi-tenant and event-sourced. Access control is role-based:
`hasAccess(user, rule)` (`engine/access.ts`) checks whether any of
`session.roles` matches the handler's `AccessRule`. The cross-tenant handler
surface (managed-pages, compliance-profiles, template-resolver,
the user/tenant admin screens) is gated on `SystemAdmin`. The entire isolation
model rests on one assumption: **`SystemAdmin` cannot be obtained
illegitimately.**

Why the rules below exist: `invite-create` once accepted any `role`, `accept`
copied it into the membership, and login and switch-tenant merged membership
roles into the session. A Tenant-Admin could invite `SystemAdmin`, and the
invitee got platform-wide access. Command-time checks alone do not close this,
so the rule is enforced at write time and at read time
([Decision 3](#decision-3--enforce-at-write-time-and-read-time)).

</details>

<a id="decision-1--roles-have-two-origins-hasaccess-is-origin-blind"></a>

<a id="decision-1a--active-membership-is-resolved-before-roles-are-assembled"></a>

<details>
<summary>Role origins and active membership</summary>

| Origin | Stored in | Scope | Example |
|---|---|---|---|
| **Global** | `users.roles` | platform-wide, tenant-independent | `SystemAdmin`, `system` |
| **Membership** | `tenant_memberships.roles` | one tenant only | `Admin`, `Editor`, `User` |

At login the session is `globalRoles ∪ membershipRoles(activeTenant)`; at
switch-tenant the membership portion is recomputed for the target tenant while
global roles persist. `hasAccess` checks the merged set flat — it has **no
notion of where a role came from**. That flatness is intentional (it keeps
authorization a single set-membership test), but it means the *only* thing
keeping a tenant role from acting platform-wide is that platform roles never
appear in a membership.

Login, MFA completion and switch-tenant resolve the target membership through
`dispatcher.resolveActiveMembership` before any role merge runs: is the user a
member of the tenant, is the principal not blocked (`principalStatus`
contract, fulfilled by `user`), and is the tenant not in teardown
(`tenantLifecycleStatus` contract, fulfilled by `tenant-lifecycle`; a tenant in
`destroyRequested` is still allowed so its owner can cancel destruction). Only
then does `buildSessionRoles` merge global + membership roles and
`resolveAuthClaims` mint the session.

`ctx.dispatch.queryAsMember(userId, qn, payload)` reuses this same resolution for
background reads (a hook/job reading as a stored member instead of SYSTEM),
but under a stricter, non-interactive policy: no `destroyRequested`
cancel-window grace, no unknown-principal pass. The resolved `SessionUser`
carries `origin: "member-resolution"`, no `sid`, and is read-only — writes
through it fail closed (`member_resolution_read_only`), and it is never
signed into a JWT.

The resolution is cached per user for the lifetime of the reader: one handler
invocation (shared with its hooks) or one job run. A membership revoked or a
principal set to `Restricted` while a long-running job loops over
`ctx.dispatch.queryAsMember` is not noticed until the next run.

</details>

<a id="decision-3--enforce-at-write-time-and-read-time"></a>

<a id="decision-2--reserved-roles-are-global-only-the-invariant"></a>

<details>
<summary>Reserved roles and enforcement at write and read time</summary>

`{ system, SystemAdmin, all, anonymous }` (derived from the engine access
presets: `access.privileged ∪ access.all ∪ access.anonymous`) are **reserved**
and must never appear in `tenant_memberships.roles`. Bootstrap already honoured
this (`seedAdmin` writes `SystemAdmin` to global `users.roles`, never a
membership); the invariant makes every other path consistent. The canonical set
lives in `engine/membership-roles.ts` (`FORBIDDEN_MEMBERSHIP_ROLES`).

Command-time validation alone is **not rebuild-safe**, and that is the
load-bearing insight of this document.

- **Write time (prevention):** every membership-role write chokepoint rejects
  reserved roles — `seedTenantMembership` (covers the three invite-accept
  branches plus seeding), `add-member`, `update-member-roles`, and early in
  `invite-create` (`assertAssignableMembershipRoles` /
  `findForbiddenMembershipRole`).

- **Read time (backstop):** `stripForbiddenMembershipRoles` filters the
  membership portion at **every JWT mint that derives roles from a membership** —
  login, switch-tenant, invite-accept-with-login, invite-signup-complete. It
  wraps **only** the membership array, never the merged result, so a legitimate
  `SystemAdmin` in `globalRoles` is never stripped.

Why both: in an event-sourced system a projection rebuild replays stored
`tenant-membership.created` events **through the apply path, not the handler**.
A command-time validator never runs during replay. So a membership row that was
forbidden when it was first written (e.g. a pre-fix exploited event) would be
*resurrected* into `read_tenant_memberships` by a rebuild — a row migration does
not help, because the event itself remains. The read-time strip neutralises such
a resurrected role on the way into the session, without any projection surgery.

> **General principle:** a security invariant on an event-sourced projection
> needs a read-time enforcement point. Command-time validation protects the
> *write*, not the *replay*. Treat every projection as potentially holding a
> pre-invariant value until a read-time check says otherwise.

</details>

<a id="decision-4--cross-tenant-overrides-go-through-one-chokepoint"></a>

<details>
<summary>tenantIdOverride and tokens</summary>

A payload `tenantIdOverride` (the deliberate cross-tenant escape hatch for
SystemAdmin tooling) is refused by the dispatcher for every caller without the
`SystemAdmin` role, on writes, queries and streams alike, before the handler
runs (`tenantOverrideDenied` in `engine/cross-tenant.ts`, reason
`tenant_override_requires_system_admin`). A handler therefore never checks the
role itself and cannot forget to. A personal access token session is the exception
to the exception: it never leaves its tenant, so the dispatcher refuses the field even for
a SystemAdmin token (reason `token_session_tenant_bound`), and the other cross-tenant doors
(`crossTenantReads`, `unsafeRaw`, system scope, `ctx.tenants.config(otherTenant)`, identity
switches into another tenant) are closed for it as well.

Write-isolation itself is already strong: the executor derives `tenantId` from
the session, not the payload — so even with a forged role, writes stay scoped
unless the handler explicitly opts into an override.

The `tenantIdOverride` chokepoint above governs handlers on a tenant-scoped
feature. A feature that declares `r.systemScope()` instead loses the
automatic tenant filter entirely; [`ctx.systemDb`](../guides/handler-context-and-embedded-fields.md)
is that pattern's equivalent self-check requirement.

</details>

<a id="decision-5--one-declaration-per-cross-tenant-path"></a>

<details>
<summary>Every cross-tenant declaration in one table</summary>

There is no `ctx.db.raw`. Every cross-tenant read/write goes through
exactly one of the declarations below; framework infrastructure (the
event-store executor, engine steps, jobs, MSP `apply`) gets its connection
injected by the dispatcher, or resolves it through a framework-private
binding that feature code cannot import.

| Declaration | Scope | What it unlocks | Reason required? | When to use |
|---|---|---|---|---|
| `r.systemScope()` + `ctx.systemDb.assertTenantMatch` / `assertRowsTenant` | Feature | A self-check that the acting user's own tenant matches a row/id — no cross-tenant read, just a fail-closed guard | No (a self-check has nothing to justify) | A `r.systemScope()` handler that still needs to prove it isn't drifting outside the acting tenant |
| `ctx.systemDb.acknowledgeCrossTenant(reason)` | Handler/Hook, only inside an `r.systemScope()` feature | A system-mode `TenantDb` — unfiltered reads/writes via the usual `ctx.db`-shaped methods | Yes | A `r.systemScope()` handler/hook that needs the typed `TenantDb` surface (`selectMany`/`insertOne`/…) across tenants |
| `ctx.systemDb.unsafeRaw(reason)` | Handler/Hook, only inside an `r.systemScope()` feature | A raw `DbRunner` — bypasses the `TenantDb` wrapper entirely | Yes | A `r.systemScope()` handler/hook that needs a raw-SQL helper (`countWhere`, `transaction`, …), which no longer accepts a `TenantDb` |
| `escapeHatch: { reason, grants: ["unsafeRaw"] }` on the handler/hook → `ctx.db.unsafeRaw()` or `ctx.db.unsafeRawAllTenants()` | Handler/Hook, tenant-scoped feature | A raw `DbRunner` for that one declared call site. `unsafeRaw()` keeps the scope of `ctx.db` (own tenant); only `unsafeRawAllTenants()` reaches every tenant | Yes | A tenant-scoped handler/hook with one specific raw statement; across tenants with `unsafeRawAllTenants()`, without lifting the whole feature to `r.systemScope()` |
| `ctx.crossTenantReads` (`selectMany` / `fetchOne` / `count`) | Handler or job whose `escapeHatch` grants `crossTenantReads` (or `unsafeRaw`, which implies it); `undefined` otherwise, for member-resolution reads and inside an agent tool call (`dispatchToolCall`, nested dispatches included); typed as present on `define*` handlers with the grant, which end at entry with `access_denied` or `internal_error` instead of running without it | Read-only, tenant-unfiltered reads on any table, no writes and no raw runner; `grants: ["crossTenantReads"]` does not unlock `ctx.db.unsafeRaw()` | Yes — reported as `cross-tenant-read`, audited once per report window per handler (system crons: once per process and day), while the metric counts each call | A handler or job that only has to look at other tenants' rows (e.g. a cross-tenant overview or "does any tenant have work") without taking the raw runner |
| `db.global(table)` writes | Write handler only, gated by the same `escapeHatch: { reason }` | Writes to a `tenancy: "global"` table with the tenant filter lifted | Yes | Writing a `tenancy: "global"` table's rows (reads through `db.global(table)` need no escape hatch) |
| Identity-switch `queryAs` / `writeAs` | Call | Runs the call as a different, resolved `SessionUser` — cross-tenant only if that user's own roles allow it | No (gated by the target user's own access, not a reason) | Acting on behalf of a specific other user rather than lifting the tenant filter itself |
| `escapeHatch: { reason }` on the entity-convention handlers (`defineEntity*Handler` / `r.crud` write/read) | Handler | One convention handler gets a system-mode `TenantDb`; write verbs address the target row's own tenant stream; does NOT grant `unsafeRaw` / `db.global` writes / identity switch | Yes — reported as `acknowledge-cross-tenant` | An operator (e.g. `SystemAdmin`) write/read on one entity-convention handler that must reach rows in any tenant |
| `ctx.dispatch.queryProjection(qn, { unsafeAllTenants: true })` | Call | Lifts the `tenant_id` filter on that one projection query | No — today ungated beyond the caller's own access (tracked as a follow-up issue) | A query handler that must aggregate a projection across every tenant |
| `r.step.read.findOne` / `r.step.read.findMany` with `unsafeAllTenants: { reason }` | Step | Reads through `ctx.systemDb.unsafeRaw(reason)` in an `r.systemScope()` feature, otherwise `ctx.db.unsafeRawAllTenants()`, which needs the handler's own `escapeHatch: { reason }`. Reported as an `"unsafe-raw"` audit event | Yes — a `{ reason }` object, not a boolean | A declarative handler step that must read rows across tenants; without it the step is tenant-filtered like `ctx.db` |
| `r.multiStreamProjection({ crossTenant: { targetTenant, reason } })` | Projection | The apply receives the events of every tenant and writes read-model rows only into the target tenant (Postgres scope: the target tenant); events appended from the apply with `ctx.unsafeAppendEvent` land in the stream of the triggering event (its source tenant); the target is a real tenant id and the table needs a `tenant_id` column | Yes — reported as `cross-tenant-read` per foreign event, audited once per report window, also on rebuild | A projection that totals or lists the activity of all tenants for one operator tenant; `ctx.dispatch.projectionProgress` is open only to that target tenant |
| Jobs, extension hooks, MSP `apply` without `crossTenant` | Framework-provided | A `DbRunner`/`TenantDb` handed in by construction — there is no `ctx.db.raw` to reach for | N/A | Framework-internal call sites only; feature code never resolves this itself |

</details>

<details>
<summary>systemDb, hooks and escape hatches on entity handlers</summary>

`ctx.systemDb` itself exists whenever the *handler* declares `r.systemScope()`.
That is the grant for the handler's own `unsafeRaw`/`acknowledgeCrossTenant`
calls; no separate `reason` check applies to the handler. Inside a **hook**
(e.g. `r.hook({ type: "postSave", target: { allOf }, handler, escapeHatch })`), the same
`ctx.systemDb.unsafeRaw(reason)`, including on the `TenantDb` that
`acknowledgeCrossTenant` hands back, is gated by the *hook's own*
`escapeHatch: { reason }`, independent of whether the enclosing handler
declared one. A hook without its own `escapeHatch` gets an `access_denied`
from `unsafeRaw`, even though `ctx.systemDb` is present and
`acknowledgeCrossTenant`'s typed CRUD surface still works unconditionally.

`escapeHatch: { reason }` on an entity-convention write handler (`defineEntityWriteHandler`
and the create/update/delete/restore factories) requires SystemAdmin-only `access`
(`{ roles: ["SystemAdmin"] }`); a looser rule throws at definition time. List and detail
handlers keep `access` as the only gate. The former `crossTenant: true` option is removed. A reason that still carries the placeholder of the former migrate-cross-tenant codemod is rejected.

</details>

<a id="postgres-rls"></a>

<details>
<summary>Postgres row level security</summary>

Since 0.390.0, row level security is on by default as a second layer under the TypeScript boundary above (decision of 2026-10-23 in [decisions](decisions.md)). Each declaration in Decision 5 maps to a Postgres scope: `ctx.db` runs in the tenant scope of the call, and `ctx.crossTenantReads`, `ctx.db.unsafeRawAllTenants()` and `ctx.systemDb` run in the system scope with their reason. `ctx.db.unsafeRaw()` stays in the tenant scope. Scope per transaction, the 42501 error and the boot checks are described in [security defaults](security-defaults.md#row-level-security).

</details>

<a id="job-status-for-app-roles"></a>

<details>
<summary>Job status for app roles</summary>

The jobs feature answers `jobs:query:failures` and `jobs:query:tenant-runs` for `User`, `Editor` and the admin roles. An app whose members carry their own roles, for example a property manager who should see why the nightly import failed, adds them with `readRoles`:

```ts illustration
createJobsFeature({ readRoles: ["PropertyManager"] });
```

Both queries stay limited to the caller's own tenant. `readRoles` must not contain `"anonymous"`; the feature throws at definition time, because job failures can carry tenant data.

</details>

<a id="consequences"></a>

<a id="enforcement"></a>

<details>
<summary>What CI checks and what apps must not rebuild</summary>

`packages/guards/src/guard-tenant-escalation.ts` (part of `PUBLIC_GUARDS`; scans source and
tests in all Kumiko repos):

- **A** — every role-input write handler must have a test asserting a reserved
  role is rejected.
- **B** — every membership-derived JWT mint must call
  `stripForbiddenMembershipRoles`.
- **C** — a TenantAdmin-reachable write that reads a global user row via `ctx.db.raw` must
  check the target's membership in the caller's tenant.

The payload `tenantIdOverride` has no guard check: the dispatcher rejects it centrally for
non-SystemAdmin callers (`tenantOverrideDenied`, see above), so handlers cannot skip it.

- A new JWT-mint path that reads membership roles **must** strip them; the guard
  catches the common shapes, but the rule is the contract.
- `signup-confirm` is intentionally exempt from the strip: its roles come from
  the compile-time `INITIAL_SIGNUP_ROLES` constant, not a membership.
- Apps never re-implement this. The framework owns role assembly; an app only
  mounts the auth/tenant features and configures them.

</details>
