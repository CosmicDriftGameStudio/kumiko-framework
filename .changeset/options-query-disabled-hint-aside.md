---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
---

optionsQuery rows can be disabled, carry a hint and a card aside.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Disabled, hint and aside on optionsQuery rows
detail: A row of an `optionsQuery` result (select and multiSelect) takes `disabled?: boolean`, `hint?: string` and `aside?: string`, all ready text from the query (no i18n key, the server computed it). A disabled row is not choosable in the dropdown, the radio list and the radio card, and `hint` shows under its label like the description of a static availability hint (it replaces `description`). The value already stored stays choosable, and a disabled `default` row is not suggested. `aside` is the right-aligned text at the top of a radio card (e.g. a price); a select with `display: "radio"` whose rows carry an aside renders as cards, and the `radioVariant: "card"` select primitive takes `aside` per option too. The renderer only mirrors the rule: a write whose payload holds a disabled option is not stopped by it, the write handler has to refuse it.
-->
