---
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-bundled-features": patch
---

Apps without workspaces keep administrative menu entries in a closed "Administration" group at the bottom of the menu.

Tests that click one of these entries have to open the group first.

<!-- kumiko-changes
feature: renderer
type: improvement
title: Administration entries grouped in apps without workspaces
detail: Audit, sessions, delivery, data-protection rules, cap and system-check entries and everything else with an `adminArea` are folded into one group once there are at least two of them. The members entry stays in the main menu (`menuGroup`). On phones the bottom bar keeps the own pages and gets one entry that opens the drawer. Apps with workspaces are unchanged.
-->
