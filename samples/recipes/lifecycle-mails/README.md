# Sample: Lifecycle Mails

An automatic mail series by tenant age. Mount `createLifecycleMailsFeature` next to `tenant`, `tenant-lifecycle` and `delivery`; a daily job mails the owners of every active tenant the step that is due.

## What you learn here

- **Steps by tenant age**: `steps` lists `{ id, afterDays, notificationType }`. The app registers the notification types itself; the feature only decides which one is due.
- **Only the newest due step**: after a pause, say a tenant that is 40 days old when the series starts, only the newest due step is sent and the older due ones are recorded as skipped, so nobody gets several mails at once.
- **Consent is delivery's job**: a marketing type declares `requiresOptIn: true` (and `unsubscribe: true`). delivery sends it only to users with an explicit enabled preference for the channel; a wildcard preference does not count. The consent is a preference written through `delivery:write:set-preference` as the user (a signup checkbox, a settings screen). lifecycle-mails does not filter recipients itself. Consent must exist before the due run: a step without consent counts as handled for that owner and is not sent later.
- **No flood on rollout**: `startDate` keeps tenants created before it out of the series.
- **Stop when it no longer fits**: `stopWhen` returns true, for example for a paid plan, and nothing is sent.
- **Announce a change to everyone**: `announcements` sends one mail to every owner of the tenants that existed at `sendFrom`, until `sendUntil`. It is meant for contract and service notices such as a new sub-processor: preferences, unsubscribes and `stopWhen` do not hold it back, and a type with `requiresOptIn` fails at boot.
- **Per-tenant data**: the `data` option adds fields such as links or `replyTo` to every mail of a tenant; `app` and `tenant` always win.
- **State**: one row per tenant, owner and step (`sent` or `skipped`) in a store table, removed with the tenant.

## Feature composition

```
tenant, tenant-lifecycle, delivery   (required)
lifecycle-mails  <- this sample
onboarding       <- the app: notification types
```

Delivery needs `idempotencyRedis` (or a rate-limit Redis) because each mail carries an idempotency key per tenant, step and recipient.

## Tests

`src/__tests__/feature.integration.test.ts` runs the job against a manual clock with a capturing mail channel: the service step reaches the owner, the marketing step only after the owner consents via `delivery:write:set-preference`, and the announcement reaches every owner once.
