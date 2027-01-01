---
"@cosmicdrift/kumiko-bundled-features": patch
---

With `tenant-lifecycle` mounted, the app start logs one warning naming every tenant-bound entity that has no `EXT_TENANT_DATA` destroy hook, whose rows would therefore survive the destruction of their tenant.

<!-- kumiko-changes
feature: tenant-lifecycle
type: improvement
title: Warning at start about rows a tenant destroy leaves behind
detail: The start now names every entity without a tenant destroy hook. Register a destroy hook for it, or a documented no-op if its rows may outlive the tenant.
-->
