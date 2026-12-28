---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-renderer": patch
---

A list in the side column of a dashboard shows cards instead of a cut-off table, a history folds only what does not fit, and the token list shows expiry and last use on a phone.

<!-- kumiko-changes
feature: helpdesk
type: improvement
title: The report page shows date and status of every report
detail: A list screen embedded in a dashboard column under 480 pixels draws cards, so no column is cut off. Entries of a section with display "history" show six lines instead of three, the toggle appears on the web only when text is really cut off, and the icon column is left out when no entry has an icon. The report form is headed "New report". The in-app note about a reply opens the report. A card title of a column with multiline: true wraps to two lines.
-->

<!-- kumiko-changes
feature: personal-access-tokens
type: improvement
title: The token list on a phone shows when a token expires and when it was last used
detail: The columns "Expires" and "Last used" were hidden below 640 pixels. They now share one line on the card, the status is a coloured badge, and the token prefix is left out there.
-->
