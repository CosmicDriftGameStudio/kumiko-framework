---
"@cosmicdrift/kumiko-bundled-features": patch
---

The audit log screens filter by acting person and by object.

<!-- kumiko-changes
feature: audit
type: improvement
title: Audit log facets for person and object
detail: audit:query:list and list-all-tenants accept filters on createdBy (user ids) and aggregateType, both still bound to the caller's tenant. The audit screens show a Person and an Object facet; createAuditFeature({ objectFacetOptions }) adds the app's own entity types to the Object facet.
-->
