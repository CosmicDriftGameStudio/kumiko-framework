---
status: reference
verified: 2026-12-13
evidence: "packages/bundled-features/src/jobs, packages/bundled-features/src/audit, packages/bundled-features/src/user-data-rights, packages/bundled-features/src/admin-shell; samples/apps/use-all-bundled/e2e/screenshots.spec.ts; samples/apps/use-all-bundled/src/app/seed.ts"
---

# Operator screens

The people who run your app get ready screens for jobs, event consumers, the audit log and GDPR exports.

## Add them to your app

The screens come with the features. This adds job runs, event consumers and the audit log:

```ts illustration
// src/run-config.ts
import { createAuditFeature } from "@cosmicdrift/kumiko-bundled-features/audit";
import { createJobsFeature } from "@cosmicdrift/kumiko-bundled-features/jobs";
export const APP_FEATURES = [createAuditFeature(), createJobsFeature() /* , yours */];
```

```ts illustration
// src/client.tsx
import { auditClient } from "@cosmicdrift/kumiko-bundled-features/audit/web";
import { jobsClient } from "@cosmicdrift/kumiko-bundled-features/jobs/web";
export const clientFeatures = [auditClient(), jobsClient() /* , yours */];
```

The audit log appears as **Audit** for a TenantAdmin. **Jobs** and event consumers show only to a SystemAdmin. A quickstart app has none: [create a SystemAdmin](/en/quickstart/quickstart/#system-admin).

The other two work the same way: `admin-shell` (it needs `audit`, `jobs`, `metrics` and `metrics-system`) and `user-data-rights`.

## Overview pages

`admin-shell` gives each workspace a landing page with users, failed jobs and deliveries.

![Tenant overview: active members, failed jobs and deliveries, deliveries by channel, a quota table with usage bars and changes per day](/screenshots/features/tenant-overview/en/default-light/desktop.png)

## Job runs

`jobs` lists every run under **Jobs**. A click opens status, error and log lines, and a failed run has a **Retry** button.

![Job run detail for a sessions:job:cleanup run: status, run ID, start and finish time, duration and the log lines](/screenshots/features/job-run-detail/en/default-light/desktop.png)

## Event consumers

See which consumer is stuck, then restart it, skip one event or pause it.

![Event consumers list with status, events behind, attempts and last error per consumer; one consumer stopped by an error, one paused, the rest up to date](/screenshots/features/event-consumers/en/default-light/desktop.png)

![Event consumer detail with the last error and the open menu offering Skip event and Pause](/screenshots/features/event-consumer-detail-menu/en/default-light/desktop.png)

A skipped event is never applied by this consumer, so fix the cause and restart when you can.

## Audit log

`audit` shows who did what and when, with the stored payload.

![Audit event detail: event name, time, aggregate, actor, event ID, then the event payload and metadata as JSON](/screenshots/features/audit-log-detail/en/default-light/desktop.png)

## GDPR exports

SystemAdmins see every export request of your users.

![GDPR exports list: one row per export request with user, status, request time, completion time and expiry](/screenshots/features/export-job-list/en/default-light/desktop.png)

## Details

<details>
<summary>What each screen offers</summary>

Several bundled features ship screens for the people who run an installation: job runs, event consumers, the audit log, GDPR exports and the workspace overviews. The feature reference pages show one preview per feature; this page shows the screens behind them. The images come from the `use-all-bundled` sample, whose seed leaves one consumer stopped by an error and one paused so the screens have something to show.

`admin-shell` gives each workspace a landing page. The platform overview (SystemAdmin) shows tenants, active users, failed jobs and deliveries across the installation; the tenant overview shows the same for one tenant, plus its quotas and the changes per day from the audit log.

`jobs` lists every run on the platform workspace under **Jobs**. **Run a job** starts a manual or maintenance job by name with an optional JSON payload. Jobs with a schedule (`cron`) or an event trigger cannot be started by hand. A click on a run opens its status, timings, error and log lines.

A failed run has a **Retry** button. Waiting jobs are not in this list. For a job that does not start or finish, see [A job is stuck](/en/platform/#a-job-is-stuck).

Projections and other event consumers read events after they are stored. **Event consumers** on the platform workspace lists each consumer with its status, how many events it is behind, the attempts and the last error, so a stuck one stands out.

The detail page shows the full error. **Restart** retries the failing event; the menu next to it skips that one event or pauses the consumer.

`audit` reads the event store as an audit log in the tenant workspace. Each row opens the event with its actor, time, stored payload and metadata.

`user-data-rights` gives users a privacy center to request their data. SystemAdmins see every export request with its status, request time and expiry under **GDPR exports**.

</details>

<details>
<summary>Restart, skip and the command line without the screen</summary>

Restart and Skip event show up only while the consumer is stopped by an error, and Skip event asks for confirmation: the skipped event is never applied by this consumer, so fix the cause and restart when you can. A paused consumer offers the action to resume it instead. Without the screen, the production image can show and restart one consumer by its name. On a [Solo](/en/platform/deploy-solo/) server, run this next to the Compose file:

```bash
docker compose exec app bun /app/kumiko.js consumer status CONSUMER_NAME
docker compose exec app bun /app/kumiko.js consumer restart CONSUMER_NAME
```

</details>
