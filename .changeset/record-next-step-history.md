---
"@cosmicdrift/kumiko-document-designer": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Record pages can show a "next step" box, a history feed and a closed "all details" section; lists are calmer.

Multiline table columns get the free width, the "used by" list in the document designer shows short names in full, and the sections of a single page without a record use normal headings.

<!-- kumiko-changes
feature: framework
type: improvement
title: Next-step box, history feed and due dates on record pages and lists
detail: projectionDetail takes nextStep, related lists take display "history", fields sections take collapsed, list columns take display "due". Lists with five rows or fewer show no search field, the idle sort arrow appears on hover or focus, and a row menu holding only the automatic Edit of a clickable row is gone when the opened page offers editing itself.
-->

<!-- kumiko-changes
feature: framework
type: improvement
title: Record pages on phones keep the main action within thumb reach
detail: On phones the primary header action of a record page is a wide button at the bottom edge, the record is named once in the shell bar, and the phone number and contact action of the next-step box are two buttons side by side. A history feed never sits in a card and has a small muted heading. With a bottom menu bar, sticky footers stand above it and an arrow before the record name leads back to the list; the phone number never wraps. A history feed and phone dashboard lists align flush with their headings, folded history text skips blank lines, drawers use the content surface on phones too, and the actions of a closed section sit in its title row once it is open. Opening a section scrolls it into view.
-->

Existing options: collapsed, iconByValue, nextStep, dueField, noteField, contact, phoneField and action replace nothing. No section option starts closed (hideOnNarrow and tabs hide differently); no option maps a select value of a row to an icon (select options carry no icon); no detail option draws a box with a headline, due date, note and call target (header, metrics and actions have no phone link or due pill), and nextStep with its fields is that one box, each field optional because a record may lack it.
