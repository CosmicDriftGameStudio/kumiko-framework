---
"@cosmicdrift/kumiko-bundled-features": patch
---

The inactivity warning mail no longer shows `gdpr.mail.greeting` and `gdpr.mail.appNameDefault` as raw text in an app that mounts `tenant-inactivity` without `user-data-rights`.

<!-- kumiko-changes
feature: tenant-inactivity
type: fix
title: Inactivity mail keeps its greeting without user-data-rights
detail: The warning mail borrows its greeting and its fallback app name from texts that only user-data-rights registered. Without that feature the mail opened with the raw key, and without the appName option the subject did too. Both features now register the shared texts themselves.
migration: None.
-->
