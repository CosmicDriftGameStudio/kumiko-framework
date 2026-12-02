---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

Locked buttons in the shell header look and sit like any other button again: their reason shows once as a muted line under the header (same sentence once, different reasons one under the other) instead of stacking under each button. An empty list no longer shows an "0 entries" count under its empty state. The upload size hint reads "10 MB" instead of "10MB". The helpdesk form is titled "Contact support" instead of "Report a problem", since it also carries wishes and add-on requests. The threshold label of a dashboard line chart sits on the left, away from the newest values.

<!-- kumiko-changes
feature: renderer
type: fix
title: Locked header buttons keep the header line, reasons show once under it; empty lists drop the 0-count line
detail: A locked header action rendered its reason under the button and pushed the shell header out of line. The button now renders like any locked button (tooltip and screen-reader text unchanged) and the reasons stand once, deduplicated, in a text-xs muted line under the header; form action rows and the overflow menu are unchanged. A list that shows its empty state no longer renders the "0 entries" footer below it. The dropzone size hint spaces number and unit ("10 MB"). The threshold label of a timeseries panel is left-aligned so it does not cover the newest values.
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: ActionFormPreview submitStyleField lets the preview query set the submit button look
detail: A flat result field holding "primary" or "danger" wins over the screen's `submitStyle`. A failed or incomplete preview, a missing field or any other value falls back to `submitStyle`. Why: only the preview query knows whether the action is risky.
-->
