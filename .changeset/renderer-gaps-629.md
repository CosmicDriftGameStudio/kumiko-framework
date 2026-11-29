---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

Renderer gaps from studio#629: `submit-prefilled-hidden-required` now counts drawer row actions with `params` as a source of the hidden required field, like navigate actions; translatable server hints, preview banner and submit lock, disabled toolbar actions, fact-label params, row params, copyable and chips columns, cap card sub-label, record-less dashboard header links and custom-panel visibleWhen.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Translatable hints, preview lock, disabled toolbar actions and more
detail: All additions are optional. RecordNotice, RecordStep and RecordProgressStep take `i18nKey` (and `textI18nKey`/`detailI18nKey`) plus `params`; the literal stays the fallback. ActionFormPreview takes `bannerField`, `submitDisabledField` and `submitDisabledReasonField`. ToolbarAction takes `disabled: true | { query, field, eq }` and `disabledReason`. ActionFormSuccessFact takes `labelParams`. A row action's `confirm` and `disabledReason` may be `{ key, params: { placeholder: "rowField" } }`; code that indexes a catalog with `action.confirm` now needs a `typeof === "string"` narrowing. List columns take `copyable: true` and the format `chips` for a string[]. cap-overview rows take `subLabel`. A dashboard takes `headerNavigation` (navigate actions without a record) and a custom panel takes `visibleWhen`; `billingPlansPanel({ visibleWhen })` passes it through. Fix: a projectionDetail without tabs now also hides sections whose `visibleWhen` is false (before, only tabs mode honoured it).
-->
