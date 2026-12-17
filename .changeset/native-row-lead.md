---
"@cosmicdrift/kumiko-renderer": patch
---

A native list row now shows the card's "to do" sentence (a column with `hint` or `emphasis`) in its own line under the name, up to two lines, in the normal text color (the tone of the hint, if it has one, colors it in addition to the text), above the grey detail line. Before, the sentence was missing on the phone and the details were cut off ("sei..."). A row without a sentence looks as before.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native list rows show the "to do" sentence
detail: `NativeDataTable` rows draw the lead column of `cardColumnRoles` (`hint` or `emphasis`; `hint.narrowField` replaces the text like on the web card) as a line of its own under the title, `numberOfLines` 2, in the foreground color, with the hint's tone color if `hint.toneField` names one. The line takes the dimmed and struck-through look of the title and sits between title and details for screen readers. Empty sentences draw nothing. The leading image is still not drawn; the detail page is unchanged.
migration: None.
-->
