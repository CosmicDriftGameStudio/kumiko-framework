---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
---

In-app notifications render per recipient language and can open a filtered list.

<!-- kumiko-changes
feature: delivery
type: improvement
title: notification templates render in the recipient's language
detail: A `templates` function may take a second parameter `{ locale, t }`. The locale comes from `user.locale`, then the `locale` of `notify`, the tenant setting, the new delivery option `defaultLocale`, then `en`; `t` translates app keys declared with `r.translations`. Templates with one parameter behave as before.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: notification targets and navigate row actions can open a list filtered
detail: `InAppNotificationTarget` and the `navigate` row action take an optional `filter` (`{ field, value, label? }`; a row action may use `valueField` and `labelField`). The target list opens with that filter set, visible and removable; an undeclared field is ignored. A navigate row action may open a screen of another feature by its qualified id. A projectionList facet of the new type `param` is a query parameter without options: it is sent as its own query key and shown as one removable chip with the text the target gave. `inAppTarget(screenId, entityId?, filter?)` builds the target.
-->
