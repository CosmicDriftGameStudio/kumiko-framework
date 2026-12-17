---
"@cosmicdrift/kumiko-renderer": patch
---

Native dashboard list rows show the title column as heading, badges with their tone and tappable actions.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Native dashboard list rows draw title, badges and actions like the web card
detail: The title comes from the `cardTitle` column, else on a phone `narrow.titleField`, else the first column that is neither badge nor button nor link column (`linkScreenField`), on up to two lines and not repeated below. Badge columns show as tinted badges, button and `linkScreenField` columns as tappable text actions at least 44 pt high; an action without a resolvable screen or text is left out. The hint's detail line shows muted, `narrow.limit` applies on a phone (a tablet shows every row), and the section heading's icon sits on the text's line.
migration: None.
-->
