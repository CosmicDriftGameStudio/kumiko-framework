---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
---

Disabled actions show their reason everywhere; banners, drawer values and tiles use the full layout.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Disabled actions show their reason everywhere; banners, drawer values and tiles use the full layout
detail: A disabled menu, step, banner or guidance action prints its disabledReason under the button, so touch users read it without hover; a disabled page-header action shows it as a tooltip. The preview banner sits above the preview, metric tiles run full width, and a cards screen with tabs no longer repeats the tab label as the first card title. A stored secret shows a lock. New optional options: EditStepListSection.placement "above-tabs" draws the step list above the tab strip, ListEmptyStateSpec.tip and .icon add a hint box to an empty list, and a danger action in inlineActions stays a button instead of moving into the overflow menu. The steps option disabledReasonVisible now has no effect, the reason is always visible.
-->
