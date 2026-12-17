---
"@cosmicdrift/kumiko-renderer": minor
---

A drawer now opens with focus on the panel instead of its first button, so pressing Enter right after opening no longer triggers the first action. The next Tab reaches the first control. Pass `initialFocus="first"` to get the previous behaviour back.

<!-- kumiko-changes
feature: renderer
type: breaking
title: Drawer opens with focus on the panel
detail: The Drawer used to focus the first focusable element on open. When that was a consequential action, a reflexive Enter ran it. Focus now starts on the panel container, as the WAI-ARIA dialog pattern advises; the focus trap is unchanged. The new `initialFocus` option (`"container"` default, `"first"`) restores the old behaviour.
affects: Drawer
migration: Drawers that relied on the first control being focused on open add `initialFocus="first"`.
-->
