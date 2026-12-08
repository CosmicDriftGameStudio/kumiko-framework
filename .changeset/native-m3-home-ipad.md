---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Native start page with the home dashboard, iPad sidebar following the system apps, plus menu with every create action.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native start page and iPad sidebar
detail: The native shell opens on the nav marked `home`: a status card from the first stat group, the tiles, list panels and further stat groups. On the iPad the menu becomes the system sidebar (search row and plus menu in the list, rows on the glass surface, the open page marked as a pill), the detail column shows lists as an inset card. The plus menu holds every create screen and header-promoted create action the user may run, grouped by menu section.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Counted narrow labels on dashboard tiles
detail: A stat's `narrowLabel` may be a plural entry with `{count}`; the native status card and the narrow web strip render it with the value ("1 incident open", "2 incidents open").
-->

<!-- kumiko-changes
feature: framework
type: fix
title: Plural forms without Intl.PluralRules
detail: Where Intl lacks PluralRules (Hermes on iOS), a count of exactly 1 picks the `one` form instead of always `other`.
-->

<!-- kumiko-changes
feature: admin-shell
type: improvement
title: Tenant KPI group reusable in app dashboards
detail: `tenantKpiGroup(metrics, { id, label })` and `OVERVIEW_TIME_RANGE` are exported from `@cosmicdrift/kumiko-bundled-features/admin-shell`, so an app can show the operations figures inside its own overview and switch the bundled overview off.
-->
