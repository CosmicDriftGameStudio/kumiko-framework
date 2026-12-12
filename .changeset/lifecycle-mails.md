---
"@cosmicdrift/kumiko-bundled-features": patch
---

New lifecycle-mails feature: an automatic mail series by tenant age that sends the owners the newest due step and skips older ones.

<!-- kumiko-changes
feature: lifecycle-mails
type: improvement
title: Mail series by tenant age, newest due step only
detail: createLifecycleMailsFeature({ steps, stopWhen, startDate, data, ownerRoles }) (requires tenant, tenant-lifecycle, user and delivery) mails each owner of an active tenant, over email only and in the owner's own locale, the newest step due for that owner by tenant age; older due steps are marked skipped so a pause causes no burst, tenants created before startDate get nothing, and the state is kept per recipient so a transient failure retries only that owner and nobody gets a mail twice. data returns per-tenant template values such as links and replyTo. Marketing steps rely on requiresOptIn in delivery: consent must exist before the run that makes the step due, a step skipped for lack of consent is not sent later.
-->
