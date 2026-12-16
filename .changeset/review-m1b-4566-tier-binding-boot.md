---
"@cosmicdrift/kumiko-bundled-features": patch
---

When tier-engine has tenant restrictions, cap-overview now refuses to boot without `tierBinding`, because the shown limits would ignore the tier. tier-engine exports tierTenantRestrictionsFromFeature for this check.

<!-- kumiko-changes
feature: cap-overview
type: fix
title: Tier restrictions without a tier binding fail boot
detail: When tier-engine has tenant restrictions, cap-overview now refuses to boot without `tierBinding`, because the shown limits would ignore the tier. tier-engine exports tierTenantRestrictionsFromFeature for this check.
affects: tierBinding, cap-overview/tier-binding-missing
migration: none
-->
