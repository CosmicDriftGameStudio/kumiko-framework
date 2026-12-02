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

<!-- kumiko-changes
feature: renderer
type: improvement
title: Banner with an icon gets a colored bar for ok and error, and stays one row beside its text
detail: An ok or error Banner that carries an icon now shows the same left bar as the primary one, so info, success and error notices share one build and only the color changes. A primary Banner without actions keeps its icon beside the text on phones instead of stacking it above. Banner text wraps with text-wrap pretty.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Banner aligns its icon and actions to the first text line
detail: Every Banner now aligns its content to the top instead of the vertical center, so the icon sits on the first line of multi-line text. Action buttons beside one-line text sit at the top of the banner as well. This applies to all banners, not only the auth notices.
-->
