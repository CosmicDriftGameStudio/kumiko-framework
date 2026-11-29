---
"@cosmicdrift/kumiko-guards": patch
"@cosmicdrift/kumiko-framework": patch
---

The bundled picomatch security exception is gone because GitHub withdrew the advisory. The license scan now reads only the repo's own install plus a parent workspace that lists the repo as a member, and it reads Bun's isolated store under `node_modules/.bun`. The biome app preset turns `noConsole` off for seeds, videos and the screenshot and video Playwright configs.

<!-- kumiko-changes
feature: guards
type: fix
title: License scan reads the repo's own install and Bun's isolated store
detail: The license guard no longer picks up packages from the node_modules of unrelated parent directories, only from the repo, its workspace members and a parent workspace that lists the repo. It now also reads node_modules/.bun, so apps installed with Bun's isolated linker are scanned completely. The bundled picomatch security exception is removed because the advisory was withdrawn. Repos installed with the isolated linker now get their transitive packages checked, which can surface new findings such as MPL-2.0 packages or packages without a license field; add an exception to dependency-license-exceptions.json where the package is acceptable. A repo-local picomatch exception can be deleted.
-->

<!-- kumiko-changes
feature: framework
type: improvement
title: biome-app preset allows console in seeds, videos and screenshot configs
detail: The preset turns noConsole off for seeds/**, videos/**, playwright.videos.config.ts and playwright.screenshots.config.ts, so apps that include these paths in their biome files no longer need their own noConsole override.
-->
