---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
---

Dashboard screen panels can carry a status badge, writeHandler row actions announce a success toast, and secretMint screens can render a secondary submit button.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Status badge on screen panels, success toast on row actions, secondary secretMint button
detail: DashboardScreenPanel.statusBadge ({ label, tone }) shows a badge beside the heading of a chromeless screen panel. A writeHandler row action with successMessage shows that translated text as a success toast after the write succeeded. SecretMintScreenDefinition.submitStyle "secondary" renders the first submit button as an outline button, for a quiet action such as turning something off.
-->
