---
"@cosmicdrift/kumiko-guards": patch
---

The bundled license exceptions now cover mollie-api-typescript.

<!-- kumiko-changes
feature: guards
type: fix
title: Bundled license exception for mollie-api-typescript
detail: mollie-api-typescript, which kumiko-bundled-features pulls in, has no license field in its package.json; the shipped LICENSE.md is BSD 2-Clause. The license guard now accepts it through the bundled exceptions, so a repo-local exception for it can be deleted.
-->
