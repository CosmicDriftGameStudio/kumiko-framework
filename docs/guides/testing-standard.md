---
status: reference
verified: 2026-12-23
---

# The test standard

You can prove that a feature works: a test calls it over real HTTP, against a real Postgres and Redis. The tools come from `@cosmicdrift/kumiko-testing`.

```ts illustration source="samples/recipes/golden-path/src/__tests__/first.integration.test.ts#first-test" {2}
test("a new ticket starts open", async () => {
  const { id } = await stack.http.writeOk<{ id: string }>(
    "ticketing:write:ticket:create",
    { title: "Printer is on fire" },
    admin,
  );
  const ticket = await stack.http.queryOk("ticketing:query:ticket:detail", { id }, admin);
  expect(ticket).toMatchObject({ title: "Printer is on fire", isClosed: false });
});
```

`stack` is your app started for the test and `admin` a test user; [the whole file](#whole-file) sets both up. Run it:

```bash
docker compose up -d        # Postgres and Redis
bun run test:integration    # needs a .env, copied from .env.example
```

`writeOk` and `queryOk` fail the test when the call fails. For a red or flaky test, see [`test-failures.md`](/en/guides/test-failures/).

<a id="whole-file"></a>

<details>
<summary>The whole test file with imports and setup, and where to save it</summary>

```ts illustration source="samples/recipes/golden-path/src/__tests__/first.integration.test.ts"
import { afterAll, beforeAll, expect, test } from "bun:test";
import { createTestUser } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { ticketingFeature } from "../feature";

let stack: TestStack;
const admin = createTestUser({ roles: ["Admin"] });

beforeAll(async () => {
  stack = await setupTestStack({ features: [ticketingFeature] });
});
afterAll(async () => {
  await stack.cleanup();
});

test("a new ticket starts open", async () => {
  const { id } = await stack.http.writeOk<{ id: string }>(
    "ticketing:write:ticket:create",
    { title: "Printer is on fire" },
    admin,
  );
  const ticket = await stack.http.queryOk("ticketing:query:ticket:detail", { id }, admin);
  expect(ticket).toMatchObject({ title: "Printer is on fire", isClosed: false });
});
```

`../feature` is the `ticketingFeature` from [`samples/recipes/golden-path`](https://github.com/CosmicDriftGameStudio/kumiko-framework/tree/main/samples/recipes/golden-path). In an app made with `kumiko new app`, save it as `src/features/ticketing/feature.ts` and the test as `src/features/ticketing/__tests__/first.integration.test.ts`; then both run unchanged. Run it:

```bash
docker compose up -d        # Postgres and Redis
bun run test:integration    # needs a .env, copied from .env.example
```

The same folder has a longer test of the feature.

</details>

## Pick the right file name

The file name decides how a test runs. Do not mix the classes.

| Class | Files | Command | Budget |
|---|---|---|---|
| Unit | `*.test.ts` | `bun run test` | 5 s per test |
| DOM | `*.test.tsx` | `bun run test:dom` | 5 s per test |
| Integration | `*.integration.test.ts` | `bun run test:integration` (files run in parallel) | 15 s per test |
| Build | `*.build.integration.test.ts` | `bun run test:build` (`bun kumiko-testing integration --build`), own CI job | 180 s per test |
| E2E | `e2e/*.spec.ts` | `bun run e2e` | fixed in `defineAppE2eConfig` |
| Real provider | `*.real.test.ts`, `*.real.spec.ts` | `bun run test:real`, `bun run e2e:real` | 240 s per test |

## One stack per test file

`setupTestStackForSuite` starts the stack before the first test and cleans it up after the last one.

```ts illustration
setupTestStackForSuite(() => ({ features }));
```

## Seed a tenant per flow

Each flow creates its own tenant with `seedTenant()`. Then everything can run in parallel. Do not set `workers: 1`: it only hides the race.

## Test a race

`burst` sends several requests at once and counts the statuses; `QN` is the name of your handler and `user` a test user.

```ts illustration {1}
const { statuses } = await burst(stack, 4, () => stack.http.write(QN, {}, user));
expect(statuses[200]).toBe(2);
expect(statuses[429]).toBe(2);
```

## Details

<a id="four-classes-never-mixed"></a>

<details>
<summary>Test classes, bunfig files and preloaded environment variables</summary>

Tests that run `bun install`, a build or a Docker image in a subprocess are build tests. `test:integration` skips them; the app runs them in its own `app-<name>` CI job, which only runs when the affected feature changes or nightly.

Unit tests use no services and are fast enough to run on every save.
Integration tests use a real Postgres/Redis stack and check the app's wiring.
E2E tests boot the app and check the browser behaviour. Do not mix them: a unit
test that reaches for Postgres makes the fast class slow. `test:dom`
(`*.test.tsx`, happy-dom via `preload/dom`) covers component rendering that
needs a DOM but no browser.

`kumiko-testing bunfig` generates the bunfig files (preloads, path ignores)
that keep each class in its own lane. Bun ignores a `[test] timeout` key, so
the budget above is a `--timeout` flag in the scripts, from one constant
(`TEST_TIMEOUT_MS`) — not something an app sets per file.

Unit, DOM, integration and real all preload `SCHEMA_ENV_DEFAULTS`
(`JWT_SECRET`, `KUMIKO_SECRETS_MASTER_KEY_V1`,
`KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION`) — the env keys the framework's
own schema (auth, secrets, field-encryption) requires, each filled with `??=`
so an app's own value always wins. Integration and real additionally preload
`SERVICE_ENV_DEFAULTS` (`DATABASE_URL`, `REDIS_URL`, …); unit and DOM don't,
so a unit test that accidentally reaches for a service still fails instead of
silently connecting. An app-specific default (a demo email, a seed value) is
never added to either map — it stays in the app's own preload extra, kept
across regenerations by `kumiko-testing bunfig`.

</details>

<a id="short-tests"></a>

<details>
<summary>Keeping tests short</summary>

A test states what is special about its case: the input, the step, the expected result. Everything else
comes from a helper. Three habits keep a file short:

- Cases with the same steps are rows of one `test.each`. The row names the case, so a failure still says
  which one broke.
- Setup comes from the shared helpers of `@cosmicdrift/kumiko-testing` and `@cosmicdrift/kumiko-renderer/testing`.
  A setup that a second file needs moves into a helper instead of being copied.
- An entity, a feature or a screen lists only the fields the case looks at.

Every expectation stays. Two cases become one only when they check the same rule with the same input.

</details>

<a id="one-stack-per-suite"></a>

<details>
<summary>Stack setup and tables</summary>

`setupTestStackForSuite(() => ({ features }))` from
`@cosmicdrift/kumiko-testing/helpers` starts the stack before the first test of
the file or describe block and cleans it up after the last one. The returned
object is filled by a `beforeAll`: read it in tests and in hooks registered
after the call. Use `setupTestStack` directly when a test restarts the stack or
the teardown does more than `stack.cleanup()`.

The stack creates every table a mounted feature registers. Push a table by hand
only when no mounted feature owns it; a manual push of a registered table does
nothing and hides a missing `r.entity` or `r.storeTable`.

</details>

<a id="boot-validation-in-test-stacks"></a>

<details>
<summary>Boot validation: catch broken screens before deploy</summary>

`setupTestStack` checks nav, workspace and tree-action references of the mounted
features, the same checks the prod boot runs. A reference into a feature that is
not mounted is skipped, because tests usually mount a subset; a reference into a
mounted feature that does not resolve throws. Screen and ref-entity checks span
features and run only with `setupTestStack({ validateBoot: "full" })`. Every app
should have one boot test that mounts the prod feature composition with
`validateBoot: "full"`, so a broken screen fails in CI instead of at deploy. `validateBoot` returns the boot warnings it logs (`{ warnings }`, each with `kind`, optional `feature` and `message`); a boot test asserts on that result instead of spying on the console.

</details>

<a id="parallel-by-default"></a>

<details>
<summary>Parallel flows, seed routes, old data, global admin views and seeders</summary>

Every flow seeds its own tenant with `seedTenant()` — in-process for
integration tests, over the seed routes the app's `e2e/server.ts` mounts with
`createE2eSeedRoutes()` for e2e (those routes 404 unless
`KUMIKO_TEST_SEED=1`, `NODE_ENV` is not `production`, and the per-run token
matches). A tenant per flow is what makes running everything in parallel
safe: two flows writing to the same tenant, user or row race each other,
`workers: 1` only hides that race by never letting it happen, and the race
comes back the moment two people run the suite differently or a CI runner
gets a second core. Fix the shared state, don't serialize around it.

Seeded data that has to look old (a 90-day uptime strip, a chart with history) is written with `runSeedWritesAt(createdAt, fn)` from `@cosmicdrift/kumiko-framework/event-store`. Every event appended inside `fn` goes through the normal write path (handlers, validation, projections) but is stored with `createdAt` instead of the database `now()`. The function throws `SeedModeDisabledError` before it runs `fn` unless `KUMIKO_TEST_SEED=1` and `NODE_ENV` is not `production`, and the server refuses to boot when the flag is set together with `NODE_ENV=production`. The back-dated time lives in an `AsyncLocalStorage`, so nothing parsed from a request can set it; only in-process code such as an `extraSeeders` entry of `createE2eSeedRoutes` can call it.

```ts illustration
const seedBackdatedNote: E2eExtraSeeder = async (ctx) => {
  const createdAt = Temporal.Now.instant().subtract({ hours: 90 * 24 });
  return runSeedWritesAt(createdAt, async () => ctx.dispatch.write("notes:write:note:create", { title: "old" }));
};
```

A global-admin view is the one place a tenant per flow doesn't isolate you.
A SystemAdmin overview (show-pony's `platform-overview`, a tenant list, a
platform-wide counter) sees every tenant, including the ones parallel flows are
seeding at that moment. Seed the operator per flow with
`tenant.addUser(["SystemAdmin"])` instead of sharing the tenant seeded at boot,
then assert only on the tenants your own flow seeded (find them by their name
or id), never on global totals, counts or "the first row": those change with
whatever else runs next to the flow. SystemAdmin is seedable because the seed
gate above is the boundary around every seed route; nothing else guards it.

Test data a flow can't create through the UI or the seeded users comes from an
app seeder: `createE2eSeedRoutes({ extraSeeders })` on the server,
`tenant.seed(name, body)` in the flow. It sits behind the same gate, only
reaches tenants that server seeded, and writes through the app's own handlers
as the tenant's system user (SystemAdmin), never into tables directly. The
target handler must admit SystemAdmin; data no normal handler produces
(backdated history, for example) needs a SystemAdmin-only handler for the
seeder to call.

`defineAppE2eConfig` sizes workers from the CPU count. A project that sets its
own `workers` throws.

</details>

<a id="specs-that-change-app-wide-state"></a>

<details>
<summary>Specs that change state for the whole app</summary>

All specs of an app run in parallel against one server. A spec that changes
state every tenant sees, such as a catalog channel or a global setting, can
break specs running next to it, while both pass on their own. Mark such specs
with `isolatedSpecs` instead of lowering the workers:

```ts illustration
export default defineAppE2eConfig({
  port: 4321,
  isolatedSpecs: ["**/composer.spec.ts"],
});
```

The marked files leave the `chromium` project and every app project and move
into an isolated twin of it (`chromium-isolated`, `<name>-isolated`) that keeps
the project's own `use`. The twins start once all other projects have
finished and run their files one after another on a single worker. A project
with its own `testMatch` is rejected. Without the
option the config is unchanged.

The isolated project depends on the parallel projects, so Playwright's rules
for dependencies apply:

- If a spec in a parallel project fails, the isolated project does not run.
  Fix the parallel failure first.
- A file or `-g` filter that hits an isolated spec runs the full parallel
  suite first. Add `--no-deps` to run only the isolated spec.
- Playwright does not shard dependency projects, so one shard would get every
  spec. `defineAppE2eConfig` throws when `isolatedSpecs` meets `--shard`.
- Every app project needs a `name`, because the isolated project waits on it
  by name.

</details>

<a id="concurrency"></a>

<details>
<summary>Concurrency: connection pool limits and barriers</summary>

Tests in one file run one after another, so two handler calls only overlap when a single test fires them together. `Promise.all` over `stack.http.write` is the whole mechanism. Two helpers in `@cosmicdrift/kumiko-testing/helpers` make the recurring shapes deterministic.

`burst` fires N requests at once and tallies the statuses. It throws before sending anything when N exceeds `stack.dbPoolMax`: every request inside a transaction holds a pool connection, so a larger burst queues on the pool instead of running concurrently, and a handler that waits for a peer deadlocks. The pool holds 4 connections by default; raise `dbPoolMax` in `setupTestStack` or lower N. A bare `Promise.all` has no such check: with more than 4 parallel writes set `dbPoolMax` to their number, otherwise the rest queues and the race is smaller than it looks. A run that holds a lock connection while it works on a second one counts twice: four of them on a pool of 4 wait for each other until the test times out.

`createBarrier` proves that calls were inside the handler at the same time. The handler under test calls `arrive()` and continues once `expected` calls have arrived. When a request is refused before it reaches the handler (a cap gate, for example), the refusing path calls `skip()` so the arrived calls are not left waiting. The barrier rejects after `timeoutMs` (default 5000) with the arrival count, so serialized calls fail loudly instead of passing by accident.

```ts illustration
const barrier = createBarrier({ expected: 2 });
// inside the handler under test:
await barrier.arrive();
// in the test:
const { statuses } = await burst(stack, 2, () => stack.http.write(QN, {}, user));
expect(statuses[200]).toBe(2);
expect(barrier.arrived).toBe(2);
```

A `sleep` is no substitute for the barrier. It passes when the calls happen to overlap and fails when the machine is slow, which is exactly the flakiness this document rules out.

</details>

<a id="environment-and-streams"></a>

<details>
<summary>Setting env variables and reading a server stream</summary>

Use `withEnv` instead of bare `process.env` assignments. With `--parallel=4 --no-isolate` a variable that is not reset leaks into other files running in the same worker. `withEnv` restores the previous values in a `finally`, and a key that was unset before is deleted again rather than set to the string `"undefined"`.

```ts illustration
await withEnv({ FEATURE_X: "on", LEGACY_KEY: undefined }, async () => {
  await runScenario();
});
```

Use `readSseFrames` instead of a hand-written stream parser. It buffers across chunk boundaries, joins multi-line `data:` fields, skips pings, and stops at the first frame that satisfies `until`. It throws when the stream ends early or the timeout (default 5000 ms) passes, and always cancels the reader.

```ts illustration
const frames = await readSseFrames(response, {
  until: (frame) => frame.event === "entity.changed",
});
expect(JSON.parse(frames.at(-1)?.data ?? "{}")).toMatchObject({ id });
```

</details>

<a id="apps-with-mfa"></a>

<details>
<summary>Logging in to an app with MFA</summary>

Against an app that enforces MFA, the e2e `seedTenant` fixture enrolls the
seeded admin itself: when the first login answers with a required MFA setup,
it enrolls a confirmed TOTP factor through the real auth-mfa endpoints.
`seedTenant({ mfa: "totp" })` forces the enrollment when no policy demands it.
The base32 secret comes back as `admin.mfaTotpSecret`, and `loginAs`,
`loginViaApi` and `loginViaUi` answer the MFA challenge with it.
`tenant.addUser(roles, { mfa: "totp" })` enrolls another user the same way and
returns the secret on that user. When an account needs MFA and the credentials
carry no secret, `loginViaApi` throws. This needs `@cosmicdrift/kumiko-testing`
0.345 or later.

</details>

<a id="real-providers-opt-in-never-by-accident"></a>

<details>
<summary>Real LLM, mail or payment providers: opt-in only</summary>

Tests that call a real external provider (LLM, mail, payment) are named
`*.real.test.ts` (Bun) or `*.real.spec.ts` (Playwright) and start with
`requireRealProviders()` from `@cosmicdrift/kumiko-testing/helpers` (Bun)
or `@cosmicdrift/kumiko-testing/e2e` (Playwright specs and configs, which load
under Node and must not import the `./helpers` barrel). Three
reasons they are walled off from the default run:

- **Cost.** A real LLM or payment call has a price; the default suite runs on
  every save and every PR, a real-provider test should not.
- **Non-determinism.** An external provider's output isn't fully under the
  test's control, so it can go red for reasons that have nothing to do with
  the change under test.
- **Secret leaks.** Talking to a real provider means a real credential in the
  process — the default CI run never holds one.

They run only when `KUMIKO_REAL_PROVIDERS=1` is set, through the `test:real` /
`e2e:real` scripts, and never in CI: `requireRealProviders()` throws the
moment `CI` is set, regardless of the flag. A provider API key sitting in the
environment does not enable them on its own — the flag is a separate,
explicit switch.

To run one on purpose: `bun run e2e:real -- <file>` (or `test:real` for Bun
tests). To add one, write the shared flow once and wrap it in a thin
`*.real.spec.ts` that calls `requireRealProviders()`. Neither the wrapper nor
the shared flow sets a timeout: both scripts take the real-provider budget from
one constant, `E2E_TIMEOUT_MS.real` (`test:real` passes it as `--timeout` via
`TEST_TIMEOUT_MS.real`, `defineAppE2eConfig` applies it only when
`KUMIKO_REAL_PROVIDERS=1` is set). It is 240 s; the default suite keeps its own budget.

</details>

<a id="timeouts-and-retries-belong-to-the-template"></a>

<details>
<summary>Timeouts, retries and lint opt-outs</summary>

`defineAppE2eConfig` owns timeouts, retries (always 0) and workers; no
per-test `test.setTimeout`, no per-project override. Centralizing them is
what makes the budget in the table above mean something — a timeout an app
can silently raise is not a budget, it's a suggestion. When a test is
actually slow or flaky, the fix is almost never the timeout: see
[`test-failures.md`](/en/guides/test-failures/#diagnosis-order) for the diagnosis
order and the `// kumiko-lint-ignore test-timeouts #<issue> <reason>` marker for the rare
case that needs one. Every guard opt-out uses this one marker syntax; for a whole file the
form `// kumiko-lint-ignore-file <slug> <reason>` goes in the leading comment before the first statement.

</details>

<a id="screenshots-one-runner-not-a-local-copy"></a>

<details>
<summary>Doc screenshots</summary>

Doc and preview screenshots go through `runScreenshots`/`runMatrix`
(`@cosmicdrift/kumiko-testing/e2e`), not a hand-written `page.screenshot`
call. `SCREENSHOT_DIR` is mandatory — screenshot specs are skipped entirely
unless it's set, and the runner writes to `$SCREENSHOT_DIR/<name>.png`
(`runScreenshots`) or `$SCREENSHOT_DIR/<name>/<locale>/<theme>/<viewport>.png`
(`runMatrix`) so the images that end up committed into docs are always
produced the same way, from the same viewport and device-scale-factor
constants, never from whatever an app's own config happened to set. `runMatrix`'s desktop
viewport is 1920 wide; set `SCREENSHOT_DESKTOP_WIDTH=1440` for a design review at
another width.

There is no `settleMs`. A fixed sleep before the capture is exactly the
"wait for time, not a condition" anti-pattern the diagnosis order warns
about — it's either too short (captures mid-animation) or too long (slows
every run for a margin nobody measured). The runner instead polls until no
data request is in flight and the page's DOM/scroll-size/animation
fingerprint has been stable for a few consecutive polls, then captures.

</details>

<a id="template-instead-of-copy"></a>

<details>
<summary>Why the testing package is an API and not a file you copy</summary>

`@cosmicdrift/kumiko-testing` is an API — `defineAppE2eConfig`,
`createE2eSeedRoutes`, `seedTenant`, `runScreenshots`/`runMatrix` — not a file
an app copies and edits. A copied `playwright.config.ts` drifts the moment
the template gains a fix (a new timeout constant, a worker-count change,
a screenshot-stability fix): the copy doesn't get it until someone remembers
to re-copy it, and usually nobody does. Calling the API instead means an
improvement ships to every app, including third-party ones, through an
ordinary version bump of `@cosmicdrift/kumiko-testing` — no coordinated
find-and-replace across repos. The `test-template-drift` guard enforces this:
a config-level `viewport` or a `deviceScaleFactor` anywhere is flagged, and a
`// kumiko-lint-ignore test-template-drift #<issue> <reason>` marker directly above it
suppresses the finding.
A spec's own `test.use({ viewport })` is not flagged — the template defaults
to a 1920px desktop viewport, and a spec asserting a layout that only exists
below that width (a mobile breakpoint, a narrow-container overflow case) sets
its own viewport, same as it always could. `deviceScaleFactor` has no such
per-spec case, so it stays template-owned everywhere.

</details>

<a id="coming-from-the-old-setup"></a>

<details>
<summary>Moving from the old test setup</summary>

| Old pattern | New pattern |
|---|---|
| `workers: 1` / `fullyParallel: false` in `playwright.config.ts` | `defineAppE2eConfig({ port, serverEntry, ... })` — parallel by default, tenant per flow |
| Hand-rolled `defineConfig` with a custom viewport/DPR | `defineAppE2eConfig` (viewport/DPR are template-owned) |
| `test.setTimeout(n)` / a raised project timeout | Diagnose first ([`test-failures.md`](/en/guides/test-failures/)); `kumiko-lint-ignore test-timeouts` marker only for a genuine no-condition wait |
| A real-provider test that runs whenever an API key is present | `*.real.test.ts` / `*.real.spec.ts` + `requireRealProviders()`, gated by `KUMIKO_REAL_PROVIDERS=1`, hard-stopped in CI |
| A local `page.screenshot()` helper for docs images | `runScreenshots` / `runMatrix` with `SCREENSHOT_DIR` set |
| A shared/global test user across flows | `seedTenant()` per flow |
| A copied `playwright.config.ts` / bunfig from another app | `kumiko-testing bunfig` generator + `defineAppE2eConfig`, updated by a version bump |
| A local `test-setup/dom.preload.ts` copy | `kumiko-testing bunfig --dom`, which preloads `@cosmicdrift/kumiko-testing/preload/dom` |
| An app-local preload setting `JWT_SECRET` / `KUMIKO_SECRETS_MASTER_KEY_*` | `SCHEMA_ENV_DEFAULTS`, preloaded automatically in every `kumiko-testing bunfig` variant |

</details>

<a id="for-framework-contributors"></a>

<a id="test-length-budget"></a>

<a id="why-the-e2e-workers-follow-the-cpu-count"></a>

<a id="why-the-real-provider-budget-is-240-s"></a>

<a id="parallel-runs"></a>

<details>
<summary>Only for work on Kumiko itself: length budget, workers, parallel runs</summary>

You do not need this section to test an app.

**Test length budget**

`scripts/guard-test-length.ts` holds pull requests to this. A test file has a budget of code lines, imports,
comments and blank lines not counted:

| Kind | Setup | Per case |
|---|---|---|
| unit (`*.test.ts`) | 20 | 10 |
| component (`*.test.tsx`) | 30 | 15 |
| integration (`*.integration.test.ts`) | 60 | 20 |

A new file stays inside its budget. An existing file above it may not grow further. Ten lines more are
tolerated in both cases. A file with a good reason to be longer says so: `// kumiko-lint-ignore-file test-length <reason>`.

**Why the e2e workers follow the CPU count**

On a small (1.5-CPU) CI runner, 1, 2 and 4 workers measured 2.6, 2.6 and 2.7 minutes. One worker already saturates the runner; more only add Chromium processes.

**Why the real-provider budget is 240 s**

solon's document onboarding flow, the slowest real-provider run at the time, needs that long.

**Parallel runs**

Framework integration runs as one `bun test --parallel=4 --no-isolate` call
over every `*.integration.test.ts` file, built by the same
`buildIntegrationTestArgs` the CLI uses. The framework's unit step uses the
same flags; DOM steps stay serial. Perf gates run serially.

`--no-isolate` is required: bun's `--parallel` implies `--isolate`, which
leaks native memory per test file and can OOM-kill a small CI runner. It is
safe because the template isolates through data (`seedTenant` per flow, a
queue prefix per stack), not through OS processes. The `guard-integration-mocks`
check (part of `kumiko check`) also ratchets `mock.module`, the one way files could leak state into each other.

The CI Postgres runs with `fsync=off`, `synchronous_commit=off` and
`full_page_writes=off`: `DROP DATABASE` in `stack.cleanup()` forces a
synchronous checkpoint that queues up under concurrent teardowns.

Result for the framework integration suite: about 460 s serial against 170 to
215 s with `--parallel=4`.

Under `--parallel`, bun's workers ignore `coveragePathIgnorePatterns` and
report more executable lines with zero hits, so unit line coverage reads
lower without any test covering less. `scripts/coverage-badge.ts` filters
all lcov inputs against `bunfig.ci.toml` itself.

</details>
