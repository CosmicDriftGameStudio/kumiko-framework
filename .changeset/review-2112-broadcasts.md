---
"@cosmicdrift/kumiko-bundled-features": patch
---

Broadcasts: operator notifications reach SystemAdmins in every tenant, mails that failed for other reasons than a provider report are sent again on resume, the list and the recipients are paged, and the detail page shows who continued a broadcast.

<!-- kumiko-changes
feature: broadcasts
type: fix
title: Operator notifications, resume after provider outages, paging, who continued
detail: Approval requests and rejections are filed once per operator, in the tenant of their oldest active membership (system tenant without one), so the plain inbox shows them; an operator signed in to another of their tenants sees them only with acrossMemberships. Only provider feedback counts as a returned mail. The probe mail keeps no proof. Recipients and list are paged. New handlers broadcasts:write:notify-operators and notify-tenant-operators (system only) and notification broadcasts:notify:probe. Recipients are written in one batch and lists use a real offset. A tenant at the hourly mail limit is tried again an hour later instead of every minute. The broadcast jobs run behind delivery.send.
migration: New nullable column resumed_by_user_id on the broadcasts table and a new nullable column held_until on store_broadcast_recipients; both come with the app's next generated migration and are compatible with a rolling deploy.
-->
