---
"@cosmicdrift/kumiko-bundled-features": minor
---

The member list shows translated status and role names on every app, without `tenantClient()` registering cell components.

<!-- kumiko-changes
feature: tenant
type: breaking
title: The member list needs no client cell components; `MemberStatusCell` and `MemberRolesCell` are removed
detail: The status and role columns are declared with `enumOption`, so they read as words also in apps that never registered the cells. `MemberStatusCell`, `MemberRolesCell` (`/tenant/web`) and `MEMBER_STATUS_CELL_COMPONENT`, `MEMBER_ROLES_CELL_COMPONENT` (`/tenant/constants`) are gone.
affects: MemberStatusCell, MemberRolesCell, MEMBER_STATUS_CELL_COMPONENT, MEMBER_ROLES_CELL_COMPONENT
migration: Remove the import. For the same look in a list of your own, declare the column with `renderer: { format: "enumOption", keyPrefix: "tenant.members.filter.status.option.", tones: { active: "ok", pending: "neutral" } }`.
-->
