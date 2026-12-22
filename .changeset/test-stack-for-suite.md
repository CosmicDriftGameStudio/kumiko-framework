---
"@cosmicdrift/kumiko-testing": patch
"@cosmicdrift/kumiko-guards": patch
---

`setupTestStackForSuite` starts one test stack for a file or a describe block and cleans it up after its last test. It replaces the `let`, `beforeAll` and `afterAll` that every integration test repeated.

<!-- kumiko-changes
feature: testing
type: feature
title: setupTestStackForSuite starts and cleans up the stack of a file or describe block
detail: `const stack = setupTestStackForSuite(() => ({ features }))` from `@cosmicdrift/kumiko-testing/helpers` registers the `beforeAll` that runs `setupTestStack` and the `afterAll` that calls `cleanup`. The options are a function, so they may build values or await something first. The returned object is filled before the first test; read it in tests and in hooks registered after the call. The test-stack-drift guard accepts it as a server entrypoint. `setupTestStack` stays for suites that restart the stack or tear down more than the stack.
affects: setupTestStackForSuite, setupTestStack
-->
