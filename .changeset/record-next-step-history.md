---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Record pages can show a "next step" box, a history feed and a closed "all details" section; lists are calmer.

<!-- kumiko-changes
feature: framework
type: improvement
title: Next-step box, history feed and due dates on record pages and lists
detail: projectionDetail takes nextStep, related lists take display "history", fields sections take collapsed, list columns take display "due". Lists with five rows or fewer show no search field, the idle sort arrow appears on hover or focus, and a row menu holding only the automatic Edit of a clickable row is gone.
-->

Existing options: collapsed, iconByValue, nextStep, dueField, noteField, contact, phoneField and action replace nothing. No section option starts closed (hideOnNarrow and tabs hide differently); no option maps a select value of a row to an icon (select options carry no icon); no detail option draws a box with a headline, due date, note and call target (header, metrics and actions have no phone link or due pill), and nextStep with its fields is that one box, each field optional because a record may lack it.
