---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
---

optionsQuery rows can be disabled, carry a hint and a card aside.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Disabled, hint and aside on optionsQuery rows
detail: A row of an `optionsQuery` result takes `disabled?: boolean` and `hint?: string` (select and multiSelect) and `aside?: string` (select only), all ready text from the query (no i18n key, the server computed it). A disabled row is not choosable in the dropdown, the radio list, the radio card and the checkbox list, and `hint` shows under its label like the description of a static availability hint (it replaces `description`). The value already stored stays choosable, and a disabled `default` row is not suggested. `aside` is the right-aligned text at the top of a radio card (e.g. a price) and only shows on a select with `display: "radio"` and `radioVariant: "card"`; multiSelect has no place for it. The renderer only mirrors the rule: a write whose payload holds a disabled option is not stopped by it, the write handler has to refuse it.
-->
