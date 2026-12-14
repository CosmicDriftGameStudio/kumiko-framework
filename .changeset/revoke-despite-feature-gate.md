---
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-types": patch
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-testing": patch
---

Removing a member no longer fails in a tenant whose tier excludes personal-access-tokens. A write handler can declare `runsWhenFeatureOff: true` (boot requires `dispatchOnly: true` with it), and the feature-toggle gate then lets it run for a tenant without the feature. `personal-access-tokens:write:revoke-for-user` sets it, so `remove-member` and the auth-mfa admin reset still revoke the member's tokens, including tokens minted before the feature was switched off. `expectRoleRestrictedHandlersDenyForeignRole` accepts 403 `feature_disabled` as a refusal and returns those handlers in `featureDisabledHandlers`, because their role check did not run.

<!-- kumiko-changes
feature: personal-access-tokens
type: fix
title: Removing a member works in tenants without the tokens feature
detail: `tenant:write:remove-member` failed with `feature_disabled` for tenants whose tier excludes personal-access-tokens. The new handler option `runsWhenFeatureOff` (only together with `dispatchOnly`) lets a revocation handler pass the feature gate; role and access checks stay.
migration: None.
-->

<!-- kumiko-changes
feature: testing
type: improvement
title: The access contract helper reports handlers whose feature is off
detail: `expectRoleRestrictedHandlersDenyForeignRole` accepts 403 `feature_disabled` as a refusal but does not count such a handler as checked, since its role rule never ran. The result has a new field `featureDisabledHandlers`, and `minimumHandlerCount` only counts handlers whose role check actually ran. Affects `expectRoleRestrictedHandlersDenyForeignRole`.
migration: Callers that compare the result with an exact `toEqual` add `featureDisabledHandlers`. A run in which handlers of a switched-off feature used to count towards `minimumHandlerCount` now needs the feature on for the probe's tenant (effectiveFeatures) or a lower minimum.
-->
