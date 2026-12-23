---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

Options that several screen types share (`nav`, `access`, `visibleWhen`, `fallback`, `fillHeight`, an action's gates and confirm texts) are declared in shared types and composed. Row, record and toolbar actions build their label, icon and confirm dialog through one set of parts. The way screens are written does not change.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Screen and action types are composed from shared parts
detail: `ScreenFrame`, `ScreenFillHeight`, `ActionFace`, `RecordAction`, `ListHeaderAction` and `ActionConfirm` hold most of the options that used to be repeated per screen and action type. The option names, their values and the behaviour stay as they were.
migration: None.
-->
