---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-server-runtime": patch
"@cosmicdrift/kumiko-dev-server": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
---

A tenant admin can request a data export or an account deletion for a member of their tenant. Apps opt in to "Export data", "Restrict account" and "Delete account" in the /members row menu with `createTenantFeature({ memberRowActions: DATA_RIGHTS_MEMBER_ROW_ACTIONS })`; apps that get tenant through `includeBundled` pass `memberRowActions` to `runProdApp`, `runDevApp`, `runWorkerApp` or `composeFeatures` instead. Apps that want only admins to start these requests switch the member's own start off with `createUserDataRightsFeature({ selfService: false })` and `createUserProfileFeature({ accountDeletionRequest: false })`.

<!-- kumiko-changes
feature: user-data-rights
type: improvement
title: Tenant admins can request a data export or an account deletion for a member
detail: New write handlers `request-export-for-user` and `request-deletion-for-user` (payload `{ userId }`, roles `access.admin`, same reach check as `restrict-account`). The export job, its download link and its mail belong to the member, never to the admin; the admin is the actor (`createdBy`) of the `export-job.created` event. The deletion arms the same grace period and sends the member the same cancel mail as `request-deletion`, and appends a new `user-data-rights:event:deletion-requested-for-user` event (`userId`, `requestedBy`, `tenantId`, `gracePeriodEnd`, no personal data) that names the admin. Deletion is user-wide, so a member of several tenants is refused with the 422 `member_of_other_tenants`; the admin removes that member from the tenant instead. New opt-in option `selfService: false` on `createUserDataRightsFeature` drops the privacy-center screen and the member's own `request-export` / `request-deletion` and the anonymous `request-deletion-by-email` / `confirm-deletion-by-token`; cancel-deletion, the cancel-by-token link, export-status and the download stay. `createUserProfileFeature({ accountDeletionRequest: false })` hides the "Delete account" button and keeps "Cancel deletion".
-->
