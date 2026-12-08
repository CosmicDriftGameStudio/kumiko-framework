---
"@cosmicdrift/kumiko-renderer": patch
---

Native DOM tests share one native-stack fake, so their load order no longer decides which fake the navigation module binds.

<!-- kumiko-changes
feature: renderer
type: fix
title: Native DOM tests independent of load order
detail: Test-only. The native DOM tests that replace `@react-navigation/native-stack` register one shared fake from `native/test-setup/native-stack-fake.ts` and switch it on in their own `beforeAll`/`afterAll`; before, the file loaded first decided the fake for every later file.
-->
