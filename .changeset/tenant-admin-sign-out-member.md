---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

The member list has an "End sessions" row action (`tenant:write:sign-out-member`) that ends all sessions of a member in the session tenant without removing them; personal API tokens stay valid.

<!-- kumiko-changes
feature: tenant
type: improvement
title: Tenant admins sign a member out everywhere
detail: tenant:write:sign-out-member ends all sessions of a member in the caller's session tenant only (also for SystemAdmins, there is no cross-tenant path); the member stays and signs in again, personal access tokens stay valid. Fails with 422 sessions_not_mounted when the sessions feature is not mounted. Same rank rules as remove-member (not oneself, not a member above the admin's rank; SystemAdmins skip only the rank check), without the last-admin check. The default members list shows it as a row action on active members for every app that mounts tenant; the handler is exposed to the assistant with risk "high".
-->
