---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
---

Optional schema hints that a renderer without a web layout needs: an icon per select option, the title and time column of a list card, the intent of an action, a home nav entry and an icon key on a dashboard stat.

<!-- kumiko-changes
feature: framework
type: improvement
title: Optional hints optionIcons, cardTitle, cardTime, intent, home and iconKey
detail: optionIcons sits next to optionTones on a select field and reaches the client schema. cardTitle and cardTime mark the title and time column of a list card; cardTitle also sets the title of the web card. intent (create, complete, destructive, neutral) names what an action does, with resolveActionIntent deriving a default from style and id. home marks the nav entry a client opens first, resolved by resolveHomeScreenQn. iconKey gives a dashboard stat an icon that survives the schema. ui-tone maps the three tone vocabularies to one set. Boot rules reject unknown icons, duplicate card roles, an unknown intent and a home entry without a screen. All hints are optional, existing apps are unchanged.
-->
