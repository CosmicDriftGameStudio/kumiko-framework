---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
---

An empty paged list shows only its empty state, without the "0 of 0" pager bar. The helpdesk hint no longer names the tenant.

<!-- kumiko-changes
feature: renderer
type: fix
title: Empty paged lists drop the "0 of 0" pager
detail: The pager of a server-paged list no longer renders when the query total is zero: there is no page to reach, and the empty block already says the list is empty. A page that comes back empty while the total is above zero keeps its pager, so the user can still page back.
-->

<!-- kumiko-changes
feature: helpdesk
type: fix
title: The helpdesk hint no longer names the tenant
detail: "We attach account, app version and browser automatically." The tenant was an internal term for customers.
-->
