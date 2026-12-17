---
"@cosmicdrift/kumiko-framework": patch
---

The cross-tenant projection parity tests now empty the read table before the rebuild, and `check:dist` typechecks the published React Native declarations without `skipLibCheck`.

<!-- kumiko-changes
feature: framework
type: fix
title: Cross-tenant parity tests fail when a rebuild writes nothing
detail: Test-only. The parity checks empty the read table before the rebuild, so a rebuild that writes nothing turns red. Additionally, check:dist typechecks the published React Native declarations without skipLibCheck.
-->
