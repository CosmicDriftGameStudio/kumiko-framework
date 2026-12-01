---
"@cosmicdrift/kumiko-framework": minor
"@cosmicdrift/kumiko-types": minor
"@cosmicdrift/kumiko-feature-ast": minor
---

Payload rate-limit buckets can key on the caller IP too, query handlers take `additionalRateLimits`, and the boot validator rejects form, banner and detail options that never worked.

<!-- kumiko-changes
feature: framework
type: improvement
title: additionalRateLimits supports scope "ip" and works on query handlers
detail: A bucket entry with `scope: "ip"` keys on the payload field plus the caller IP (`trustedProxyHops` applies), so one address cannot exhaust a shared value bucket for everyone and a distributed guess against one value is still counted per source. Without a caller IP the bucket is skipped. Query handlers accept `additionalRateLimits` with the same entries as write handlers; the boot guard that requires a rate-limit store treats them like write handlers. The duplicate check is per payloadField and scope.
-->

<!-- kumiko-changes
feature: framework
type: breaking
title: Boot rejects typeToConfirm, confirm, banner and layout options that had no effect
detail: New boot errors for configurations that were silently ineffective. An actionForm `typeToConfirm.inputField` equal to `field`, naming a field the layout does not show or a non-text field is `action-form-preview/type-to-confirm-input-field-same` or `.../type-to-confirm-input-field-not-typeable`; a `bannerAction` without `bannerField` is `action-form-preview/banner-action-without-field`; whitespace-only strings count as blank. `confirmTitle` or `typeToConfirm` on a banner or steps action without `confirm` is rejected like on other actions, `typeToConfirm.field` of relatedList and projectionList row actions must exist in the query row, `stepList.subtitleField` must exist in the outputSchema, and a section `tabBadge` needs `layout.mode: "tabs"`. A bulk `ids` field piped through a transform before its `.max()` no longer counts as bounded. `entity-edit/cards-option-unsupported` is now `screen-kind/cards-option-unsupported` and also rejects `layout.sectionStyle` and section `width` on configEdit and actionForm.
migration: Boot names the screen and option. Remove the option, or fix it: point `typeToConfirm.inputField` at another visible text field, add `confirm` to the action, add `bannerField`, correct the field name, add `mode: "tabs"` to the layout, or bound the ids array before any transform.
affects: typeToConfirm, bannerAction, confirmTitle, subtitleField, tabBadge, sectionStyle
-->
