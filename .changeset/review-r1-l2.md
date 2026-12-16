---
"@cosmicdrift/kumiko-bundled-features": patch
---

Lifecycle mails: step ids may not start with `announcement:` (reserved for announcements), members without a user row no longer get a mail or a delivery log row, an empty step and announcement list returns early, and announcements go only to tenants that stay active for the whole window. `tenantHasPushDevices(db)` now takes only the tenant db handle and answers for that handle's tenant (the former `tenantId` argument was ignored by tenant-scoped reads). `createExpoPushTransport` accepts `accessToken` for projects with Expo enhanced push security. The FCM transport drops reserved `data` keys with a warning and releases the response body of a 401 before the retry. The notes author lookup no longer swallows database errors. The termination and withdrawal page hides the variant that is not selected without relying on `:has()`.
