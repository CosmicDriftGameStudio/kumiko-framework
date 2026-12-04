---
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

Settings screens and lists, round two: more icons, a clearer save lock, per-field reset icon, a live letterhead preview, a secondary create button and a workspace note.

<!-- kumiko-changes
feature: renderer
type: improvement
title: configEdit tells why Save is locked, checks formats after leaving a field, shows a live preview
detail: A locked Save shows "1 field to check" or "N fields to check", counting every invalid changed field including ones not left yet. Format and bounds errors appear once the field is left and then follow the typing. The per-field reset link became a small undo icon button with aria-label and title. ConfigMask.preview (ConfigEditScreenDefinition.preview) draws a card beside the form from the live, unsaved values (below it on narrow screens); lines without values drop out. RenderEdit takes sidebarContent for this. The company details screen uses it as a letterhead preview. German reset text is now "Auf Vorgabe zurücksetzen".
-->

<!-- kumiko-changes
feature: renderer
type: improvement
title: Icons inbox, wrench and target, createVariant on entityList, WorkspaceDefinition.note
detail: NavIconKey gains inbox, wrench and target (receipt already existed). entityList takes createVariant "primary" | "secondary" for the header create button, so another header action can be the main button. WorkspaceDefinition.note { label, roles } shows a muted hint below the nav for users with one of the roles.
-->
