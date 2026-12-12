---
"@cosmicdrift/kumiko-renderer": patch
---

The native app now reports timeline screens and dropped export and download toolbar actions as gaps, and shows the screen titles in Account and Security.

<!-- kumiko-changes
feature: renderer
type: fix
title: Native gap reports for timeline and list export, screen titles in dashboard rows
detail: The native app reports "timeline screen", "Toolbar export" and "Toolbar download" in the development footer instead of dropping them silently, and reports "EmptyState icon" only when an icon is set. A dashboard screen panel without a label shows the screen's own title like the web (Account and Security no longer lists raw screen ids), and a native hint note keeps the page margin.
-->
