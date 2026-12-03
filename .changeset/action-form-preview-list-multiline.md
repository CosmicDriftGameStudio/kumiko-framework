---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-renderer": patch
---

A column of an action-form preview list takes `multiline: true`, so free text wraps and `\n` starts a new line in the table and on the phone card.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Multiline option on action-form preview list columns
detail: ActionFormPreviewList columns accept multiline (true); the cell wraps instead of truncating and keeps line breaks, as on entity-list columns.
-->
