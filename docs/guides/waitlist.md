---
status: reference
verified: 2026-10-18
---

# Waitlist

Visitors join a waitlist without signing in, and your SystemAdmin invites or rejects them.

```ts illustration source="samples/recipes/apex-landing/src/waitlist.ts#waitlist" {4}
import { createWaitlistFeature } from "@cosmicdrift/kumiko-bundled-features/waitlist";

// Add it to your app's feature list, next to tenant and auth-email-password.
export const waitlistFeature = createWaitlistFeature();
```

Your page sends name and email to `waitlist:write:submit`, no login needed. SystemAdmins then find the entry in the waitlist list in the app and can invite or reject it. A quickstart app has none: [create a SystemAdmin](/en/quickstart/quickstart/#system-admin).

## Change the defaults

| You want to set | Option | Default |
| --- | --- | --- |
| where invited people land | `invite` | a tenant of their own |
| submits per IP | `rateLimit` | 5 per 10 minutes |
| submits per address | `emailRateLimits` | 3 per day |
| who hears about a new entry | `notifyRecipient` | nobody |
| mark entries that signed up | `linkOnSignup` | off |
| export and purge | `exportPurge` | on |
| the name in the confirmation mail | `appName` | none |

`linkOnSignup: true` needs a schema migration, and on an existing app its first boot replays every historical membership.

## Details

<a id="options"></a>

<details>
<summary>All options in full</summary>

`createWaitlistFeature(options)` from `@cosmicdrift/kumiko-bundled-features/waitlist` is the one waitlist for every app. It is a system-scope feature: entries live in the system tenant, an anonymous visitor submits, a SystemAdmin invites or rejects.

| Option | Default | Effect |
| --- | --- | --- |
| `invite` | `{ mode: "own-tenant", role: "TenantAdmin" }` | `own-tenant` creates a tenant per invited entry, `shared-tenant` adds everyone to one existing tenant. |
| `rateLimit` | 5 submits per IP per 10 minutes | Per-IP limit of `submit`. `{ disabled: true, reason }` turns it off, for example behind a CDN that throttles the route. |
| `emailRateLimits` | 3 submits per address per day | Per-address limit across all IPs. `[]` disables it. |
| `notifyRecipient` | none | Resolver for the address of the admin notice mail. It runs on every new entry, may be async, and a throwing resolver only skips the notice. Statements through `ctx.systemDb` run in a savepoint, so a failing one is rolled back without aborting the submit; statements through other `ctx` handles share the submit transaction. The mail goes through the mail channel, so a callback-only setup resolves the address there. |
| `linkOnSignup` | `false` | Marks an `invited` entry `provisioned` and stores `linkedTenantId` and `provisionedAt` when its email becomes the first TenantAdmin member of a tenant. |
| `exportPurge` | `true` | Mounts `waitlist:write:export` and `waitlist:write:purge`. `false` leaves both out. |
| `appName` | none | Shown in the confirmation mail. |

</details>

<a id="linkonsignup"></a>

<details>
<summary>linkOnSignup: when an entry counts as signed up</summary>

The link runs as a multi-stream consumer on `tenantMembership.created`, so it is asynchronous and at least once. It covers every path that creates the membership: accepting an own-tenant invite and open signup with an invited address. Only the tenant's first TenantAdmin membership counts, and only entries in `invited` change, so a replay is harmless. The consumer overwrites `linkedTenantId` with the tenant the person actually owns. A consumer registered on an existing app starts at the beginning of the event log: the first boot with `linkOnSignup: true` replays every historical membership and also provisions entries that were invited long ago. Apps that mount the feature need a schema migration for the new `provisioned` status and the `provisionedAt` column (`bunx kumiko-schema generate`).

</details>

<a id="export-and-purge"></a>

<details>
<summary>Export and purge handlers</summary>

Both handlers are SystemAdmin-only, high risk and not exposed to agents.

- `waitlist:write:export` returns `{ count, entries }` in the response with decrypted fields, and appends an audit event `waitlist:event:exported` that stores only the count.
- `waitlist:write:purge` takes `confirmCount`. A count that differs from the current number of entries fails with 422 `waitlist_confirm_count_mismatch` and deletes nothing. Otherwise every entry is forgotten through the entity executor, and only after all forgets succeeded the per-subject keys are shredded. An audit event `waitlist:event:purged` stores the count.

</details>

<a id="migrating-a-legacy-waitlist"></a>

<details>
<summary>Migrating a waitlist from before this feature</summary>

`kumiko ops waitlist-migrate` only reads two row formats that existed before this feature. A new app does not need it.

</details>
