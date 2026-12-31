---
status: reference
verified: 2026-11-17
---

# When a test goes red

A red or flaky test has a cause. Find it instead of raising a timeout, adding a retry or adding workers: that only hides it.

```ts illustration {3,4}
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";

await waitFor(() => {
  expect(events).toHaveLength(1);
});
```

The test goes on as soon as the condition is true.

## Diagnosis order

Stop at the first step that explains the failure.

1. **Run it alone.** `bun test path/to/file.test.ts`, or `playwright test path/to/file.spec.ts --repeat-each=10`.
2. **Look for shared state.** Every flow gets its own tenant.
3. **Wait for a condition, not for time.**
4. **Check the seed.** Missing seed data looks like a timing problem.
5. **Only then change the central template**, through an issue. Never adjust timeouts, retries or workers per app.

## Wait for a condition

Playwright specs use web-first assertions or `expect.poll` (`page` is the test's browser page, `readRowCount` your own helper):

```ts illustration
await expect(page.getByRole("status")).toHaveText("Saved");
await expect.poll(() => readRowCount(), { timeout: 10_000 }).toBe(3);
```

The `test-timeouts` guard flags timeouts and waiting loops.

## Details

<details>
<summary>The five diagnosis steps in full</summary>

1. **Reproduce a single run.** Run the one file (`bun test path/to/file.test.ts`,
   or `playwright test path/to/file.spec.ts --repeat-each=10`). A test that only
   fails inside the full suite points at shared state, not at the test itself.
2. **Check shared state and missing isolation.** Every flow gets its own tenant.
   Two flows writing to the same tenant, user or row race each other.
3. **Wait for a condition, not for time.** See below.
4. **Check the seed.** Missing or half-applied seed data looks exactly like a
   timing problem.
5. **Only then change the central template**, through an issue. Never adjust
   timeouts, retries or workers per app, and never as a reflex.

The `test-timeouts` guard enforces step 3 and points back here.

</details>

<details>
<summary>How waitFor works and what the guard flags</summary>

Bun tests and integration tests use `waitFor`. It tries first, so an
already-true condition returns immediately, and retries with a backoff.

The guard flags `test.setTimeout`, `test.slow`, `page.waitForTimeout` and
loops that call `sleep()` or `new Promise(r => setTimeout(r, n))`. A single
`sleep()` outside a loop (simulating slow work) is fine.

</details>

<a id="exceptions"></a>

<details>
<summary>Marking an exception</summary>

If a wait cannot be expressed as a condition, mark the line (or the loop
statement) directly above or on it:

```ts illustration
// kumiko-lint-ignore test-timeouts #1234 sidecar has no readiness signal, cold start takes 40s
test.setTimeout(60_000);
```

The marker needs an issue number and a technical reason. A marker without
either is ignored and the guard says so. "Flaky" or "slow CI" is not a reason.

</details>

<a id="the-test-standard"></a>

<details>
<summary>The test standard and Playwright file notes</summary>

The test classes, the real-provider gate, the screenshot runner and why they
are built this way live in
[`testing-standard.md`](/en/guides/testing-standard/). A few file-specific notes that
don't fit either guide:

- Run Playwright as `bunx --bun playwright`. The specs only load when the
  nearest `package.json` has `"type": "module"`; otherwise Bun fails with
  `Expected "from" but found "{"`.
- Playwright configs and e2e files start with `// @runtime test`; without it the runtime-isolation guard flags their import of the test package.
- App-defined roles: `createE2eSeedRoutes({ extraRoles: ["TenantMember"] })`, then
  `tenant.addUser(["TenantMember"])`. `SystemAdmin` is never seedable.

</details>
