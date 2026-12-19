---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-server-runtime": patch
---

Notification settings no longer offer switches that never had an effect, delivery can be limited per hour with one line, and a job's own notify hands its mail to the delivery queue.

<!-- kumiko-changes
feature: delivery
type: improvement
title: No switch for mails that ignore settings, hourly delivery limit, notify in jobs
detail: A notification catalog entry takes `audience: "address"` for a mail that goes to an address without an account (settings are never asked, so the pages "Notifications" and "Team notifications" show no row for it, and setting a choice for such a category is refused like an unknown one) or `audience: "operator"` for a mail only SystemAdmins receive (only they see its switch). Mixed categories show what their visible entries allow. Marked in the bundled features: helpdesk `confirmation`, `acknowledgement`, `reply` and waitlist `confirmation`, `admin-notice` as address, helpdesk `new-request` as operator. `runProdApp` and `runWorkerApp` take `deliveryMaxPerHour` (positive whole number, per channel and administration, needs Redis, boot fails otherwise); sends to a bare address count against it, security mails and the app entry never do. A notify built inside a job with `ctx.services._notifyFactory(user, tenantId)` now defaults to the job's own runner, so the mail is no longer stored without a delivery job. `@cosmicdrift/kumiko-framework/db` now exports the calendar-day column `plainDate`, so a table of an app can declare one.
migration: None. Apps that mark their own address-only notifications with `audience: "address"` lose the switch for them.
-->
