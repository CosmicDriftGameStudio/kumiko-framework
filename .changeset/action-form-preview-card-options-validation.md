---
"@cosmicdrift/kumiko-framework": patch
---

Boot validation rejects hideZeroOnCard on non-number columns and emphasize or hideZeroOnCard on the card title column of an actionForm preview list.

<!-- kumiko-changes
feature: framework
type: improvement
title: Boot rejects preview card options that have no effect
detail: actionForm preview list columns: hideZeroOnCard needs type number or money (rule action-form-preview/hide-zero-on-card-type), and emphasize or hideZeroOnCard on the column that becomes the phone card title is rejected (action-form-preview/card-title-option).
-->
