---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

The member list has a "Sign out everywhere" row action (`tenant:write:sign-out-member`) that ends all sessions of a member in the admin's tenant without removing them.

<!-- kumiko-changes
feature: tenant
type: feature
title: Tenant admins sign a member out everywhere
detail: tenant:write:sign-out-member ends all sessions of a member of the admin's own tenant; the member stays and signs in again, personal access tokens stay valid. Same access rules as remove-member (own tenant only, not oneself, not a member above the admin's rank), without the last-admin check. The default members list shows it as a row action on active members for every app that mounts tenant; the handler is exposed to the assistant with risk "high".
-->
