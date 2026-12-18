---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
---

The native start page and record pages follow the iPhone system look: stat groups are grouped rows, the status card is a grey "as of" line plus one status cell, "Zu-tun" lists are reminder rows with swipe and menu, a text panel with a sentence is a plan card, the offline notice is a grey line without a button, and a record's description is help in the bar.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Start page and record pages in the iPhone system look
detail: On iPhone the stat group is a grouped list (symbol, label, count on the right, chevron, red mark for urgent counts) and wide windows keep the tiles. The status card becomes the grey "as of" line under the large title plus a status cell when something needs attention. Offline shows as that grey line with a screen-reader retry action instead of a banner with a button. List panels in the card layout become reminder rows (tap opens the first action, the resolving button is a swipe action, the hold menu lists all). A text panel with a paragraph is a plan card that opens the long text in a sheet. A record's page description becomes a help button in the bar, a group description a footer under the group, and subtitle parts with a target navigation cells. `hideOnNarrow` accepts "native" to hide a panel in the app only, without a gap. Brand look, Android and web are unchanged.
migration: None. `hideOnNarrow: "native"` is a new value.
-->
