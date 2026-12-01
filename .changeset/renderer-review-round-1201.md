---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
---

Renderer review fixes: card sections, action form previews, return-to carries, header overflow, tabs, and the new `useKeyDown` and `useDebouncedWrite` hooks.

<!-- kumiko-changes
feature: renderer
type: fix
title: Card sections, previews, carried input, overflow menu and tab focus behave as declared
detail: With `sectionStyle: "cards"` the card header keeps a section's `icon` and `titleOnNarrow: false`, a phone-hidden section no longer breaks a half-width pair, typed input in a half writeForm survives a reload that hides an earlier section, and a photo grid card is padded. A relatedList accepts `testId`; with `rowActionsWhen` a drawer row click is locked like the row actions while a navigate click stays open. actionForm previews ignore hidden, read-only and write-excluded required fields, show `emptyText` under facts, show a layout badge next to a `markRequired` star and honour `hideRequiredMarker`; reference help texts resolve the label through `optionsQuery`; a bulk action takes a plain string `confirmTitle` and falls back to its label for a `{ key, params }` title. A carried input is kept per host along a returnTo chain and does not ask on a tab switch. The header overflow menu shows a disabled reason only for disabled items and keeps it readable, tab focus draws a visible outline in forced-colors mode, the tab indicator follows changed tab content, and a related list queries once after a row write when the host reloads it. New `useKeyDown` (web) and `useDebouncedWrite` hooks; `SidebarPanel` draws no drag handle when `minWidth` equals `maxWidth`. `EditorWorkbench` hides its save bar when `save` is left out; a read-only textarea looks like a read-only input.
-->
