---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-framework": patch
---

Review fixes: termination pages share the configured address form and switch heading with the chosen declaration type, cancelling a tenant's subscription takes the termination lock, the toast viewport only clears a sticky footer or pagination when one is on the page, unreadable native money and date text no longer keeps the previous value, and `CONFIG_EDIT_ENTITY` is exported.

<!-- kumiko-changes
feature: billing-foundation
type: fix
title: Termination pages follow the configured address form
detail: `createContractTerminationRoutes()` without an `addressForm` option now uses `consumerProtection.addressForm` of billing-foundation, so the public pages and the receipt mail address the customer the same way. The route option still overrides it.
-->

<!-- kumiko-changes
feature: billing-foundation
type: fix
title: Termination form heading matches the chosen declaration type
detail: The public termination form renders the termination and the withdrawal heading and lead and shows the one that matches the checked declaration type, without JavaScript. Before, a visitor who came through the withdrawal link and switched to termination still read "withdraw your contract".
-->

<!-- kumiko-changes
feature: billing-foundation
type: fix
title: cancelSubscriptionForTenant waits for the termination lock
detail: `cancelSubscriptionForTenant` reads the subscription and cancels it at the provider under the same per-tenant advisory lock as the contract termination flow, so the two no longer both cancel the same subscription.
-->

<!-- kumiko-changes
feature: renderer
type: fix
title: Toast viewport clears the sticky footer only when there is one
detail: The desktop toast viewport offsets by the new CSS variable `--shell-footer-height` (0px by default, the footer row height while a pinned form footer or pinned list pagination is on the page) instead of a fixed `bottom-16`.
-->

<!-- kumiko-changes
feature: renderer
type: fix
title: Unreadable native money and date text clears the value
detail: The native money input and the typed date input report an empty value while the text cannot be read, instead of keeping the last valid value, so a save does not send an amount or date the field no longer shows.
-->

<!-- kumiko-changes
feature: framework
type: improvement
title: CONFIG_EDIT_ENTITY is exported
detail: `CONFIG_EDIT_ENTITY` is exported from `@cosmicdrift/kumiko-framework/engine` and, for browser code, from `@cosmicdrift/kumiko-framework/ui-types`, so translation keys of config-edit fields can be built without a copied constant.
-->
