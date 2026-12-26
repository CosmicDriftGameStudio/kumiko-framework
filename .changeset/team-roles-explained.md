---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

The team screens show people and say what a role allows.

- The list and the role panel are titled with the person's name, or the email address when there is none; the user id is no longer shown.
- Inviting and changing a role show each built-in role with one sentence. Apps can override `tenant.members.roleHint.<Role>`.
- "Edit roles" opens in a panel over the list.
- A member can be removed from the team from the list; the existing handler rules apply (not yourself, not the last tenant admin).
- The errors for removing or demoting the last tenant admin now have a text.

<!-- kumiko-changes
feature: tenant
type: improvement
title: Team list shows names, roles are explained, members can be removed
detail: team:list rows additionally carry name and secondaryEmail.
-->
