---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
---

List and stat-group dashboard panels take `iconKey`, a neutral icon key.

<!-- kumiko-changes
feature: types
type: improvement
title: iconKey on list and stat-group panels
detail: DashboardListPanel and DashboardStatGroupPanel accept iconKey (NavIconKey), used when icon is not set.
-->

<!-- kumiko-changes
feature: framework
type: improvement
title: Boot rule dashboard/stat-icon-key-invalid covers list and stat-group panels
detail: An iconKey that is not in NAV_ICON_KEYS fails boot on a list and a stat-group panel, as on a stat.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Panel icon from iconKey
detail: The web list panel and stat-group strip draw iconKey where they draw icon; a native shell draws it left of the panel heading.
-->
