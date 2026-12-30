---
status: reference
verified: 2026-12-13
evidence: "packages/bundled-features/src/jobs, packages/bundled-features/src/audit, packages/bundled-features/src/user-data-rights, packages/bundled-features/src/admin-shell; samples/apps/use-all-bundled/e2e/screenshots.spec.ts; samples/apps/use-all-bundled/src/app/seed.ts"
---

# Operator screens

Several bundled features ship screens for the people who run an installation: job runs, event consumers, the audit log, GDPR exports and the workspace overviews. The feature reference pages show one preview per feature; this page shows the screens behind them. The images come from the `use-all-bundled` sample, whose seed leaves one consumer stopped by an error and one paused so the screens have something to show.

## Overview pages

`admin-shell` gives each workspace a landing page. The platform overview (SystemAdmin) shows tenants, active users, failed jobs and deliveries across the installation; the tenant overview shows the same for one tenant, plus its quotas and the changes per day from the audit log.

![Tenant overview: active members, failed jobs and deliveries, deliveries by channel, a quota table with usage bars and changes per day](/screenshots/features/tenant-overview/en/default-light/desktop.png)

## Job runs

`jobs` lists every run on the platform workspace under **Jobs**. **Run a job** starts a job by name with an optional JSON payload. A click on a run opens its status, timings, error and log lines:

![Job run detail for a sessions:job:cleanup run: status, run ID, start and finish time, duration and the log lines](/screenshots/features/job-run-detail/en/default-light/desktop.png)

A failed run has a **Retry** button. Waiting jobs are not in this list. For a job that does not start or finish, see [A job is stuck](/en/platform/#a-job-is-stuck).

## Event consumers

Projections and other event consumers read events after they are stored. **Event consumers** on the platform workspace lists each consumer with its status, how many events it is behind, the attempts and the last error, so a stuck one stands out:

![Event consumers list with status, events behind, attempts and last error per consumer; one consumer stopped by an error, one paused, the rest up to date](/screenshots/features/event-consumers/en/default-light/desktop.png)

The detail page shows the full error. **Restart** retries the failing event; the menu next to it skips that one event or pauses the consumer:

![Event consumer detail with the last error and the open menu offering Skip event and Pause](/screenshots/features/event-consumer-detail-menu/en/default-light/desktop.png)

Restart and Skip event show up only while the consumer is stopped by an error, and Skip event asks for confirmation: the skipped event is never applied by this consumer, so fix the cause and restart when you can. A paused consumer offers the action to resume it instead. The same operations exist on the command line as `kumiko consumer`.

The command runs in your app folder, with the same version as the server and with `DATABASE_URL` set. The server image does not include it. A [Solo](/en/platform/deploy-solo/) server opens no database port, so use the screen, or open one for the time you need it: add `ports: ["127.0.0.1:5432:5432"]` to the `db` service, run `docker compose up -d db` (the database restarts briefly), and open a tunnel from your machine:

```bash
ssh -L 5433:127.0.0.1:5432 user@your-vm
```

Then, in your app folder, with `DB_PASSWORD` from the server's `.env`:

```bash
DATABASE_URL="postgresql://app:DB_PASSWORD@127.0.0.1:5433/app" bunx kumiko consumer list
```

Remove the `ports` line afterwards and run `docker compose up -d db` again.

## Audit log

`audit` reads the event store as an audit log in the tenant workspace. Each row opens the event with its actor, time, stored payload and metadata:

![Audit event detail: event name, time, aggregate, actor, event ID, then the event payload and metadata as JSON](/screenshots/features/audit-log-detail/en/default-light/desktop.png)

## GDPR exports

`user-data-rights` gives users a privacy center to request their data. SystemAdmins see every export request with its status, request time and expiry under **GDPR exports**:

![GDPR exports list: one row per export request with user, status, request time, completion time and expiry](/screenshots/features/export-job-list/en/default-light/desktop.png)
