---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

New optional screen options for actionForm previews, confirmations, step lists and banners. Every option defaults to today's behaviour; the only visible change is the warning icon on warn, bad and critical record banners.

- actionForm: `typeToConfirm` (fixed text or `{ field, inputField? }`) locks the submit until the text is typed, with `inputField` into an existing text field instead of an extra input; a field's `markRequired: true` draws the asterisk without the required gate; reference values in `fieldDescriptions` placeholders show their display label.
- actionForm preview: banners take `title`/`titleI18nKey`; `bannerAction` adds a link to a `bannerField` banner that sets `showAction: true` (boot checks the target screen); `assistField` honours `tone`; `lockedWhileIncomplete` locks the submit while required fields are empty, with a reason panel or as `true` without one; the list takes `emptyText` and `showHeader: false`; `display: "list"` accepts a third column as a type prefix.
- Lists and records: `confirmTitle` (text, or `{ key, params }` from the row like `confirm`) on row, toolbar, bulk and record actions; `headingFields` on the toolbar drawer; `inMenu: true` keeps the row click action in the row menu; column `concealed: true` shows a lock.
- projectionDetail: `summary.placement: "after-metrics"`, step list `subtitle`/`subtitleField`, section `tabBadge`, steps `disabledReasonVisible`.
- cap-overview: `CapSpec.tierLabels` passes the tier's display name as `{tierLabel}` in `subLabelParams`.

<!-- kumiko-changes
feature: renderer
type: improvement
title: New optional screen options for actionForm previews, confirmations, step lists and banners
detail: actionForm knows typeToConfirm, the required asterisk without the required gate, banners with title and action, and preview lists without header row or empty text. projectionDetail knows the AI hint below the metrics, step list subtitles, text badges on tabs and the warning icon on warning banners. Lists take confirmTitle, inMenu: true and concealed columns.
-->

<!-- kumiko-changes
feature: cap-overview
type: improvement
title: Tier display names in caps usage
detail: A cap spec takes tierLabels; caps:usage passes the tier's display name as {tierLabel} next to {tier} in subLabelParams.
-->
