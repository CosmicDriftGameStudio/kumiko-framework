---
"@cosmicdrift/kumiko-testing": patch
---

`readAppE2ePort(import.meta.dirname)` gives `playwright.config.ts` the e2e port without loading the app.

<!-- kumiko-changes
feature: testing
type: improvement
title: The Playwright config no longer loads the whole app for its port
detail: `readAppE2ePort(import.meta.dirname)` from `@cosmicdrift/kumiko-testing/e2e` reads `ports.e2e` from kumiko.config.ts without executing it, and the scaffolded `playwright.config.ts` uses it. Without an argument it looks in the working directory. Importing kumiko.config.ts there ran every feature module of the app in each Playwright process.
migration: Optional. In `playwright.config.ts` replace `import appConfig from "./kumiko.config";` and `appConfig.ports.e2e` with `readAppE2ePort(import.meta.dirname)`.
-->
