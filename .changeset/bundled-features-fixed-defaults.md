---
"@cosmicdrift/kumiko-bundled-features": minor
---

Seven settings of the bundled features that no known app sets are gone; what was their default now always applies.

<!-- kumiko-changes
feature: admin-shell
type: breaking
title: The admin shell workspaces always have the ids tenant-admin and platform
affects: workspaceIds
migration: `workspaceIds`: remove the option. For other ids set `registerWorkspaces: false` and register your own workspaces with `collectAdminArea: "tenant"` and `"platform"`.
-->

<!-- kumiko-changes
feature: documents
type: breaking
title: A document counts as expiring in the 30 days before its expiry date
affects: expiringWithinDays, boot rule documents/negative-expiring-within-days
migration: `expiringWithinDays`: remove the option. The boot rule `documents/negative-expiring-within-days` is gone with it.
-->

<!-- kumiko-changes
feature: folders
type: breaking
title: Filed entries in the folder manager always show the file icon
affects: FolderFiling.leafIcon
migration: `leafIcon`: remove it from the `filing` prop.
-->

<!-- kumiko-changes
feature: inbound-mail-foundation
type: breaking
title: The mailbox connect route is always /api/inbound-mail/connect
affects: connectPath, oauthReconnectUrl
migration: `connectPath`: remove the option from `createInboundMailConnectRoutes` and `inboundMailFoundationClient`, and point own links at `INBOUND_MAIL_CONNECT_PATH`. `oauthReconnectUrl` takes only the mailbox row, without the path in front. `callbackPath` stays.
-->

<!-- kumiko-changes
feature: jobs
type: breaking
title: A job run stuck at running is marked failed after 24 hours
affects: staleRunTimeoutHours
migration: `staleRunTimeoutHours`: remove the option. Split a job that runs longer than 24 hours into smaller ones. `retentionDays` stays.
-->

<!-- kumiko-changes
feature: legal-pages
type: breaking
title: The legal pages layout takes its styles only through css
affects: createLegalPagesLayout, stylesheetHrefs
migration: `stylesheetHrefs`: remove the option and pass the stylesheet text as `css`. A `wrapLayout` of your own can still link files.
-->

<!-- kumiko-changes
feature: managed-pages
type: breaking
title: A managed page opened without lang is served in English
affects: defaultLang
migration: `defaultLang`: remove the option. Link pages in other languages with `?lang=`, for example `/p/imprint?lang=de`.
-->
