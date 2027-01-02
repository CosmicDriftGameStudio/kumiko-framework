# @cosmicdrift/kumiko-testing

## 0.432.0

### Patch Changes

- 51f369b: When `bun dev` stops on a missing required column, the message now shows how to migrate the dev database and keep its data.
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: A renamed required field no longer sends you to drop the dev database
  detail: bun dev stops when a required column without a default is missing in its database, for example after a rename. The message used to name only dropdb. It now shows first how to keep the data (a default, or an eventMigrations step plus a migration applied to the dev database), and names dropdb as the way out when the data does not matter.
  -->
- dc4aa07: A dev start prints far fewer lines: unreachable nav entries share one line, and debug messages appear only when asked for.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: A dev start prints a short, English log
  detail: Nav entries that no workspace shows are listed in one line instead of one warning each; the returned boot warnings stay the same. Without a configured logger, debug messages reach the console only with LOG_LEVEL=debug or trace. runDevApp uses the fixed instance id "dev" unless KUMIKO_INSTANCE_ID is set, so restarts no longer leave orphaned cursors behind. The remaining German messages of the dev server and the bundle build, and the comments in scaffolded features, are English. kumiko-dev passes Bun flags such as --preload and --env-file on to the server process, and after an edit that breaks the server it waits for the next save instead of exiting.
  -->
- Updated dependencies [8051594]
- Updated dependencies [20c4c0e]
- Updated dependencies [0799865]
- Updated dependencies [cdb251a]
- Updated dependencies [f618d02]
- Updated dependencies [ead5184]
- Updated dependencies [097fc11]
- Updated dependencies [1afe590]
- Updated dependencies [d525583]
- Updated dependencies [a0b91e6]
- Updated dependencies [dc4aa07]
- Updated dependencies [1dfd7b0]
- Updated dependencies [0799865]
- Updated dependencies [aec85ed]
- Updated dependencies [dc4aa07]
- Updated dependencies [1dfd7b0]
- Updated dependencies [c29d58e]
- Updated dependencies [dc4aa07]
- Updated dependencies [0799865]
- Updated dependencies [c29d58e]
- Updated dependencies [c29d58e]
- Updated dependencies [865cec8]
  - @cosmicdrift/kumiko-types@0.432.0
  - @cosmicdrift/kumiko-framework@0.432.0
  - @cosmicdrift/kumiko-guards@0.432.0

## 0.431.0

### Patch Changes

- d9b3cca: Recorded API examples keep the order and distance of timestamps, and passwords, parameters and token-like path parts of addresses are redacted. `recordApiExample` and `recordWebhookExample` take `knownIds`: records named there keep the same placeholder ID in every file of one test.
  
  Local addresses in a recording are replaced by `baseUrl`, and instants named in `fixedInstants` stay as the test chose them.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Recorded API examples keep the order of timestamps and hide local addresses
  detail: recordApiExample and recordWebhookExample take knownIds, baseUrl and fixedInstants.
  -->
- Updated dependencies [d9b3cca]
- Updated dependencies [ebc9ea7]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [c6d4c3e]
- Updated dependencies [e7f1751]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [80c75c0]
- Updated dependencies [565cb98]
- Updated dependencies [565cb98]
- Updated dependencies [65a8ea5]
- Updated dependencies [e5e8cff]
- Updated dependencies [e7f1751]
- Updated dependencies [838379e]
- Updated dependencies [d9b3cca]
- Updated dependencies [c28f1db]
- Updated dependencies [813398d]
- Updated dependencies [e791d30]
- Updated dependencies [a91c571]
- Updated dependencies [e5e8cff]
- Updated dependencies [d9b3cca]
- Updated dependencies [4b79d43]
- Updated dependencies [838379e]
- Updated dependencies [d9b3cca]
- Updated dependencies [bea9de4]
- Updated dependencies [968422d]
- Updated dependencies [e7f1751]
- Updated dependencies [bf9bc78]
- Updated dependencies [598175c]
- Updated dependencies [f25c642]
- Updated dependencies [40aaf41]
- Updated dependencies [d9b3cca]
- Updated dependencies [4d948bf]
- Updated dependencies [d9b3cca]
- Updated dependencies [565cb98]
- Updated dependencies [d03a358]
- Updated dependencies [98b8aa7]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [60cf333]
- Updated dependencies [27202bb]
  - @cosmicdrift/kumiko-types@0.431.0
  - @cosmicdrift/kumiko-framework@0.431.0
  - @cosmicdrift/kumiko-guards@0.431.0

## 0.430.0

### Minor Changes

- ad7ee5a: A cleaned-up test stack releases everything it held, and the e2e template records no Playwright trace in CI.
  
  <!-- kumiko-changes
  feature: testing
  type: breaking
  title: Reading a test stack after cleanup() throws, and CI e2e runs record no trace
  detail: After `cleanup()` every field of a `TestStack` throws `TestStack: "<key>" was read after cleanup()`, so test processes free the stack's memory; a second `cleanup()` does nothing. Code that needs a value afterwards reads it into a variable first. With `CI` set, `defineAppE2eConfig` records no trace for a local target; failure screenshots stay. The dev server's `stop()` tears down once, later calls return the same promise.
  affects: setupTestStack, setupTestStackForSuite
  migration: A test that reads a stack field after `cleanup()` reads it into a variable before the cleanup. Nothing else changes for apps.
  -->
- a590a62: A test stack opens 4 + 2 database connections instead of 10 + 3. Tests that fire more than 4 requests at once set `dbPoolMax`.
  
  <!-- kumiko-changes
  feature: testing
  type: breaking
  title: A test stack opens 6 database connections instead of 13
  detail: Bun.SQL dials every connection of a pool on the first query, and each one costs Postgres start-up and catalog loading. In an app with 416 integration test files that was a fifth of the CPU time of Postgres. `setupTestStack` and `createTestDb` now default to 4 connections plus 2 for work outside the transaction. Dev and e2e servers keep 10 plus 3.
  affects: setupTestStack, setupTestStackForSuite, setupAppTestStack, createTestDb, burst, dbPoolMax
  migration: An integration test that calls `burst` with more than 4 requests fails with "exceeds dbPoolMax 4"; pass `dbPoolMax` with the number of parallel requests to `setupTestStack` or `setupAppTestStack`. A race built with a bare `Promise.all` over more than 4 writes needs the same line to keep its full overlap. The same goes for parallel runs that each hold a lock connection while they use another one; on a pool of 4 they wait for each other until the test times out.
  -->

### Patch Changes

- f49c299: `readAppE2ePort(import.meta.dirname)` gives `playwright.config.ts` the e2e port without loading the app.
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: The Playwright config no longer loads the whole app for its port
  detail: `readAppE2ePort(import.meta.dirname)` from `@cosmicdrift/kumiko-testing/e2e` reads `ports.e2e` from kumiko.config.ts without executing it, and the scaffolded `playwright.config.ts` uses it. Without an argument it looks in the working directory. Importing kumiko.config.ts there ran every feature module of the app in each Playwright process.
  migration: Optional. In `playwright.config.ts` replace `import appConfig from "./kumiko.config";` and `appConfig.ports.e2e` with `readAppE2ePort(import.meta.dirname)`.
  -->
- 3e4a529: New test helper `freeLoopbackPort` finds a port for a server a test reaches through 127.0.0.1.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Test helper for a port no other program answers on
  detail: With port 0, macOS can hand a test server on all addresses a port that another program already holds on 127.0.0.1; that program then answers the test. `freeLoopbackPort` from kumiko-testing/helpers returns a port that is free on both, and throws any bind error other than an occupied port.
  -->
- 247c8c7: Live updates need far fewer requests and also reach projections, store tables and public queries.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Projections, store tables and public pages update live
  detail: `liveSources` on a query handler names the multi-stream projections (`feature:projection:name`) and store tables it reads; projections signal after their commit, code that writes a store table calls `ctx.services.liveSources.changed(name)`. The job run and failure lists of a tenant use it. `liveIfMounted` takes names of features the app may leave out. `sharedAnswer: true` publishes an anonymous query whose answer is the same for every visitor: the server computes it once per change and pushes it to `/api/sse?answers=<query>`, which a public page opens with its own `EventSource`.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: A change costs one or two requests instead of one per counter
  detail: The live signal carries the changed row when the viewer's roles read every row of the entity, so a list swaps it without a request. Counters, totals and dashboard panels hit by one signal reload in one batch; an unchanged answer causes no re-render. Several events of one row in one dispatcher pass become one signal with the `eventType` of the newest, and up to 200 changed rows travel as one signal that names them in `ids`. The notification bell and the native app load nothing while hidden and catch up on return. `live: true` on a query that no signal can reach logs a warning in development.
  -->
  
  <!-- kumiko-changes
  feature: cap-overview
  type: improvement
  title: Usage cards update live
  detail: A cap names the entities and live sources its `usage` and `limit` read in `liveIfMounted`; open usage cards refetch when one of them or the tenant's tier changes. Without it a card refreshes on a tier change only.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Live frames can stand for several events and several rows
  detail: One frame on `/api/sse` may cover several events of one row (it carries the `eventType` of the newest), name 21 to 200 changed rows in `ids` instead of `id`, or name only the source (`source.changed`, no id). `useQuery` keeps the same `data` reference when a refetch brings an equal answer, so an effect on `data` no longer runs after it. Frames of entities behind a `parentRef` host record no longer carry an id or version, because no role is known to read every row. Screens and `live: true` queries handle all of this themselves.
  affects: useLiveEvents, /api/sse, useQuery data reference
  migration: An own `useLiveEvents` or `EventSource` listener reads `ids` as well as `id`, treats a frame without either as "anything may have changed", and does not wait for one event type such as `*.created`. Code that used an effect on `data` to notice a finished refetch uses the `refetch()` promise instead.
  -->
- bf1becc: The remaining long files of the framework, the bundled features, the renderer, the guards and the tooling are split into files with one job each, and long functions read as named steps. Public imports, messages and behaviour stay the same.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: API routes, SSE, boot validation, upgrade runner, jobs and search in files with one job each
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Edit screens, action forms, dashboards, charts, lists and navigation in files with one job each
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: Guards share their search, baseline and reporting steps
  -->
  
  <!-- kumiko-changes
  feature: feature-ast
  type: improvement
  title: Extractors read every pattern through the same few helpers
  -->
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: Test stack, screenshot matrix and e2e helpers in files with one job each
  -->
- bf1becc: The app schema, the registrar methods, the form controller, the live list updates and the edit view model are split into files with one job each. The production bundle, the PDF renderers, the handbook generator, the e2e generator and the file purge of a forgotten person read more simply. Behaviour stays the same, apart from the fix below.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: App schema, registrar methods, form controller and live lists in files with one job each
  -->
  
  <!-- kumiko-changes
  feature: crypto-shredding
  type: fix
  title: Forgetting a user deletes all their pending uploads even if one of them cannot be deleted
  detail: The first pending upload whose bytes the storage refused to delete stopped the purge, so the person's other pending uploads stayed. Now every upload is tried and the first failure is reported at the end.
  -->
- bd38d90: Sort string arrays with an explicit code-point comparator (`compareByCodepoint`, now shared from `@cosmicdrift/kumiko-types/compare-by-codepoint`), and bound two regex matches (search hint trimming, login email check).
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: One locale-independent string comparator for every sort
  detail: `compareByCodepoint` now lives in `@cosmicdrift/kumiko-types/compare-by-codepoint` (re-exported from `@cosmicdrift/kumiko-framework/utils`) and replaces the default comparator and private copies; order is unchanged. Email plausibility checks reject input over 254 characters before matching.
  -->
- 1a4d85c: Large integration runs migrate one template database for the whole app, and test stacks ask the database less often while pushing projection tables and draining jobs.
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: Large integration runs share one template database per app
  detail: When `kumiko-testing integration` runs 20 files or more in an app with a `kumiko/migrations/.snapshot.json`, test stacks whose tables are identical to those in that snapshot clone one template with the whole app schema, including the file tables. Such a stack therefore also holds tables of features it did not mount. Stacks with their own or differing tables, `entityTables: false` and smaller runs behave as before. `pushEntityProjectionTables` reads the live schema once, and `drainJobs` reads all consumer states in one query. No change is needed.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: A time zone is validated once per process
  detail: `isValidIanaTimeZone` remembers names it has confirmed instead of building an `Intl.DateTimeFormat` on every handler call. Unknown and miscased names are still rejected each time. No change is needed.
  -->
- e1735c8: Integration tests of one folder can share one stage: a new tenant per call, probe handlers, stored events and subject keys come from `@cosmicdrift/kumiko-testing/helpers`.
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: Shared stage helpers for integration suites
  detail: `userOfNewTenant(roles)` gives a user in a tenant of its own, so tests share one stack without seeing each other's rows; `colleagueOf(user)` is another user of that tenant. `probeWriteHandler` builds a handler that only runs a probe, `outcomeOf(response)` reads "200" or "429 cap_exceeded", `storedEvents(db, where)` lists events oldest first. `emptyStackBeforeEachTest(stack)` empties the event store, projections and store tables, `subjectKeysForEachTest()` gives every test new subject keys in memory. `runJob(stack, name, payload?, meta?)` starts a job and waits until it and everything it triggered is done, `writtenAt(instant, write)` stores the events of a write with an earlier date.
  migration: None, additive.
  -->
- cf52991: Integration test setup builds a fresh test database in one round trip.
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: Integration test setup builds a fresh test database in one round trip
  detail: `setupTestStack` creates the entity tables of a throwaway database in a single statement batch. Persistent and named test databases keep the per-table push.
  migration: None.
  -->
- 34a2e7d: `setupTestStackForSuite` starts one test stack for a file or a describe block and cleans it up after its last test. It replaces the `let`, `beforeAll` and `afterAll` that every integration test repeated.
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: setupTestStackForSuite starts and cleans up the stack of a file or describe block
  detail: `const stack = setupTestStackForSuite(() => ({ features }))` from `@cosmicdrift/kumiko-testing/helpers` registers the `beforeAll` that runs `setupTestStack` and the `afterAll` that calls `cleanup`. The options are a function, so they may build values or await something first. Read the returned object in tests and in hooks registered after the call; an earlier read throws. The test-stack-drift guard accepts it as a server entrypoint. `setupTestStack` stays for suites that restart the stack or tear down more than the stack.
  -->
- 4266566: `waitFor` polls early: its default schedule now tries at 10, 30, 70 and 150 ms before the former attempts at 250 ms, 1.25 s and 4.25 s. A wait that used to sleep 250 ms for work that settles within tens of milliseconds returns as soon as the work is done. The total budget of 4.25 s is unchanged.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: waitFor polls early instead of sleeping 250 ms first
  detail: The default delay schedule of `waitFor` is now `[10, 20, 40, 80, 100, 250, 750, 3000]` instead of `[250, 1000, 3000]`. The attempts at 250 ms, 1.25 s and 4.25 s and the total budget stay; the check function runs up to nine times instead of four, so a check with side effects sees more calls. Measured in an app suite: a wait that always needed its second attempt took 76 ms instead of 290 ms on average.
  migration: None. A check function that must not run more often can pass its own `delays`.
  -->
- Updated dependencies [facdca5]
- Updated dependencies [04c42b0]
- Updated dependencies [d14316f]
- Updated dependencies [c7a62af]
- Updated dependencies [c92c72b]
- Updated dependencies [355c358]
- Updated dependencies [14e4a79]
- Updated dependencies [04b0add]
- Updated dependencies [14e4a79]
- Updated dependencies [2f4ccc0]
- Updated dependencies [511aaef]
- Updated dependencies [f36f8b6]
- Updated dependencies [4847d8e]
- Updated dependencies [6c5ad28]
- Updated dependencies [12805fb]
- Updated dependencies [26ae8a2]
- Updated dependencies [ffa43f4]
- Updated dependencies [1d6ab19]
- Updated dependencies [9f8f749]
- Updated dependencies [3e4a529]
- Updated dependencies [be2a33a]
- Updated dependencies [47b30fb]
- Updated dependencies [f068f72]
- Updated dependencies [df52433]
- Updated dependencies [48948de]
- Updated dependencies [08d6eae]
- Updated dependencies [4178b8e]
- Updated dependencies [30db466]
- Updated dependencies [fdf3aaa]
- Updated dependencies [247c8c7]
- Updated dependencies [8b8346c]
- Updated dependencies [20977d4]
- Updated dependencies [61653bc]
- Updated dependencies [2b402bc]
- Updated dependencies [a4ab242]
- Updated dependencies [2dd809a]
- Updated dependencies [30b0a1e]
- Updated dependencies [6c5ad28]
- Updated dependencies [24736a3]
- Updated dependencies [3611e98]
- Updated dependencies [3611e98]
- Updated dependencies [3611e98]
- Updated dependencies [30b0a1e]
- Updated dependencies [3611e98]
- Updated dependencies [805d5b8]
- Updated dependencies [2165314]
- Updated dependencies [2165314]
- Updated dependencies [2165314]
- Updated dependencies [2165314]
- Updated dependencies [20977d4]
- Updated dependencies [14e4a79]
- Updated dependencies [bf1becc]
- Updated dependencies [d14316f]
- Updated dependencies [48948de]
- Updated dependencies [bf2919e]
- Updated dependencies [bf1becc]
- Updated dependencies [bf1becc]
- Updated dependencies [bf1becc]
- Updated dependencies [4ae6f97]
- Updated dependencies [bf1becc]
- Updated dependencies [bf1becc]
- Updated dependencies [bf1becc]
- Updated dependencies [3860f06]
- Updated dependencies [4c02bd1]
- Updated dependencies [0e9b6a7]
- Updated dependencies [34231e8]
- Updated dependencies [5626c68]
- Updated dependencies [4ceb853]
- Updated dependencies [4ceb853]
- Updated dependencies [78a746c]
- Updated dependencies [78a746c]
- Updated dependencies [78a746c]
- Updated dependencies [dc09dee]
- Updated dependencies [5333816]
- Updated dependencies [2af3cc9]
- Updated dependencies [5d0ab00]
- Updated dependencies [5bdefda]
- Updated dependencies [b7b577c]
- Updated dependencies [30b0a1e]
- Updated dependencies [bd38d90]
- Updated dependencies [b3d9f1f]
- Updated dependencies [27262a2]
- Updated dependencies [2811b0a]
- Updated dependencies [f242aea]
- Updated dependencies [1a4d85c]
- Updated dependencies [76ccf1d]
- Updated dependencies [3860f06]
- Updated dependencies [1572ac9]
- Updated dependencies [d1800e3]
- Updated dependencies [cf52991]
- Updated dependencies [34a2e7d]
- Updated dependencies [84e77de]
- Updated dependencies [27262a2]
- Updated dependencies [30b0a1e]
- Updated dependencies [e04deb8]
- Updated dependencies [9b675d1]
- Updated dependencies [b0849f0]
- Updated dependencies [1420b01]
- Updated dependencies [8e927c2]
- Updated dependencies [4266566]
- Updated dependencies [5404e3f]
  - @cosmicdrift/kumiko-framework@0.430.0
  - @cosmicdrift/kumiko-guards@0.430.0
  - @cosmicdrift/kumiko-types@0.430.0

## 0.429.0

### Patch Changes

- b8e9686: Removing a member no longer fails in a tenant whose tier excludes personal-access-tokens. A write handler can declare `runsWhenFeatureOff: true` (boot requires `dispatchOnly: true` with it), and the feature-toggle gate then lets it run for a tenant without the feature. `personal-access-tokens:write:revoke-for-user` sets it, so `remove-member` and the auth-mfa admin reset still revoke the member's tokens, including tokens minted before the feature was switched off. `expectRoleRestrictedHandlersDenyForeignRole` accepts 403 `feature_disabled` as a refusal and returns those handlers in `featureDisabledHandlers`, because their role check did not run.
  
  <!-- kumiko-changes
  feature: personal-access-tokens
  type: fix
  title: Removing a member works in tenants without the tokens feature
  detail: `tenant:write:remove-member` failed with `feature_disabled` for tenants whose tier excludes personal-access-tokens. The new handler option `runsWhenFeatureOff` (only together with `dispatchOnly`) lets a revocation handler pass the feature gate; role and access checks stay.
  migration: None.
  -->
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: The access contract helper reports handlers whose feature is off
  detail: `expectRoleRestrictedHandlersDenyForeignRole` accepts 403 `feature_disabled` as a refusal but does not count such a handler as checked, since its role rule never ran. The result has a new field `featureDisabledHandlers`, and `minimumHandlerCount` only counts handlers whose role check actually ran. Affects `expectRoleRestrictedHandlersDenyForeignRole`.
  migration: Callers that compare the result with an exact `toEqual` add `featureDisabledHandlers`. A run in which handlers of a switched-off feature used to count towards `minimumHandlerCount` now needs the feature on for the probe's tenant (effectiveFeatures) or a lower minimum.
  -->
- b3d1644: Jobs and the e2e seed route close two gaps found while building an app on top.
  
  A `r.systemScope()` job reads another tenant's config with `ctx.tenants.config(tenantId)`; `ctx.config` keeps reading the job's own tenant. The `addUser` seed route now returns the existing member of the seeded tenant when the email is already seeded, rotates its password so the returned credentials log in, and ensures the requested membership roles. It refuses an email that belongs to an account outside the seeded tenant and never changes the global roles of an existing account.
  
  <!-- kumiko-changes
  feature: jobs
  type: improvement
  title: Jobs read another tenant's config and the seed route is idempotent
  detail: Jobs of a system-scope feature read another tenant's config through `ctx.tenants.config`, and the e2e `addUser` seed route can run twice for the same email.
  migration: None.
  -->
- Updated dependencies [d508d24]
- Updated dependencies [1ef229e]
- Updated dependencies [fb2a00c]
- Updated dependencies [13d294f]
- Updated dependencies [fbfeef3]
- Updated dependencies [ab16add]
- Updated dependencies [b3d1644]
- Updated dependencies [b3d1644]
- Updated dependencies [b31e7ae]
- Updated dependencies [b31e7ae]
- Updated dependencies [171f309]
- Updated dependencies [b31e7ae]
- Updated dependencies [97784f1]
- Updated dependencies [5bae4b6]
- Updated dependencies [b8e9686]
- Updated dependencies [b3d1644]
- Updated dependencies [b31e7ae]
  - @cosmicdrift/kumiko-framework@0.429.0
  - @cosmicdrift/kumiko-types@0.429.0
  - @cosmicdrift/kumiko-guards@0.429.0

## 0.428.0

### Minor Changes

- 2ca6d03: The database now refuses UPDATE, DELETE and TRUNCATE on the event-store tables outside the framework's own maintenance primitives.
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Event-store tables are append-only in the database
  detail: A trigger on kumiko_events (UPDATE, DELETE, TRUNCATE), kumiko_snapshots (DELETE, TRUNCATE) and kumiko_archived_streams (DELETE, TRUNCATE) rejects those statements unless the transaction sets kumiko.es_maintenance. INSERT is never blocked; snapshots and archived streams stay updatable because they are upserted. Retention, forget, scrub, stream transfer, PII backfill, aggregate-type removal, restoreStream and the test reset set the exception themselves. It is a second lock against accidental or injected raw SQL, not a security boundary: the app role owns the tables and can drop the trigger. The trigger is installed by `kumiko schema apply` (createEventsTable); until then nothing is blocked.
  migration: Run `kumiko schema apply` to install the trigger. A maintenance script or a test that writes these tables with raw SQL (including `TRUNCATE kumiko_events` in a test reset) must wrap the statement in `withEsMaintenance(db, (tx) => ...)` from `@cosmicdrift/kumiko-framework/db`; tests should prefer `resetTestTables(db, [..., eventsTable])`. Only the guard-checked helper may set kumiko.es_maintenance. Before going back to an older framework version, drop the six triggers (DROP TRIGGER IF EXISTS kumiko_events_guard_rows, kumiko_events_guard_truncate, kumiko_snapshots_guard_rows, kumiko_snapshots_guard_truncate, kumiko_archived_streams_guard_rows, kumiko_archived_streams_guard_truncate, each ON its table), otherwise retention, forget, cleanup and PII re-encryption fail. During a rolling deploy, pods on the old code can abort such a maintenance run briefly; it works again after the rollout. A manual psql fix runs SET LOCAL kumiko.es_maintenance = on in the same transaction.
  affects: withEsMaintenance, enableEsMaintenance, resetTestTables
  -->

### Patch Changes

- bf811d2: Dependency updates (non-major) and Biome 2.6.10 in the app scaffold and presets.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Non-major dependency updates
  detail: Patch and minor updates of the runtime and dev dependencies. New apps are scaffolded with Biome 2.6.10, and the Biome presets point at the 2.6.10 schema.
  -->
- 2679df6: The preload, e2e config and dry-run boot tests no longer pick up a developer's local `.env`.
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: Env tests ignore a local .env
  detail: The preload and dry-run boot tests start their child process with `bun --no-env-file`, and the infra-default test of defineAppE2eConfig runs in an empty temporary directory. Before, a `.env` in the checkout refilled the variables the tests had removed, so they failed locally while CI stayed green.
  -->
- b807208: The prod-boot e2e launcher runs migrations and the server as the non-bypass application role and brings throwaway auth, secrets and proxy settings, so a production boot with row level security on starts locally instead of stopping at the superuser or env checks.
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: prod-boot e2e boots as the non-bypass application role with throwaway auth and secrets keys
  detail: defineProdBootE2eConfig created its database as the superuser from DATABASE_URL and booted with it, which the production RLS check refuses ("has SUPERUSER and BYPASSRLS"). The launcher now creates the database owned by kumiko_app (createEmptyDatabase takes applicationRole) and applies the schema and boots the server with that role, as setupTestStack does. prodBootEnvDefaults also sets random JWT_SECRET and KUMIKO_SECRETS_MASTER_KEY_V1, KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION=1 and KUMIKO_TRUSTED_PROXY_HOPS=0; values in the app's env option still win.
  -->
- a2b7e08: Many small queries can travel as one request: `POST /api/query-batch` and `useQuery(..., { batch: true })`.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Query batch route for menu counters and other small live queries
  detail: POST /api/query-batch takes up to 50 queries and answers one slot per query, a slot is the data or, on failure, the error plus the httpStatus /api/query would have answered; every query is authorised on its own and an error stays in its slot. useQuery takes batch true to bundle queries of the same moment into one request. The generated API docs list the route, stack.http.queryBatch is the test helper.
  -->
- Updated dependencies [7ee834c]
- Updated dependencies [146cfa7]
- Updated dependencies [2b2b450]
- Updated dependencies [8c1f67f]
- Updated dependencies [146cfa7]
- Updated dependencies [2679df6]
- Updated dependencies [2679df6]
- Updated dependencies [2679df6]
- Updated dependencies [4dc4a80]
- Updated dependencies [4dc4a80]
- Updated dependencies [fdd4f00]
- Updated dependencies [fdd4f00]
- Updated dependencies [cc6d025]
- Updated dependencies [a5bfa04]
- Updated dependencies [d5ebfd9]
- Updated dependencies [97b4ac9]
- Updated dependencies [cc6d025]
- Updated dependencies [146cfa7]
- Updated dependencies [8c1f67f]
- Updated dependencies [4d88fe6]
- Updated dependencies [247d155]
- Updated dependencies [bf811d2]
- Updated dependencies [a00b56f]
- Updated dependencies [aee0f85]
- Updated dependencies [f1d2e7b]
- Updated dependencies [f1d2e7b]
- Updated dependencies [f1d2e7b]
- Updated dependencies [042de7c]
- Updated dependencies [042de7c]
- Updated dependencies [2ca6d03]
- Updated dependencies [2ca6d03]
- Updated dependencies [2ca6d03]
- Updated dependencies [f1d2e7b]
- Updated dependencies [f1d2e7b]
- Updated dependencies [f1d2e7b]
- Updated dependencies [f1d2e7b]
- Updated dependencies [146cfa7]
- Updated dependencies [8c1f67f]
- Updated dependencies [8c1f67f]
- Updated dependencies [d48ec23]
- Updated dependencies [d48ec23]
- Updated dependencies [146cfa7]
- Updated dependencies [a5bfa04]
- Updated dependencies [3b7de79]
- Updated dependencies [3b7de79]
- Updated dependencies [a5bfa04]
- Updated dependencies [8f5f6eb]
- Updated dependencies [8f5f6eb]
- Updated dependencies [8f5f6eb]
- Updated dependencies [05eb61c]
- Updated dependencies [11f2112]
- Updated dependencies [e8d68e8]
- Updated dependencies [a0561bf]
- Updated dependencies [e311684]
- Updated dependencies [fdd4f00]
- Updated dependencies [4f87b2c]
- Updated dependencies [cc6d025]
- Updated dependencies [4a08a65]
- Updated dependencies [320a5ad]
- Updated dependencies [0ba3911]
- Updated dependencies [50a51a7]
- Updated dependencies [d3282e1]
- Updated dependencies [109b4fd]
- Updated dependencies [aea65c3]
- Updated dependencies [0ba3911]
- Updated dependencies [546aeb0]
- Updated dependencies [a5bfa04]
- Updated dependencies [ecc3ad4]
- Updated dependencies [a2b7e08]
- Updated dependencies [172d927]
- Updated dependencies [60330e1]
- Updated dependencies [f6850e3]
- Updated dependencies [a5bfa04]
- Updated dependencies [1e986f7]
- Updated dependencies [f6850e3]
- Updated dependencies [c0cd59e]
- Updated dependencies [515cadd]
- Updated dependencies [2df32db]
- Updated dependencies [247d155]
- Updated dependencies [42c7194]
- Updated dependencies [c1b9f91]
- Updated dependencies [055e7a4]
- Updated dependencies [493e7ca]
- Updated dependencies [eceeb1b]
- Updated dependencies [c1d3342]
- Updated dependencies [a5bfa04]
- Updated dependencies [a5bfa04]
- Updated dependencies [d48ec23]
  - @cosmicdrift/kumiko-framework@0.428.0
  - @cosmicdrift/kumiko-types@0.428.0
  - @cosmicdrift/kumiko-guards@0.428.0

## 0.427.0

### Patch Changes

- 268beed: Dependency round: hono 4.13.22 (security fixes), the meilisearch peer range is `^0.63.0`, and the remaining minor/patch updates. Scaffolded apps pin Bun 1.4.5 and Biome 2.6.9. Managed workflows render the infra reusables at `reusables-v3.0.0`, and the image build pin moves to the same tag.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: hono 4.13.22, meilisearch peer ^0.63.0, Bun 1.4.5 and Biome 2.6.9 pins
  detail: hono moves to 4.13.22 for the open security advisories. The optional meilisearch peer range is `^0.63.0`; apps on 0.62 only see a peer warning and move with their own dependency update. Scaffolded apps pin Bun 1.4.5 and Biome 2.6.9.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: breaking
  title: Managed workflows render the infra reusables at reusables-v3.0.0 and need the org secret GH_PACKAGES_READ_TOKEN
  detail: When `kumiko.deploy.infraRef` is unset, managed ci.yml and release.yml render the infra reusables at `reusables-v3.0.0`, and the image build pin moves to the same tag, so installs, tests and the image build get the read-only package token instead of the write PAT. Generated workflows pass `secrets: inherit`; without the org secret `GH_PACKAGES_READ_TOKEN` (classic PAT, `read:packages` only) visible to the repo, `_app-deploy` stops with "GH_PACKAGES_READ_TOKEN missing".
  migration: Before regenerating the managed files with the bump, make the org secret GH_PACKAGES_READ_TOKEN visible to the repo; or set `kumiko.deploy.infraRef` to keep the previous reusables tag.
  affects: kumiko.deploy.infraRef, managed workflows
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: scheduleCronJobs: false keeps cron jobs off the wall clock in a test stack
  detail: `createJobRunner` and `setupTestStack({ jobs })` take `scheduleCronJobs: false`. Cron jobs then get no schedule, so a test on a manual clock is not hit by a real cron tick halfway through; the test dispatches the job itself. Default stays on.
  -->
- a0c23e8: `@cosmicdrift/kumiko-testing/video` ships the feature-short template.
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: Feature-short template in the video subpath
  detail: `runShorts(shorts, shortsDir)` records every `ShortDefinition` as a 30 to 40 second clip (problem, title, three app shots, benefit, outro) in German and English, with the Kumiko wordmark and the AI-voice notice. A short is one folder with `short.ts` and `text.{de,en}.yaml`. `downloadShortAssets` fetches music and panels from the media bucket into `<shortsDir>/.cache/assets`, and `moveShortSubtitlesToTop` moves the subtitles clear of the caption strip. `defineShorts` returns the plain video definitions. Stage scenes are laid out at 1920x1080 and the video has that size, app shots are recorded at a 1280x720 viewport so the app text stays readable. Long titles wrap onto two lines. The strip text under each shot keeps clear of the player badge on both sides and shrinks until it fits one line, so keep it a short headline and leave the full sentence to narration and subtitles.
  -->
- 853f844: Log redaction, the custom CSS filter, string trims and text parsing no longer slow down quadratically on long runs of the same characters; results are unchanged.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Log redaction, CSS filter and string trims scan long inputs once
  detail: URL and email redaction in logs, the custom CSS function check, trailing slash, dash, equals and newline trims, and several parsers in the CLI, dev server and guards rescanned long runs of the same characters once per character. They now scan each run once. Output is unchanged.
  -->
- 6c88bd7: Template editor: the date format control is hidden only when the editor knows its date variables and the variable is not one of them, a set date style stays editable, and date item fields of repeat rows no longer mark a top-level variable of the same name (`dateVariableNames` now returns `list.field` for item fields). A pasted table cell with line breaks keeps its lines. Entity row repair logs error kinds instead of messages. Short recordings read their panels per scene, and `ShortTexts.hook` is a three-line tuple.
  
  <!-- kumiko-changes
  feature: template-resolver
  type: fix
  title: Date format control and table paste keep their data
  detail: The date format control stays available in editors without a variable schema and for variables that already carry a style. Date item fields of repeat rows are keyed as list.field, so they no longer switch a top-level variable of the same name to a date. Pasted table cells split at line breaks. dateVariableNames now returns list.field keys for item fields; callers that pass its result to the editor need no change.
  -->
- 909c26c: kumiko-upgrade no longer stops with "invalid codemod path" on apps older than 0.418: changelog entries whose codemod script was removed no longer carry a codemod path.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: kumiko-upgrade no longer aborts on removed codemods
  detail: Changelog entries whose codemod script was deleted no longer carry a codemod path, so `kumiko-upgrade --apply` from an older marker runs through instead of stopping with "invalid codemod path". Breaking entries among them show up as manual steps. Nothing to do.
  -->
- Updated dependencies [c3994b1]
- Updated dependencies [4c23c5e]
- Updated dependencies [9c25606]
- Updated dependencies [4c23c5e]
- Updated dependencies [e86a633]
- Updated dependencies [af73a16]
- Updated dependencies [e86a633]
- Updated dependencies [341f713]
- Updated dependencies [726c8b6]
- Updated dependencies [50c4902]
- Updated dependencies [268beed]
- Updated dependencies [0963398]
- Updated dependencies [e86a633]
- Updated dependencies [3ecf59e]
- Updated dependencies [7996893]
- Updated dependencies [184b0f3]
- Updated dependencies [4096b8d]
- Updated dependencies [23e3d73]
- Updated dependencies [c3994b1]
- Updated dependencies [7996893]
- Updated dependencies [c3994b1]
- Updated dependencies [23e3d73]
- Updated dependencies [fef2abd]
- Updated dependencies [66083e4]
- Updated dependencies [23e3d73]
- Updated dependencies [0963398]
- Updated dependencies [c3994b1]
- Updated dependencies [f42def8]
- Updated dependencies [3d83cc7]
- Updated dependencies [c3994b1]
- Updated dependencies [853f844]
- Updated dependencies [0eec1dd]
- Updated dependencies [e86a633]
- Updated dependencies [909e7da]
- Updated dependencies [c3994b1]
- Updated dependencies [ee0e378]
- Updated dependencies [4c23c5e]
- Updated dependencies [24673cd]
- Updated dependencies [e86a633]
- Updated dependencies [623e88d]
- Updated dependencies [e7a3b4b]
- Updated dependencies [6873209]
- Updated dependencies [51ea6b3]
- Updated dependencies [81b60cf]
- Updated dependencies [f71b685]
- Updated dependencies [034add9]
- Updated dependencies [4096b8d]
- Updated dependencies [23e3d73]
- Updated dependencies [42c9d22]
- Updated dependencies [39aca71]
- Updated dependencies [51ea6b3]
- Updated dependencies [4c23c5e]
- Updated dependencies [8e8e08d]
- Updated dependencies [5ee6f36]
- Updated dependencies [3e00c72]
- Updated dependencies [3c4d3bd]
- Updated dependencies [7789ce5]
- Updated dependencies [a316ed9]
- Updated dependencies [e5e2407]
- Updated dependencies [b1eb9f1]
- Updated dependencies [f64d166]
- Updated dependencies [a77f453]
- Updated dependencies [195af25]
- Updated dependencies [dc0bceb]
- Updated dependencies [5a1fe99]
- Updated dependencies [d440709]
- Updated dependencies [80c69ef]
- Updated dependencies [1fff5d3]
- Updated dependencies [909c26c]
- Updated dependencies [e4d3302]
  - @cosmicdrift/kumiko-framework@0.427.0
  - @cosmicdrift/kumiko-types@0.427.0
  - @cosmicdrift/kumiko-guards@0.427.0

## 0.426.1

### Patch Changes

- 70b9411: Review fixes for the upgrade CLI, deploy Dockerfiles, PDF rasterizing, the changes fold and the video runner.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Upgrade CLI canary baseline, multi-arch Dockerfiles, changes fold
  detail: `kumiko-upgrade` treats a canary release as already handled only when no marker exists and the baseline is the installed canary; an explicit `--from <canary>` or an unreadable marker keeps the codemods and manual steps of that release pending, and the invalid-version message names the prerelease format. The production Dockerfile install (scaffold template and `docker/Dockerfile`) runs with `--ignore-scripts` so a build on another CPU cannot leave host-architecture binaries in the image; apps that need a lifecycle script must run it in the runtime stage. The release train also moves the `next` dist-tag to the release when `next` still points at an older canary. `changes fold` formats `changes.json` in memory and writes only after every file formatted. The registered video e2e port of one consumer app moves to 4353 because a recipe already used the old one. The puppeteer service refuses to extract embedded images when a PDF lists more than 200 of them or more than 50 megapixels in total.
  -->
- 451d29a: Fix video stage CSS broken by a rename codemod, caret and generic highlighting in the editor stage.
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: video stages render valid CSS again
  detail: justify-content and box-sizing were damaged to contentHtml variants, so the terminal body was not bottom-anchored. The editor stage keeps its caret when the last typed line is whitespace and colours generics like Array<string> as types. Regression tests cover the stage CSS.
  -->
- Updated dependencies [56161fd]
- Updated dependencies [ac3d140]
- Updated dependencies [c1387f3]
- Updated dependencies [70b9411]
- Updated dependencies [70345d9]
- Updated dependencies [86afac6]
- Updated dependencies [2377b8b]
- Updated dependencies [35806b4]
  - @cosmicdrift/kumiko-framework@0.426.1
  - @cosmicdrift/kumiko-types@0.426.1
  - @cosmicdrift/kumiko-guards@0.426.1

## 0.426.0

### Patch Changes

- e83d721: `defineVideo` accepts a video without `voice`: it renders silent, with no texts, no TTS call, no audio track and a `<locale>.jpg` poster next to the MP4.
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: Silent videos in the video generator
  detail: `voice` is now optional on `defineVideo`. A video without it needs no `text.<locale>.yaml` and no `OPENROUTER_API_KEY`, lasts exactly as long as its scene actions, gets no 500 ms lead-in, no subtitles file and no AI-voice notice, is muxed with `-an`, and writes a first-frame poster `out/<locale>.jpg`. `music` without `voice` is rejected. Voiced videos are unchanged.
  -->
- Updated dependencies [2e9782d]
- Updated dependencies [1f0d1da]
  - @cosmicdrift/kumiko-types@0.426.0
  - @cosmicdrift/kumiko-framework@0.426.0
  - @cosmicdrift/kumiko-guards@0.426.0

## 0.425.1

### Patch Changes

- e960a41: The release writes changes.json in Biome's format, so a version commit with `affects` lists passes the lint step.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: The release writes changes.json in Biome's format
  -->
- Updated dependencies [e960a41]
  - @cosmicdrift/kumiko-framework@0.425.1
  - @cosmicdrift/kumiko-guards@0.425.1
  - @cosmicdrift/kumiko-types@0.425.1

## 0.425.0

### Minor Changes

- 34cf35e: `updateRows` and `deleteRows` throw on an event-sourced entity table unless the test passes `{ projectionOnly: reason }`, like `seedRow` already does.
  
  <!-- kumiko-changes
  feature: testing
  type: breaking
  title: updateRows and deleteRows refuse event-sourced entity tables without a reason
  detail: `seedRow` and `seedRows` already refused an `r.entity` table without `{ projectionOnly }`, but `updateRows` and `deleteRows` changed such rows silently, so a test could set up projection state that no event history produces and that a rebuild undoes. Both now take an optional last `options` argument and throw synchronously on an event-sourced entity table unless `options.projectionOnly` names the scenario. The error points to `updateRowViaEventStore` or `deleteRowViaEventStore`. Tables without event sourcing are unaffected.
  migration: Calls of `updateRows(db, table, set, where)` or `deleteRows(db, table, where)` on an `r.entity` table switch to `updateRowViaEventStore` / `deleteRowViaEventStore`, or pass `{ projectionOnly: "<scenario>" }` as the last argument when the event-less change is the point of the test.
  affects: updateRows, deleteRows
  -->
- 34cf35e: Direct env writes in tests are ratcheted; `withEnvForEachTest` and `withEnvForSuite` set env around tests.
  
  <!-- kumiko-changes
  feature: guards
  type: breaking
  title: test-env-writes ratchet and suite env helpers
  detail: The new guard `test-env-writes` counts direct writes to `process.env` and `Bun.env` in test files (assignment, `delete`, `Object.assign`) and freezes them in `.kumiko-test-env-writes-baseline.json`. `@cosmicdrift/kumiko-testing/helpers` adds `withEnvForEachTest(overrides)` and `withEnvForSuite(overrides)`, which set and restore env per test or per describe block; register them before any `beforeAll` that reads the env.
  migration: Run `kumiko-guards guards --write-baseline --guard="test-env-writes"` once, then move direct writes to `withEnv`, `withEnvForEachTest` or `withEnvForSuite`.
  affects: process.env, Bun.env
  -->
- 34cf35e: `kumiko ports` also scans apps under `<repo>/apps/*`, and the scaffolded Playwright config reads its port from kumiko.config.ts.
  
  <!-- kumiko-changes
  feature: guards
  type: fix
  title: Port registry sees nested apps
  detail: The workspace port scan now also reads `<child>/apps/*/kumiko.config.ts` when the child itself has no config, so a monorepo app such as `timeline-murder/apps/server` takes part in the collision check.
  -->
  
  <!-- kumiko-changes
  feature: testing
  type: breaking
  title: Scaffolded Playwright config uses ports.e2e
  detail: The generated `playwright.config.ts` imports the app's kumiko.config.ts and passes `appConfig.ports.e2e`, so the e2e port is declared once. `renderTestSetup` no longer takes `port`, and `SCAFFOLD_E2E_PORT` is no longer exported.
  migration: Existing apps write `import appConfig from "./kumiko.config";` and `defineAppE2eConfig({ port: appConfig.ports.e2e })` in playwright.config.ts. Callers of `renderTestSetup` drop the `port` argument.
  affects: renderTestSetup, SCAFFOLD_E2E_PORT, defineAppE2eConfig
  -->
- 34cf35e: The public `createTenantDb` builds only tenant-mode handles; system mode, `grants` and handles on an `unsafeRaw()` runner are framework-internal.
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: createTenantDb on the db subpath is tenant-only
  detail: `createTenantDb` from `@cosmicdrift/kumiko-framework/db` takes `{ db, tenantId, tracer?, meter?, signal?, mode?: "tenant" }` and always builds a tenant-mode handle. `mode: "system"`, `reason` and `grants` are no longer accepted there. The full function lives in `@cosmicdrift/kumiko-framework/internal/row-level-security` for framework packages and in `@cosmicdrift/kumiko-testing/helpers` for tests, and the guard `internal-subpath-imports` keeps the helpers export out of production files. The public `createTenantDb` throws `AccessDeniedError` when its runner comes from `ctx.db.unsafeRaw()`, `ctx.db.unsafeRawAllTenants()` or `ctx.systemDb.unsafeRaw(reason)`, also for a transaction, savepoint or reserved connection opened on such a runner, and `scopeTenantDbToTenant` throws `AccessDeniedError` when it would move a tenant-mode handle to another tenant. Declared cross-tenant access stays on `r.systemScope()` with `ctx.systemDb.acknowledgeCrossTenant(reason)`, the escape hatch grant `crossTenantReads` with `ctx.crossTenantReads`, and `ctx.tenants.writeTarget(tenantId)`.
  migration: Handlers, hooks and jobs that built `createTenantDb({ mode: "system", ... })` or `createTenantDb({ db: ctx.db.unsafeRaw(), tenantId })` for another tenant move to `r.systemScope()` with `ctx.systemDb.acknowledgeCrossTenant(reason)`, to `ctx.crossTenantReads` for reads, or to `ctx.tenants.writeTarget(tenantId)` for SystemAdmin writes into one tenant. Boot code, backfills and CLIs that hold a `DbConnection` call `createTenantDb({ db, tenantId })` once per target tenant. Tests that need `mode: "system"` or `grants` import `createTenantDb` from `@cosmicdrift/kumiko-testing/helpers`.
  affects: createTenantDb, scopeTenantDbToTenant
  -->
- 34cf35e: The video tooling moves from `@cosmicdrift/kumiko-testing/e2e` to `@cosmicdrift/kumiko-testing/video`.
  
  <!-- kumiko-changes
  feature: testing
  type: breaking
  title: Video tooling on its own subpath
  detail: `defineVideo`, `runVideos`, `editorStage`, `terminalStage`, `findVideoTextGaps`, `loadVideoTexts`, `DEFAULT_TTS_MODEL` and their types (`VideoDefinition`, `VideoScene`, `VideoSceneContext`, `VideoTools`, `VideoVoice`, `EditorLine`, `EditorStageOptions`, `PreviewBox`, `PreviewStage`, `StagePreview`, `StagePreviewCard`, `RunVideosOptions`, `StageOutputLine`, `StageTone`, `TerminalCommand`, `TerminalStageOptions`, `TypedStage`) are exported from `@cosmicdrift/kumiko-testing/video` and no longer from `./e2e`, so e2e specs do not load the video pipeline.
  migration: Import the video API from `@cosmicdrift/kumiko-testing/video`.
  affects: defineVideo, runVideos, editorStage, terminalStage, findVideoTextGaps, loadVideoTexts, DEFAULT_TTS_MODEL, VideoDefinition, VideoScene, VideoTools, VideoVoice, EditorLine, EditorStageOptions, PreviewBox, PreviewStage, StagePreview, RunVideosOptions, StageOutputLine, StageTone, TerminalCommand, TerminalStageOptions, TypedStage
  -->

### Patch Changes

- 34cf35e: `@cosmicdrift/kumiko-testing/e2e` exports `SERVICE_ENV_DEFAULTS`, the local service URLs and keys of the test stack.
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: SERVICE_ENV_DEFAULTS from kumiko-testing/e2e
  detail: `defineAppE2eConfig` keeps Meilisearch opt-in and hands the webServer only the service env it owns, so an app whose boot requires `MEILI_MASTER_KEY` or derives a value from `DATABASE_URL` in its Playwright config had no local default and failed to start unless the shell exported the values. Such an app now passes `MEILI_URL: process.env["MEILI_URL"] ?? SERVICE_ENV_DEFAULTS.MEILI_URL` (and the like) in `env`; shell and CI values still win.
  -->
- 34cf35e: `defineAppE2eConfig` stops the e2e server with SIGTERM, so the dev server removes its job queues from Redis.
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: E2E server shuts down cleanly and leaves no job queues in Redis
  detail: Playwright ended the webServer with SIGKILL, so the dev server never ran its shutdown and every e2e run left its per-boot `bull:kumiko-dev-*` keys in the shared Redis. The webServer now gets SIGTERM with a 10 second grace period before Playwright kills it.
  -->
- 34cf35e: `defineAppE2eConfig` no longer hands Playwright `NaN` workers when `availableParallelism()` returns no usable number.
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: E2E worker count falls back to os.cpus()
  detail: Under Bun, `availableParallelism()` reads `globalThis.navigator`; a library that replaces it (pdfjs did in an app) made the result `NaN`, and Playwright hung without a message on "NaN workers". `resolveE2eWorkers` now falls back to `os.cpus().length` and throws a clear error naming `KUMIKO_E2E_WORKERS` when neither source yields a positive integer. A set `KUMIKO_E2E_WORKERS` still wins and needs no CPU count. Nothing to do for apps.
  -->
- 34cf35e: The file routes honour the read access of the field a file is attached to, and field read rules the framework cannot enforce fail at boot.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: A file in a read-restricted field stays closed to readers of the record without access to the field
  detail: The default file guard let everyone who may read a record download its attached files, even when the field holding the file has an `access.read` rule the caller does not pass. When a file field of the entity (or one of its embedded file sub-fields) declares a read rule, the record's detail query must now return the file in one of its file fields for the caller; the query strips unreadable fields, so the same rule decides for the field and its file. The field that holds the file decides, also after a save moved it between the record's fields. A save may move a file id from another file field (or embedded file sub-field) of the record only for a writer who may read that source field; otherwise the save fails with a validation error on the target field, so a writer cannot lift a file out of a field closed to them. This also holds for a privileged role that may download the file but does not pass the source field's rule, between rows of a list field whose file sub-field has its own read rule (list rows have no stable id, so a file the writer cannot read keeps its row index; reordering the rows, or inserting or deleting a row before it, leaves it at that index, and a save that shortens the list past it is refused), and for an upload bound to the record for a restricted field that no field holds yet (unless the writer uploaded it). `file_refs` records only the top-level field, so an upload bound to an embedded field whose file sub-field has its own read rule may be named only by its uploader, in any field, and a system save that did not upload it is refused as well. Rewriting the column a row's read rule points at follows that column's write rule, as on a top-level field. Keeping a file in its own field is unchanged. This covers `GET /files/:id`, `/files/:id/meta`, `/files/meta`, `/files/:id/download-url`, `/files/:id/variant/:name` and `canCallerReadFileRef`. Uploaders and privileged roles (`TenantAdmin`, `Admin`, `SystemAdmin` by default) keep their access; on a `record-only` entity type the field rule applies to privileged roles too. Files of fields without a read rule, uploads without a target field and custom `accessGuard`s behave as before.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Field read rules the framework cannot enforce fail at boot
  detail: An entity carried by a projection (`r.projection({ entity })`) accepted `access.read`, `writeOnly` and `access.read` on embedded sub-fields, but its queries are hand-written and the framework only strips fields of `r.entity` entities, so every reader of the row saw the field and the file guard released its files. Such a field now fails at boot (`projection/entity-field-read-rule`), on every entity a projection carries other than the `r.entity` of its own source (array source, a separate entity over an `r.entity` stream, a read model), also in `setupTestStack`. A separate entity that reuses the source entity's `fields` object under another name or table counts as separate. The entity-level `access.read` of a read model is unchanged. The cross-tenant file read asks only whether the declared query returns the record, so an entity with `crossTenantFileRead` and a file field (or embedded file sub-field) with an `access.read` rule fails at boot (`files/cross-tenant-read-restricted-file-field`); fields added by a registrar extension through `extendSchema` count, checked when the registry is built. `crossTenantFileRead` on a read-model entity, which the file routes already honour, is validated at boot with the same rules as on an entity (reason, registered query, no read-restricted file field); on a projection entity the file routes never look up (array source, or a source stream that an `r.entity` of the app registers) it fails at boot (`files/cross-tenant-read-unseen-projection-entity`) instead of being ignored. A field that a registrar extension adds through `extendSchema` with `access.read` or `writeOnly` now counts for the registry check too, so a query handler of that feature that is not bound to an entity must declare `resultEntity` or `unfilteredResult`, as for the entity's own fields.
  migration: For `projection/entity-field-read-rule`, drop the field's `access.read` or `writeOnly` on the read-model entity and restrict the read model's query access instead, or keep the field on an `r.entity`. For `files/cross-tenant-read-restricted-file-field`, drop the file field's `access.read` or the entity's `crossTenantFileRead`. For `files/cross-tenant-read-unseen-projection-entity`, move `crossTenantFileRead` to the `r.entity` of the source stream. For the `resultEntity` error, add `resultEntity` (or `unfilteredResult` with a reason) to the query handler the error names.
  affects: r.projection, crossTenantFileRead, extendSchema, resultEntity
  -->
- 34cf35e: The unused entity cache is removed.
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Entity cache removed
  detail: `createEntityCache`, `EntityCacheOptions`, the `EntityCache` type with its `@cosmicdrift/kumiko-types/entity-cache` subpath, `ctx.services.entityCache`, `AppContext.entityCache` and the `entityCache` option of `createEventStoreExecutor` are removed. No handler, executor or app passed the cache to an executor, so `detail`, `list` and the write verbs never used it in production, and a cache hit would still have needed the ownership and stream-version probe on the database. `runProdApp`, the worker boot and the test stack no longer build it, and nothing writes the Redis prefix `kumiko:cache:` any more.
  migration: Remove `entityCache` from hand-built `AppContext` objects and from `createEventStoreExecutor` options. Code that read `ctx.services.entityCache` reads the row through the executor or a query handler.
  affects: entityCache, EntityCache, kumiko-types/entity-cache, kumiko:cache:
  -->
- 34cf35e: `expectRoleRestrictedHandlersDenyForeignRole` expects 404 not_found from dispatchOnly write handlers.
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: Access contract accepts dispatchOnly handlers
  detail: A write handler with `dispatchOnly: true` is not reachable over HTTP, so the HTTP entry answers it with the 404 not_found of an unknown handler before any role check. `expectRoleRestrictedHandlersDenyForeignRole` from `@cosmicdrift/kumiko-testing/helpers` now requires exactly that 404 not_found for role-restricted dispatchOnly handlers and still requires 403 access_denied from every other role-restricted handler. A dispatchOnly handler that answers over HTTP anyway, or a regular handler that answers 404, is reported as a deviation.
  -->
- 34cf35e: `TEST_TIMEOUT_MS.dom` is 5000 ms, and the scaffolded `test:dom` script reads it.
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: One DOM test budget of 5 s
  detail: DOM tests (`*.test.tsx`) had three budgets: 5 s in the framework's own `test:dom`, 15 s in `TEST_TIMEOUT_MS.dom` and in the local check pipeline, and the unit constant in the scaffolded `test:dom` script. `TEST_TIMEOUT_MS.dom` is now 5000 and the scaffold reads `TEST_TIMEOUT_MS.dom`, so a DOM test gets the same budget in the scaffold, the check pipeline and CI. The scaffold output does not change, because the unit budget is 5000 too.
  migration: Apps whose `test:dom` script passes `--timeout=15000` switch to `--timeout=5000` and speed up DOM tests that need longer instead of raising the budget.
  -->
- 34cf35e: `waitForWrite` waits for one write type in e2e tests, and `defineAppE2eConfig` passes the local MinIO as `S3_*` to the app server.
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: waitForWrite and S3 env for e2e app servers
  detail: `@cosmicdrift/kumiko-testing/e2e` exports `waitForWrite(page, writeType)`, which resolves with the `/api/write` response of that write type and fails with the response body when the status is 400 or higher, so a rejected write fails at the save instead of at a later visibility timeout. `defineAppE2eConfig` now also passes `S3_ENDPOINT`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_BUCKET`, `S3_REGION` and `S3_FORCE_PATH_STYLE=true` to the web server, derived from the resolved `MINIO_*` values with the same precedence (shell, then the app's `.env`, then the local default). The file provider is still chosen by `FILE_STORAGE_PROVIDER`. `managed-pages` exports `PAGE_UPDATE_HANDLER` for e2e tests.
  migration: Apps that mapped `MINIO_*` to `S3_*` in their `playwright.config.ts` remove that mapping and keep only `FILE_STORAGE_PROVIDER`. Local copies of `waitForWrite` switch to the export.
  -->
- 34cf35e: `meiliAvailable()` and `liveMeiliConnection()` in `@cosmicdrift/kumiko-testing/helpers` replace the local Meilisearch probes in live search tests.
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: One Meilisearch availability check for live tests
  detail: Seven integration test files each had their own `/health` probe, and one of them skipped its live tests silently even when the CI job set `REQUIRE_MEILI=1`. `meiliAvailable()` probes `MEILI_URL` (default from the local service defaults), returns false when Meilisearch is down so the suite can `describe.skipIf`, and throws when `REQUIRE_MEILI=1` is set. `liveMeiliConnection()` returns the URL and master key the tests connect with.
  -->
- 34cf35e: `@cosmicdrift/kumiko-testing/helpers` exports `fakePooledClientFailingWith` for closed-connection retry tests.
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: Typed fake pooled client for closed-connection retry tests
  detail: `fakePooledClientFailingWith(failures, row)` returns a `FakePooledClient`, a `RawDbClient` with `options.max` 1 that throws the given errors on its first reads and then answers `[row]`. It records every read in `calls` (`sql`, `params`). Pair it with `captureClosedConnectionError()` to prove that a query helper built on `unsafeReadRetrying` retries. The framework's event-store and projection-rebuild tests and the custom-fields and form-draft tests use it instead of local copies with `as never` casts.
  migration: Local fake clients in app retry tests can switch to `fakePooledClientFailingWith`; `calls` is an array, so `calls` counters become `toHaveLength`.
  -->
- cdbf386: Query handlers accept `dispatchOnly: true`: server code still dispatches them, the HTTP entry answers 404.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: dispatchOnly query handlers
  detail: `r.queryHandler`, `defineQueryHandler` and `definePagedQueryHandler` take `dispatchOnly?: boolean`, with the same meaning as on write handlers. POST /api/query and the xlsx screen export answer a dispatch-only query with the 404 of an unknown handler; `ctx.dispatch.query` and `queryAs`, jobs and server routes still run it with the calling user. Such a query is never an agent tool (also not as a registry-derived list/get tool), grants no `/api/sse` live signals, and boot rejects it together with `agent.expose: true`. Boot also rejects every query reference the browser loads when it names a dispatch-only query (rule `query/dispatch-only-on-screen`): the query of a screen or dashboard panel, an `optionsQuery` on a form, config-key or reference field, the list query of a reference field or reference facet target, a select `optionsAvailabilityQuery` and a `table.summaryRow` query. `/api/schema` leaves it out of the live entities. `dispatchOnly` closes the HTTP entry only: its access rule still counts as a read grant on the entity for linked lists (parentRef rows) and derived values. The API docs for personal access tokens leave out dispatch-only queries and writes, since a token can never call them. `expectRoleRestrictedHandlersDenyForeignRole` expects 404 `not_found` for a dispatch-only query.
  migration: A query that only a server flow may run (for example one that returns decrypted personal data after the flow checked a token) declares `dispatchOnly: true`. Clients that call it over /api/query get 404 afterwards.
  -->
- 34cf35e: The e2e teardown also drops Meilisearch indexes of earlier runs that are older than a day.
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: e2e teardown sweeps Meilisearch indexes of killed runs
  detail: Besides the indexes of its own run, the global teardown of `defineAppE2eConfig` now drops every index whose uid starts with `e2e_` and whose `createdAt` is more than 24 hours old, across all pages of the index listing. Indexes of aborted runs, of configs that replaced `globalTeardown` and of indexes created while a teardown was running no longer pile up; the next teardown a day later removes them. Younger `e2e_` indexes stay, so parallel runs keep theirs, and indexes without the `e2e_` prefix are never touched. A failed delete of an old index is written to stderr and does not fail the run.
  -->
- 34cf35e: A fresh demo app passes `kumiko check` again: its run-config test asserts the task handlers by name, and template-resolver labels the fields of `create-variant`.
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: Fresh apps pass the weak-assertions guard and the agent lint
  detail: The demo starter's `src/__tests__/run-config.test.ts` checked the task handlers only with `toBeDefined()`, so the `weak-assertions` guard failed a new app that has no baseline yet. It now asserts that the registered write and query handler names contain the task handlers. template-resolver's `create-variant` handler had no field labels, which made `kumiko agent lint` fail in every app that mounts template-resolver; it now ships labels in en, de and es.
  -->
- 34cf35e: `defineProdBootE2eConfig` boots the built `dist-server/server.js` against a database migrated by `dist-server/kumiko.js schema apply`, and `expectProdBootSecure` checks CSP, security headers and `/health` on it.
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: Prod-boot e2e on the built server bundle
  detail: `defineProdBootE2eConfig({ port, env?, serverEntry?, cliEntry?, testDir? })` returns a Playwright config with one webServer: it recreates the empty database `kumiko_prod_boot_<port>`, runs the built CLI's `schema apply` like the migrate initContainer, then imports the built server with `NODE_ENV=production`. Throwaway `PLATFORM_KEK`, `KUMIKO_BLIND_INDEX_KEY` and `SMTP_HOST` values are set unless the app env names them; `SUBJECT_KEYS_DATABASE_URL` defaults to the fresh database. `expectProdBootSecure(page)` asserts status 200, a `content-security-policy` header, `x-content-type-options: nosniff` and no CSP violation on `/`, and status 200 on `/health`.
  migration: Add `playwright.prod-boot.config.ts` with `defineProdBootE2eConfig` and the app's port from `samples/e2e/e2e-ports.ts`, add one spec in `e2e-prod-boot/` that calls `expectProdBootSecure(page)`, and run that config after the app build.
  -->
- 34cf35e: Executor writes run the app's custom projections on every TenantDb built over an app connection, including multi-stream projection applies, raw transactions and forget hooks.
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: App connections carry their projection registry
  detail: The prod boot, the worker boot and `setupTestStack` bind both database pools to the app registry with the new `bindAppProjectionRegistry(connection, registry)` from `@cosmicdrift/kumiko-framework/db`. Every transaction, savepoint and reserved connection derived from them inherits it, so `createTenantDb({ db: tx, ... })` inside a multi-stream projection apply or a raw `transaction()` runs the custom projections of an executor write, as the dispatcher's own TenantDb already did. User-data delete and export hooks get a TenantDb with the registry, so `executor.forget(id, user, ctx.db)` in a forget hook also clears child projections for the `<entity>.forgotten` event. Binding a connection to a second, different registry throws. Connections that are never bound (CLI tools, a bare `createTestDb`) keep skipping custom projections.
  migration: Remove manual `runProjectionsForEvent(...)` calls that follow an executor write (create, update, delete, forget) on a TenantDb built over an app connection, together with the `unsafeRaw()` grant and escape hatch they needed; the executor has already projected that event object, so the manual call is a no-op. Raw `append(...)` plus `runProjectionsForEvent` stays as it is.
  affects: runProjectionsForEvent
  -->
- 34cf35e: The free query helpers (`selectMany`, `fetchOne`, `insertOne`, `insertMany`, `updateMany`, `upsertOnConflict`, `upsertByPk`, `insertOnConflictDoNothing`, `incrementCounter`, `assertExistsIn`) check their table and db arguments and no longer return `any` rows.
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Free query helpers are typed
  detail: `TableLike` was `EntityTableMeta | any`, `AnyDb` was `DbRunner | unknown` and rows defaulted to `any`, so the type check was off for every free query call. `TableLike` is now `SchemaTable | EntityTableMeta`, `AnyDb` is `DbRunner | TenantDb`, and the default row is `Record<string, unknown>`. `selectMany` and `fetchOne` derive the row from a table built from an entity, like the TenantDb methods already do. `read.findOne` and `read.findMany` steps take a typed table, and the test stack exposes `db` as `DbConnection`.
  migration: Type errors show every affected call. A call on a table built from an entity needs no change, its row is derived. On a hand-built table pass the row type, `selectMany<{ readonly jobName: string }>(db, table, where)`, or read a single field as `row["jobName"]`. Type `db` parameters of your own helpers as `DbConnection`, `DbRunner` or `TenantDb` instead of `unknown`. Take row lists as `readonly Row[]`.
  affects: selectMany(, fetchOne(, insertOne(, insertMany(, updateMany(, upsertOnConflict(, upsertByPk(, insertOnConflictDoNothing(, incrementCounter(, assertExistsIn(, TableLike, AnyDb
  -->
- 34cf35e: `*.build.integration.test.ts` is its own test class, run by `kumiko-testing integration --build`.
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: Build tests get their own class and budget
  detail: Integration tests that run bun install, a build or a Docker image in a subprocess move to `*.build.integration.test.ts`. `kumiko-testing integration` skips them, `kumiko-testing integration --build` runs only them with `TEST_TIMEOUT_MS.build` (180 s), and `test:build` is a known app script. Apps run them in their own CI job instead of the normal integration lane, so a registry stall no longer slows every pull request.
  -->
- 34cf35e: The test stack aligns the kumiko_app role once per process instead of once per test database.
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: Application role is aligned once per process
  detail: createTestDb and the template build ran ALTER ROLE on kumiko_app for every test database. Parallel workers raced on it ("tuple concurrently updated") and every lost race wrote the statement to the Postgres server log. The role is now created or realigned once per process and database server.
  -->
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [cdbf386]
- Updated dependencies [cdbf386]
- Updated dependencies [cdbf386]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [f144056]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [f144056]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [f144056]
- Updated dependencies [4bc40f3]
- Updated dependencies [4bc40f3]
- Updated dependencies [4bc40f3]
- Updated dependencies [6f043fa]
- Updated dependencies [a44b984]
- Updated dependencies [007d227]
- Updated dependencies [a44b984]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [3f3bb46]
  - @cosmicdrift/kumiko-guards@0.425.0
  - @cosmicdrift/kumiko-framework@0.425.0
  - @cosmicdrift/kumiko-types@0.425.0

## 0.424.1

### Patch Changes

- Updated dependencies [557fd97]
- Updated dependencies [3bcef0e]
  - @cosmicdrift/kumiko-types@0.424.1
  - @cosmicdrift/kumiko-framework@0.424.1
  - @cosmicdrift/kumiko-guards@0.424.1

## 0.424.0

### Patch Changes

- Updated dependencies [acd7c43]
  - @cosmicdrift/kumiko-framework@0.424.0
  - @cosmicdrift/kumiko-guards@0.424.0
  - @cosmicdrift/kumiko-types@0.424.0

## 0.423.0

### Patch Changes

- Updated dependencies [ed97ac9]
- Updated dependencies [900d7b0]
  - @cosmicdrift/kumiko-framework@0.423.0
  - @cosmicdrift/kumiko-guards@0.423.0
  - @cosmicdrift/kumiko-types@0.423.0

## 0.422.0

### Patch Changes

- Updated dependencies [8231064]
  - @cosmicdrift/kumiko-types@0.422.0
  - @cosmicdrift/kumiko-framework@0.422.0
  - @cosmicdrift/kumiko-guards@0.422.0

## 0.421.0

### Patch Changes

- Updated dependencies [94ce33c]
  - @cosmicdrift/kumiko-framework@0.421.0
  - @cosmicdrift/kumiko-guards@0.421.0
  - @cosmicdrift/kumiko-types@0.421.0

## 0.420.0

### Minor Changes

- 44819e6: The e2e video tooling gains two typed stages: `terminalStage` and `editorStage` build a self-contained HTML document with a macOS-style window, character-by-character typing and a blinking cursor, plus the total duration to pass to `tools.animate`. Both optionally show an app screenshot on the right (`preview`) with a focus switch, highlights (one or several boxes) and cards. The preview can show a `beforeImageUrl` while typing that crossfades to the result at the focus switch. All motion is pure CSS keyframes, so the frame-stepped video renderer captures it deterministically.
  
  Long terminal commands in the preview variant wrap with stable lines and reveal character by character, and the `exit 0` meta no longer breaks mid-text. A video definition accepts an optional `playbackRate` (0.5 to 2) that speeds up picture, narration and subtitles together.
  
  `tools.type` now types into the focused field with the keyboard, so segmented inputs like time keep their cursor between keys instead of jumping back to the first segment. Videos run with an app boot budget of 60, because a video walks through the app page by page on purpose.
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: Terminal and code editor stages for e2e videos
  detail: `terminalStage` and `editorStage` from `@cosmicdrift/kumiko-testing/e2e` return `{ html, durationMs }` for `tools.stage` and `tools.animate`. Typing rhythm is seeded, so the same options always produce the same video. The editor stage highlights TypeScript without extra dependencies.
  -->

### Patch Changes

- 44819e6: The `bun dev` welcome banner is in English, and booting a persistent dev DB no longer logs one line per projection table that already exists.
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: English welcome banner and a quieter dev boot
  detail: The welcome banner of scaffolded apps mixed German and English ("kumiko-app läuft", "Login als"). It now reads "Kumiko app running", "Login" and "Add a feature". The stack no longer prints "table … already exists, skipping create" for every projection table on each boot.
  -->
- Updated dependencies [ac5f57f]
- Updated dependencies [cc4aeb4]
- Updated dependencies [cb56293]
- Updated dependencies [cce0ca1]
- Updated dependencies [253b33a]
  - @cosmicdrift/kumiko-types@0.420.0
  - @cosmicdrift/kumiko-framework@0.420.0
  - @cosmicdrift/kumiko-guards@0.420.0

## 0.419.0

### Patch Changes

- Updated dependencies [9d30dab]
  - @cosmicdrift/kumiko-framework@0.419.0
  - @cosmicdrift/kumiko-guards@0.419.0
  - @cosmicdrift/kumiko-types@0.419.0

## 0.418.0

### Patch Changes

- 11bc811: Review fixes: signature ink check and signer email, field AI assist, shell accessibility and PWA scope, video setup tools, monotonic ingest progress, feature-ast parse errors, kms codemod hints, plural and formal-address checks, and tests.
  
  <!-- kumiko-changes
  feature: document-ingest-foundation
  type: fix
  title: Ingest progress only moves forward
  detail: Parallel `reportIngestProgress` calls for one file can land in any order; the progress row now keeps the highest `pagesDone`, a report whose progress is already stored stops early, and after 10 version conflicts the call throws instead of returning silently.
  -->
  
  <!-- kumiko-changes
  feature: signature
  type: fix
  title: Empty signatures are rejected on every background
  detail: The ink check treats an image as having a solid background only when all four corners are opaque and identical; a lone opaque pixel no longer counts the whole image as ink, and signer emails must be valid addresses.
  -->
- 01224e7: The stack cleanup test no longer fails on the ioredis MONITOR startup race.
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: Stack cleanup test tolerates the ioredis MONITOR startup race
  detail: ioredis switches a connection to monitoring one microtask after MONITOR's OK, so command lines in the same TCP read raised "Command queue state error" and failed the cleanup test under parallel Redis traffic. The test opens its own monitor connection and drops only that startup error.
  -->
- Updated dependencies [e9a7d69]
- Updated dependencies [d7d1009]
- Updated dependencies [11bc811]
- Updated dependencies [aa8ee93]
- Updated dependencies [aa8ee93]
- Updated dependencies [01224e7]
  - @cosmicdrift/kumiko-framework@0.418.0
  - @cosmicdrift/kumiko-types@0.418.0
  - @cosmicdrift/kumiko-guards@0.418.0

## 0.417.0

### Minor Changes

- e79f754: `@cosmicdrift/kumiko-testing/e2e` gains a video generator: `defineVideo` describes scenes, `runVideos` records the real app with Playwright, narrates each scene with TTS from `text.<locale>.yaml` and builds an MP4 plus VTT. `findVideoTextGaps` lets an app test that every scene has text in every locale. `runVideos({ brandLogo })` overlays a brand logo (SVG or PNG) bottom right on every video, and `defineVideo({ music })` loops a music track under the narration, ducked while it speaks. `runVideos({ aiNotice })` adds a per-locale AI disclosure next to the logo and in the MP4 comment metadata.
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: Video generator for tutorial and marketing videos
  detail: `defineVideo` and `runVideos` from `@cosmicdrift/kumiko-testing/e2e` record scenes from the real app or from an HTML stage with Playwright in virtual time, narrate them via Gemini TTS over OpenRouter (cached by text hash), and mux MP4 plus VTT with ffmpeg. Optional brand logo, background music with ducking and a per-locale AI disclosure.
  -->

### Patch Changes

- 134338c: `runVideos` encodes MP4s for the web: CRF 28 with preset `slow` roughly halves animated trailers, and `+faststart` lets a browser start playback before the download finishes.
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: Smaller web-ready video files
  detail: The video muxer encodes with CRF 28, preset slow and +faststart, so trailers shrink by about half and start playing while they load.
  -->
- Updated dependencies [b969c3e]
- Updated dependencies [6d80f27]
  - @cosmicdrift/kumiko-types@0.417.0
  - @cosmicdrift/kumiko-framework@0.417.0
  - @cosmicdrift/kumiko-guards@0.417.0

## 0.416.0

### Patch Changes

- Updated dependencies [934172f]
- Updated dependencies [add54f1]
- Updated dependencies [add54f1]
- Updated dependencies [d147995]
- Updated dependencies [add54f1]
- Updated dependencies [add54f1]
- Updated dependencies [add54f1]
  - @cosmicdrift/kumiko-types@0.416.0
  - @cosmicdrift/kumiko-framework@0.416.0
  - @cosmicdrift/kumiko-guards@0.416.0

## 0.415.0

### Patch Changes

- 9e86e17: App e2e runs no longer leave Meilisearch indexes behind. `defineAppE2eConfig` gives every run its own index prefix and drops exactly those indexes in a global teardown; `createMeilisearchAdapter` reads the prefix from `KUMIKO_MEILI_INDEX_PREFIX`.
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: App e2e runs clean up their Meilisearch indexes
  detail: Each run's server gets `KUMIKO_MEILI_INDEX_PREFIX=e2e_<uuid>_`, which beats the adapter's `indexPrefix` option, and a global teardown drops only that prefix. Without the variable the adapter behaves as before. A config that sets its own `globalTeardown` replaces this cleanup, so it has to include `config.globalTeardown`. Indexes of a run killed before its teardown stay behind. The framework's own Meilisearch tests now list all indexes in their cleanup instead of the first 20.
  -->
- cabb8f3: Review fixes for the Biome guard move: temporal-polyfill is blocked as a whole, `no-date-api` and `unsafe-json-parse` close their gaps, the codemod judges scope by project-relative path, and the e2e Meilisearch teardown reads the app's `.env`.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Biome preset closes temporal-polyfill completely and tightens plugin gaps
  detail: noRestrictedImports now blocks every import from temporal-polyfill and temporal-polyfill/*, not only the Temporal name. no-date-api also flags optional calls (x?.toISOString(), x?.getTime()). unsafe-json-parse accepts JSON.parse in the try block of try/catch/finally. The allowlists of unsafe-json-parse, error-reasons and admin-api name the framework files by full path, so an app file with the same name no longer inherits the exception. lint-ignore-to-biome matches no-raw-hooks scope against the project-relative path from the plugin's own includes, lists trailing markers instead of converting them, and covers the remaining deleted guard slugs. The e2e Meilisearch teardown resolves MEILI_URL and MEILI_MASTER_KEY from webServer.env, then the app's .env files, then the default.
  -->
- 50447ab: Renderer review fixes: topbar actions in their own shell context, screen focus survives the unmount of a second reporter, nav collapse state is cleared on logout, dashboard phone line and pager and sort summary format like the cells and in the app locale, DOM tests reset web storage after each test.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Renderer review fixes for shell focus, logout and locale formatting
  detail: `ShellTopbarActionsProvider` carries the shell's topbar actions in a context of its own, so `ShellFocusContext` consumers no longer re-render with every shell render and `useShellFocusHost` takes no argument. `useSetScreenFocus` only clears the focus it set itself. `clearNavCollapseState` runs on logout. The dashboard list phone line uses `dashboardListCellText` (bar as percent, i18n keys translated, `renderValue`), and the pager and the sort summary format numbers with the app locale.
  -->
- a4e9adf: Review round 1, package 8: the WhatsApp webhook normalizer no longer fails a delivery over oversized ids or absurd timestamps, document previews fill their variables, the PWA update drops caches of the unscoped name format, and test runs outside the runner stay marked alive.
  
  <!-- kumiko-changes
  feature: channel-whatsapp
  type: fix
  title: WhatsApp webhook skips oversized ids and survives absurd timestamps
  detail: An entry with a wamid or phone number id above its limit is counted as skipped instead of failing the whole delivery with a 5xx. Overlong context ids, media ids and mime types are clipped, and a timestamp beyond the Temporal range falls back to the receive time.
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: fix
  title: PWA update removes the precache of the unscoped cache name format
  detail: Caches named kumiko-pwa-<16hex> from before the per-scope prefix were never deleted after an update. The service worker now drops them once, and keeps caches of other scopes and foreign libraries.
  -->
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: Test runs outside the runner stay alive for parallel sweeps
  detail: testRunQueueNamePrefix now marks the process run alive, and a failed first alive mark no longer stops the refresh timer, so a parallel run's sweep cannot delete live queues, keys or template databases.
  -->
  
  <!-- kumiko-changes
  feature: template-resolver
  type: fix
  title: Web preview of document bodies fills the example values
  detail: The web preview target sent document bodies with unfilled variable chips. It now fills them with the example values like the snippet preview does.
  -->
- Updated dependencies [7d4d98b]
- Updated dependencies [936c2fa]
- Updated dependencies [9e86e17]
- Updated dependencies [0dde660]
- Updated dependencies [6f8efad]
- Updated dependencies [b56f27a]
- Updated dependencies [175e232]
- Updated dependencies [0c06c90]
- Updated dependencies [98e82ff]
- Updated dependencies [4e4a883]
- Updated dependencies [36c874d]
- Updated dependencies [b018a5d]
- Updated dependencies [30b6b2b]
- Updated dependencies [939c0cb]
- Updated dependencies [cabb8f3]
- Updated dependencies [2891f68]
- Updated dependencies [34e38a0]
- Updated dependencies [a4e9adf]
  - @cosmicdrift/kumiko-framework@0.415.0
  - @cosmicdrift/kumiko-types@0.415.0
  - @cosmicdrift/kumiko-guards@0.415.0

## 0.414.0

### Minor Changes

- f89bed5: Guards that only inspect one file move to Biome builtins and GritQL plugins behind one shared preset, `@cosmicdrift/kumiko-framework/biome-rules`.
  
  <!-- kumiko-changes
  feature: guards
  type: breaking
  title: Single-file guards are replaced by the Biome preset biome-rules
  detail: The guards admin-api, direct-fetch, error-reasons, event-store-writes (es-literal-writes), i18n-locale-terminology, no-custom-primitives, no-date-api, no-direct-fs, no-direct-process-env, no-inline-styles, no-raw-hooks, no-temporal-polyfill-import, primitives-discipline, raw-classname, raw-interactive-elements, restricted-symbols, test-es-fixtures, test-title and unsafe-json-parse are deleted together with their baselines. Their checks run as Biome builtins or GritQL plugins from `packages/framework/presets/biome-plugins/*.grit`. New checks cover createTestDispatcher, barrel imports from the same folder, external font CDNs (also in CSS), skipped or retried tests and CSSProperties types. The guards silent-skip, thin-wrappers and check-predicates are removed without replacement (the `// @wrapper-known` and silent-skip markers are dead and can be deleted). `kumiko check` gains a `lint` step (`biome lint` in the app repo) and an `agent` step (kumiko agent lint) for apps with a kumiko.config.ts.
  migration: Extend the preset in your `biome.json`, replacing your own linter rules for these checks - `"extends": ["@cosmicdrift/kumiko-framework/biome-rules"]` (apps that already extend `biome-app` get it through that preset). Delete `.kumiko-direct-fs-baseline.json`, `.kumiko-test-title-baseline.json`, `.kumiko-no-custom-primitives-baseline.json` and `.kumiko-test-timeouts-baseline.json`. `bun kumiko-upgrade --apply` runs the codemod lint-ignore-to-biome, which turns `kumiko-lint-ignore <slug> <reason>` markers of the deleted guards into `biome-ignore lint/plugin: <reason>` (`lint/style/noInlineStyles` for no-inline-styles), keeps the comment form and the reason, and lists markers without a reason of at least three words. Biome applies a suppression only to the next line or node, so a marker that sat several lines above its hit moves by hand (CSS - `biome-ignore lint/plugin: <reason>` inside a comment). Remove deleted guard names from your `kumiko.json` and security baseline. Enterprise and platform extend the same preset.
  codemod: scripts/codemod/lint-ignore-to-biome.ts
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Biome preset biome-rules with GritQL plugins
  detail: `@cosmicdrift/kumiko-framework/biome-rules` bundles the linter rules and the GritQL plugins that replace the deleted guards, plus the new builtins noNestedComponentDefinitions, noMisusedPromises, useExhaustiveSwitchCases and noTsIgnore. `biome-app` now extends it. Suppress a plugin finding with `biome-ignore lint/plugin: <reason>`. `test-title` and the raw interactive element rule (`a`, `details`, `summary` in `raw-ui-in-app`) only warn, in the framework too, because the replaced guards only warned in repos without a baseline; every other plugin rule is an error. The screen container rule (`mx-auto` + `max-w-*`) is its own plugin `no-screen-container-classes` and does not apply under `public/`. `biome lint` takes about 3.2x as long with the plugins (every regex sits behind a cheap prefilter). The server-side plugins also scan `bin/` and `scripts/`. noImportCycles stays off (253 findings in the framework repo). noRestrictedImports flags type imports of temporal-polyfill too (the old guard allowed them); use `@cosmicdrift/kumiko-types/temporal`. The scaffold main.ts starts with `biome-ignore-all lint/style/noProcessEnv`, since it wires KMS from the environment before runProdApp parses the env contract.
  migration: Apps on `biome-app` get the preset automatically; fix new findings or suppress them with a reason. Repos with their own biome.json add `"extends": ["@cosmicdrift/kumiko-framework/biome-rules"]`.
  -->
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: seedRowsViaEventStore seeds several rows through the event store
  detail: `@cosmicdrift/kumiko-testing/helpers` exports `seedRowsViaEventStore(db, table, rows)`, the event store counterpart of `seedRows`. Each row becomes its own event stream.
  -->
- e979518: Board gaps: toned rows as a left stripe, list sort options and a summary row, richer dashboard list and stat-group panels, stat tone stripes with sub lines, self-sizing hint columns, card buttons, detail progress beside the steps, and `setupTestStack({ now })`.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: board gaps in lists, dashboards and record details
  detail: A toned row (`rowTone`, `rowToneField`) now draws a 3px stripe on the left instead of filling the row. `sortOptions: [{ field, dir, label }]` on projectionList and entityList adds a "Sorted by" select to the toolbar (and the card layout, replacing the per-column entries; i18n key `kumiko.list.sort.prefix`). `table.summaryRow: { query }` (projectionList and entityList) shows a line of "label value" pairs from that query under the rows; the query gets the list's filters and search. A hint column's `width` and `minWidth` apply without `table.resizing`. Below 768 px a rowAction with `display: "button"` renders as an outline button at the bottom right of the card. `DashboardListPanel` gets `subtitle`, `showTotal` ("n of m" from the query's `total`) and `footerLink: { label, screen, namedFilter?, params? }`; `DashboardStatGroupPanel` gets `layout: "cards" | "strip"` (a labelless group with `layout: "cards"` renders the cards grid without a heading) and `link: { label, screen }`. Visible changes: a dashboard StatCard with a `tone` colours its value and draws the same left stripe (warn uses the status-warn colour), a toned table row draws its stripe as an inset shadow that also holds on a pinned first column, and the detail progress cards and banner share the summary's px-6 inset. The summary row sits in the same tfoot as the totals. A card with a tone stripe gives up 3px of left padding. Also, `setupTestStack` returns the manual clock as `stack.clock`, and an invalid `now` string fails with a clear message. `metricsPlacement.narrow` moves only the metric tiles, in both the page header and the head card. A dashboard stat tile with a `tone` draws the same left stripe, and `MetricSpec.subField` shows a second line under a metric value. A dashboard stat's `navigate` may target a custom screen (no `namedFilter`). projectionDetail takes `metricsPlacement: { narrow: "after-guidance" }` (below md the metrics follow the summary and steps) and `progress.placement: "beside-steps"` (the chains become a stacked stage list in a 4/12 column next to the steps from lg); `StepBar` gets `orientation: "stacked"`. `setupTestStack({ now })` starts the stack with a manual clock at that instant (string or Temporal.Instant); `extraContext.clock` still wins. New boot rules `list/sort-options-invalid`, `list/sort-options-default-not-listed`, `list/sort-option-not-sortable`, `list/summary-row-shape`, `list/summary-row-query-unknown`, `list/summary-row-query-accepts-list-keys`, `dashboard/panel-link-target`, `dashboard/stat-navigate-custom-with-filter`, `list/summary-row-on-related-list`, `list/summary-row-with-totals` (a table keeps summaryRow or totals, not both), `projection-detail/progress-beside-steps-without-steps`; `list-table/column-width-without-resizing` no longer applies to hint columns; `query/output-field-missing` also checks `MetricSpec.subField`.
  -->
- dc3cde7: Test-stack cleanup removes only its own queues, and one sweep per integration run removes what finished or aborted runs left in Redis and Postgres.
  
  <!-- kumiko-changes
  feature: testing
  type: breaking
  title: Test-stack cleanup removes only its own queues; one sweep per integration run
  detail: `stack.cleanup()` scanned the whole Redis for its namespace and queue keys, so every teardown got slower as the local Redis filled up. It now obliterates the stack's two job queues by name (new `obliterateJobQueues` in `@cosmicdrift/kumiko-framework/jobs`) and leaves the namespace to the run sweep. The integration runner gives every run an id, keeps it alive in Redis, puts it into Redis prefixes and database names, and after the run removes its own keys and databases plus those of runs whose alive key has expired. Databases still in use and keys of live runs (including a single `bun test` outside the runner) are kept.
  migration: |
    Rename imports of `runWithTestDbTemplates` from `@cosmicdrift/kumiko-testing/integration-runner` to `runWithTestRun`. A test that builds its own JobRunner (`jobs.queueNamePrefix` on setupTestStack, `createJobRunner`) should take its prefix from `testRunQueueNamePrefix("<label>")` in `@cosmicdrift/kumiko-testing/stack`; the run sweep then removes its BullMQ keys, which a hand-made prefix such as `my-test-${Date.now()}` leaves behind. `stack.cleanup()` no longer flushes the Redis namespace; call `flushNamespace()` between tests where a test needs an empty namespace.
  -->

### Patch Changes

- b1379a6: E2E helpers report the real cause of a failed MFA or login step, app projects with their own `testIgnore` keep the real and screenshot spec ignores, and `seedRowViaEventStore` rejects keys that are not entity fields.
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: stricter and clearer test helpers
  detail: `loginViaUi` throws with the MFA verify status and body, or names the missing post-login redirect. `defineAppE2eConfig` merges the default ignores into app projects that set `testIgnore` even without `isolatedSpecs`. `seedRowViaEventStore` throws for system columns such as `isDeleted`; use `deleteRowViaEventStore` or the real command. The unused `end` member of `RawDbClient` is gone.
  migration: Replace seeds with system columns by the real event, for example `softDeleteUserViaEventStore` instead of `isDeleted: true`.
  -->
- ba9a383: `setupTestStack` cleans up the ephemeral database, Redis and cache-sync bus when an `extraContext` or job logger factory throws during setup.
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: setupTestStack cleans up when a factory throws
  detail: The cleanup region of `setupTestStack` starts right after the storage is provisioned, so a throwing `extraContext` factory, `runLogger` factory or job runner creation no longer leaves the test database, Redis namespace and cache-sync connection open. The cleanup only closes what already exists.
  -->
- f385601: Review round 2, engine misc: wire-name collisions are checked only for events released through PAT scopes, XLSX export is rate limited, isolated e2e specs keep their project's settings, the unsubscribe page shows the uploaded logo, mail and PDF templates reject relative links, api-docs reports missing title and field-label translations, and documents are created by admin roles only by default.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: review round 2 engine fixes (wire names, export rate limit, isolated e2e, mail logo, relative links, api-docs, documents)
  detail: Two unreleased webhook events with the same default wire name no longer fail boot; `personal-access-tokens/released-wire-name-collision` rejects it only when both are released through PAT scopes. `createExportRoutes` takes an optional rate limit resolver (60 per minute per user). `isolatedSpecs` builds one serial twin per project with its own `use`, and rejects projects with their own `testMatch`. The unsubscribe page chrome inlines the uploaded branding logo as a raster data URI. Mail and PDF template bodies with a relative link are rejected on save (`relative_link_without_base`); snippets and managed pages keep them. api-docs reports `titleTranslationMissing` and `fieldLabelMissing` per non-en locale (field labels only when another locale has one). `documents:write:filed-document:create` defaults to the admin roles when no `access` option is given.
  -->
- 7e147b4: Review round 3 hardening for PII, RLS and write races: statements on an RLS-enforced pool always run inside a scope, `read_*` tables are no longer writable from plain runners, `seedRow` refuses event-sourced entity tables, and several smaller PII, rebuild and search gaps are closed.
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: pool statements without a tenant scope run in an empty scope; seedRow refuses event-sourced entity tables; read_ tables are not writable from plain runners
  detail: On an RLS-enforced pool every statement now runs in a short scoped transaction, also when no scope is active (empty GUCs, so RLS policies match nothing); before, a scope-free statement went straight to the connection and could meet a connection polluted by an earlier scope. Non-transactional DDL (CREATE INDEX CONCURRENTLY, CREATE/DROP DATABASE) and session-level statements must be wrapped in `outsideRowLevelSecurityScope`. `table("read_...")` from the db dialect now returns a plain `SchemaTable` without the `Writable` brand, so writing a projection table through a plain runner is a compile error; projection applies and `withExecutorManagedWrites` runners are unaffected. The testing helpers `seedRow` and `seedRows` throw for tables built by `buildEntityTable` or `r.entity`, because the projection row would exist without its event.
  migration: Wrap non-transactional DDL and session-state statements on a pool in `outsideRowLevelSecurityScope(() => ...)`. Replace `seedRow(db, entityTable, ...)` by `seedRowViaEventStore`, or pass `{ projectionOnly: "<reason>" }` as fourth argument for a deliberate event-less row. For a `read_*` table written outside a projection, wrap the runner in `withExecutorManagedWrites`.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: PII backfill moves only the latest copy of a field to a changed owner; nested echoed events are stripped from write responses
  detail: The backfill rekey stage no longer re-keys older, superseded copies of a user-keyed field to the new owner when a newer event already carries the field, so forgetting the previous owner still erases the old value. The dispatcher also strips the echoed `event` from executor results that a handler nests in its own response data, not only from the top-level result.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: plain statements wait for open savepoints; jsonb default changes rebuild the projection; trash list with search is rejected
  detail: A statement issued through the query helpers on a transaction now queues behind pending savepoints instead of racing them and failing with an aborted transaction after a savepoint rollback. A changed jsonb column default on a managed projection table now writes a rebuild marker, so existing rows get the new empty value. A list with `onlyDeleted` and a search term returns a validation error, because soft-deleted rows are not in the search index and the list would always be empty.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: authoritative tenant resolver ignores a disagreeing kumiko_tenant cookie
  detail: With `resolverTrust: "authoritative"`, only an `X-Tenant` header that disagrees with the resolver answers 400 tenant_mismatch. A `kumiko_tenant` cookie is ambient state, possibly apex-scoped and left over from another tenant's subdomain, so a disagreeing cookie is ignored and the resolver's tenant wins; before, such a visitor was locked out of every other tenant subdomain.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: managed check reports a bin entry that does not pass bundledLists
  detail: When `kumiko.config.ts` sets `bundledLists`, every `runProdApp`, `runDevApp` and `runWorkerApp` call in `bin/*.ts` must pass `bundledLists` too; otherwise the managed-files check reports an error instead of the app drifting silently from its config.
  -->
- 1368a58: Test stack setup split into storage, services and server files; drain-jobs backlog test bound to the dispatcher batch size.
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: test stack setup split, drain-jobs regression bound to the batch size
  detail: The test stack setup moved from one 694-line file into test-stack-storage.ts, test-stack-services.ts and test-stack-server.ts without behaviour change. The drain-jobs row-level-security regression derives its backlog from `DEFAULT_EVENT_DISPATCHER_BATCH_SIZE` (newly exported from `@cosmicdrift/kumiko-framework/pipeline`) instead of a fixed 450, so it keeps covering "more than two batches" when the batch size changes. The seeded-tenant fixture documents that the per-test client IP header forces a CORS preflight on cross-origin requests. The use-all-bundled admin session file is cleared by a Playwright globalSetup, so a reused runner pid never serves expired cookies.
  -->
- 2fc3d53: Boot checks the generated schema against the booted features, the S3 endpoint rule travels with the shared schema, dropped-column migrations carry a not-empty guard, jobs read event streams through `ctx.events.load`, and the env helper `requiredEnvFor` replaces two private copies.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: requiredEnvFor takes an optional hint and replaces the test stack's copies
  detail: `requiredEnvFor(label, env, hint?)` appends the hint to the missing-variable error. The test stack (`TEST_DATABASE_URL`, `REDIS_URL`) and the S3 integration test use it instead of private `requireEnv` copies and keep their `.env.example` / `docker compose up -d` advice. server-runtime's `requireEnv` stays: its advice depends on the boot context.
  -->
  
  <!-- kumiko-changes
  feature: file-provider-s3
  type: fix
  title: s3EndpointSchema carries the production https rule wherever it is reused
  detail: The env rule lived only on the endpoint field inside `createS3EnvSchema`, so an app that built `s3EndpointSchema` into its own env schema silently lost the production check. The rule is now attached to `s3EndpointSchema` itself, env rules are found through `.optional()`, `.default()` and unions, and `s3EndpointEnvRule` is exported. With NODE_ENV=production a non-loopback `http://` endpoint is rejected by `parseEnv` and the composed boot env without app code; https and loopback http pass.
  migration: Own copies of the rule (an `envRule` built on `isAcceptableS3Endpoint` next to `s3EndpointSchema`) can be removed.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Boot fails when the booted features declare tables the generated schema lacks
  detail: `detectKumikoDrift` / `assertKumikoSchemaCurrent` take the booted features and check, once a `.snapshot.json` exists, that every table from `collectTableMetas` of those features is in it. The schema tooling (`kumiko-schema.ts`) and the boot decide `includeBundled` separately, so a differing `kumiko.config.ts` previously left tables out of the generated schema without a message. The report has the new part `tablesMissingFromSnapshot`; `runProdApp` and the worker boot pass their features. A booted table that is not in the snapshot is drift, there is no exception list.
  migration: Run `kumiko schema generate` (check `includeBundled` and the feature list in `kumiko.config.ts` against what the app boots) and ship the migration. Code that builds a `KumikoDriftReport` by hand needs the new field `tablesMissingFromSnapshot`.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Generated column drops come with a commented not-empty guard
  detail: For a column that disappears from an in-place table, `schema generate` emits a commented `DO $$ ... RAISE EXCEPTION '<table>.<column> is not empty' ... $$;` line directly before the commented `DROP COLUMN`. Uncommenting both aborts the migration while the column still holds values and drops it once it is empty.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Jobs read event streams with ctx.events.load
  detail: `JobContext.events` gains `load(aggregateId, options?)` with the handler semantics (`asOf`, `atVersion`, `includeArchived`): scoped to the tenant of the job, payloads pass the upcaster chain. It shares its implementation with the handler `ctx.events.load`. Jobs no longer need a raw `selectMany` on `eventsTable` to read a stream.
  -->
  
  <!-- kumiko-changes
  feature: types
  type: improvement
  title: Long external calls with writes belong in transaction perCommand
  detail: A `perCommand` write handler holds no transaction or connection while an external call runs and keeps `ctx.db.outsideTransaction`, so metering and provenance bookings work there (covered by an integration test with the cap counter). The docs of `WriteHandlerTransactionMode` and `BeforeTransactionContext` say so; `beforeTransaction` keeps its read-only context.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: outsideRowLevelSecurityScope is exported from the db barrel
  detail: `outsideRowLevelSecurityScope(fn)` runs non-transactional DDL (`CREATE INDEX CONCURRENTLY`) and session-level statements on a pool with row-level security enforced, where every statement otherwise runs in its own transaction. It sits next to `assertNoActiveRowLevelSecurityScope` in `@cosmicdrift/kumiko-framework/db`, so the migration advice from the R3 note can be followed without a deep import.
  -->
- f1f22e1: API example recordings now redact more credential-like keys (`token`, `apiKey`, `authorization`, `credential`, `mfa`) and replace JWT-shaped strings.
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: api example recordings redact tokens, api keys and JWTs
  detail: The recording normalizer only masked values under keys matching `password|secret|mfaCode`, so an `accessToken`, `refreshToken`, `apiKey` or `authorization` value was committed and published verbatim. The key rule is now `password|secret|mfa|token|apikey|api_key|authorization|credential` (string values only; numeric fields such as `tokenCount` are untouched) and any JWT-shaped string in a value is replaced by a fixed placeholder. A recorded `token` field is now `REDACTED` instead of the `kpat_EXAMPLE` placeholder. The committed samples/recipes recordings contain no matching keys and are unchanged.
  -->
- 99bca8f: The server bundle lists `meilisearch` as a runtime dependency when only a subpath such as `meilisearch/token` is imported, the ctx-namespaces codemod respects job contexts in structural context types, the type-aware codemod project passes redirect references and module mode to module resolution, and a job that uses the whole shutdown budget no longer starves the shutdown steps after it.
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: subpath imports of an optional runtime external count as an import
  detail: The server bundle only detected `import "meilisearch"`, so an app that imported just `meilisearch/token` and did not list `meilisearch` in its dependencies shipped a `dist-server/package.json` without it and crashed in production with `Cannot find package 'meilisearch'`. Subpath imports are detected now.
  -->
  
  <!-- kumiko-changes
  feature: feature-ast
  type: fix
  title: ctx-namespaces codemod reads the context kind a structural parameter receives
  detail: A structural context type that only a job context reaches kept being rewritten with the handler namespaces, for example `tracer` into `obs.tracer`, which `JobContext` does not carry. The codemod now collects the context kinds that reach the parameter: members that move the same way for all kinds are rewritten, members that move for one kind only are reported as manual. The type-aware project also forwards the redirected project reference and the module mode of the importing file to module resolution.
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: fix
  title: job drain leaves a tail reserve of the shutdown budget
  detail: The SIGTERM timer and the job drain in `stop()` used the same budget, so a job that ran the whole time ended the process with exit code 1 before the HTTP shutdown, the escape-hatch audit flush and the connection close ran. The job drain now gets the budget minus a 5 s reserve (at least 1 s). `KUMIKO_SHUTDOWN_DRAIN_TIMEOUT_MS` is the budget for both.
  -->
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: e2e fixture client ip header also overrides a per-fetch x-forwarded-for
  detail: The per-test client ip goes through `context.setExtraHTTPHeaders`, so an `x-forwarded-for` set in a single `fetch(..., { headers })` is replaced by it; only `page.setExtraHTTPHeaders` or a separate `browser.newContext()` with its own header changes the IP. This is now covered by `e2e/client-ip.spec.ts`.
  migration: Specs that simulate other client IPs per request (rate limit, audit IP, geo) must set the header with `page.setExtraHTTPHeaders` or on their own `browser.newContext()`; a per-fetch `x-forwarded-for` is overwritten. A cross-origin `fetch`/XHR from the page now carries `x-forwarded-for` and therefore forces a CORS preflight; route third-party endpoints that send no `Access-Control-Allow-Headers` through a same-origin proxy or mock them with `page.route`.
  -->
- 9bff1f2: Event-store test helpers reject ambiguous filters, the guard slot directory self-heals, the unsafe-array guard stops flagging spreads, the agent API docs include `typeof` constants, and the dev server boots with `KUMIKO_REDIS_PREFIX` set.
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: event-store write helpers fail on ambiguous row filters
  detail: `updateRowViaEventStore` and `deleteRowViaEventStore` now throw when the filter matches more than one row instead of writing to whichever row came first. `updateInvitationViaEventStore` also filters on the inviting tenant, so the same email invited in two tenants no longer hits the wrong row.
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: fix
  title: guard slot directory from older versions is tightened, spreads no longer flagged
  detail: A slots directory created with mode 0755 by an earlier version made the slot check fail open on every run. A directory owned by the current user is now chmod-ed to 0700 and used; foreign owners and symlinks are still rejected. `guard-unsafe-array-param` no longer warns on spreads in the parameter list, since they bind as scalars. The generated API reference now lists unexported constants that exported types reach through `typeof`.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: dev server boots when KUMIKO_REDIS_PREFIX is set
  detail: The SSE channel prefix defaulted to a per-boot value that differs from `KUMIKO_REDIS_PREFIX`, which `redisNamespaceFromEnv` rejects. The prefix now falls back to `KUMIKO_REDIS_PREFIX` before the per-boot default.
  -->
- e663fd4: setupTestStack attaches the job dispatcher before it starts the job runner, as the prod entrypoints do. A runOnBoot job that calls `ctx.dispatch.write` no longer fails with "called before dispatcher attached" when the worker picks it up during setup.
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: Test stack attaches the job dispatcher before the runner starts
  detail: With jobs.consumerLane set, setupTestStack started the runner (worker plus runOnBoot enqueue) before attachDispatcher. Under load a boot job such as a perTenant sync reached ctx.dispatch.write in that window, failed, and drainJobs reported it later as a job failure in an unrelated test. The order now matches the prod entrypoint.
  -->
- Updated dependencies [d205705]
- Updated dependencies [9d88ba0]
- Updated dependencies [f0c33c6]
- Updated dependencies [896dc21]
- Updated dependencies [d3474b9]
- Updated dependencies [3aef6a9]
- Updated dependencies [f89bed5]
- Updated dependencies [92fe274]
- Updated dependencies [49c6fc0]
- Updated dependencies [e1893c9]
- Updated dependencies [1911d8d]
- Updated dependencies [48cfcd4]
- Updated dependencies [cc4c9a5]
- Updated dependencies [faecf4c]
- Updated dependencies [9e871cc]
- Updated dependencies [e979518]
- Updated dependencies [f47a9aa]
- Updated dependencies [3f340ae]
- Updated dependencies [e0ec0b6]
- Updated dependencies [c7fd68e]
- Updated dependencies [5ee88f6]
- Updated dependencies [b766f7b]
- Updated dependencies [9d88ba0]
- Updated dependencies [15412c7]
- Updated dependencies [227c31e]
- Updated dependencies [ba9a383]
- Updated dependencies [b1379a6]
- Updated dependencies [e4ca30c]
- Updated dependencies [25cc04c]
- Updated dependencies [ff40dff]
- Updated dependencies [f385601]
- Updated dependencies [ce5c846]
- Updated dependencies [44b87b5]
- Updated dependencies [740085b]
- Updated dependencies [2fc6e19]
- Updated dependencies [7c1c49b]
- Updated dependencies [29180e2]
- Updated dependencies [a3f60e9]
- Updated dependencies [37e950e]
- Updated dependencies [5d2a2d3]
- Updated dependencies [2458419]
- Updated dependencies [298da75]
- Updated dependencies [f504e08]
- Updated dependencies [a24a7e3]
- Updated dependencies [9708601]
- Updated dependencies [c0353fd]
- Updated dependencies [d49f073]
- Updated dependencies [713af52]
- Updated dependencies [a5da9b5]
- Updated dependencies [9afe1cb]
- Updated dependencies [dbe6689]
- Updated dependencies [7e147b4]
- Updated dependencies [29282f0]
- Updated dependencies [a27b14f]
- Updated dependencies [1368a58]
- Updated dependencies [f2eed7e]
- Updated dependencies [61b460a]
- Updated dependencies [44080a5]
- Updated dependencies [2fc3d53]
- Updated dependencies [81b9c1a]
- Updated dependencies [52a2969]
- Updated dependencies [bcfcdd6]
- Updated dependencies [f152b8f]
- Updated dependencies [b6f57e0]
- Updated dependencies [9bff1f2]
- Updated dependencies [911d5de]
- Updated dependencies [283f9a5]
- Updated dependencies [5406d5d]
- Updated dependencies [c4c28b5]
- Updated dependencies [9d88ba0]
- Updated dependencies [b27b2c7]
- Updated dependencies [ae7f685]
- Updated dependencies [dc3cde7]
  - @cosmicdrift/kumiko-framework@0.414.0
  - @cosmicdrift/kumiko-types@0.414.0
  - @cosmicdrift/kumiko-guards@0.414.0

## 0.413.1

### Patch Changes

- Updated dependencies [cd65eb5]
  - @cosmicdrift/kumiko-types@0.413.1
  - @cosmicdrift/kumiko-framework@0.413.1
  - @cosmicdrift/kumiko-guards@0.413.1

## 0.413.0

### Patch Changes

- Updated dependencies [06dfdb4]
- Updated dependencies [bc3aea0]
- Updated dependencies [0626fb7]
  - @cosmicdrift/kumiko-framework@0.413.0
  - @cosmicdrift/kumiko-guards@0.413.0
  - @cosmicdrift/kumiko-types@0.413.0

## 0.412.0

### Minor Changes

- 5d9b870: New `kumiko api-docs` command writes developer docs for the HTTP API from the registry and the PAT scopes: `openapi.json` plus `overview.md`, `tokens.md` and one reference page per scope in en, de, es, fr and it. `--check` fails on gaps and on drift.
  
  <!-- kumiko-changes
  feature: agent-tools
  type: improvement
  title: kumiko api-docs generates HTTP API docs from the registry and the PAT scopes
  detail: `kumiko api-docs [--out <dir>] [--locales en,de] [--check]` reads `kumiko.config.ts` and writes `<out>/openapi.json` (OpenAPI 3.1 with only the handlers some PAT scope reaches, one request wrapper per handler with a `type` discriminator), `<out>/<locale>/overview.md` (endpoints, body, envelopes, error codes with HTTP status, versions, lists, batches, safe retries), `<out>/<locale>/tokens.md` (create path from the app's nav labels, scope table, expiry, rate limit, errors, revoke, security, optional plan note) and `<out>/<locale>/reference/<scope>.md` (per handler: title, description, required grant, field table, curl example, recorded response), plus `<out>/index.json` with order, source versions and language independent anchor ids per heading. Output is plain GFM with only `title` and `description` in the frontmatter, so Astro and Starlight render it as is, and it is byte identical for the same input. New `AppConfig.apiDocs` options: `appName`, `baseUrl` (required), `locales`, `planNote`, `uiOnlyWrites` (pattern plus reason), `texts` (paragraph overrides per locale) and `examplesDir`. `--check` writes nothing and exits 1 when a handler in a scope has no description or no description translation (new gap kind `handlerWithoutDescriptionTranslation`, key `handlerDescriptionKey(qn)`), when a write that a screen triggers lies in no scope and is not listed in `uiOnlyWrites`, when a `uiOnlyWrites` entry matches nothing, or when the committed output differs. Known gap: the screen write check only looks at features with at least one handler in a scope. New exports: `frameworkErrorHttpStatus`, `FrameworkErrorCode`, `patAuthRejectHttpStatus`, `PAT_RATE_LIMITED_CODE`, `qnMatches`, `patAllows`, `handlerDescriptionKey`, `patScopesFromFeature`, `PAT_MAX_EXPIRES_IN_DAYS`, and `ApiExampleFileSchema` from `@cosmicdrift/kumiko-types/api-example`.
  -->
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: recordApiExample records real API responses for the generated docs
  detail: `recordApiExample(http, { name, dir, endpoint, body, token })` from `@cosmicdrift/kumiko-testing/api-examples` sends the request with the token as Bearer and returns status and body. With `KUMIKO_RECORD_API_EXAMPLES=1` it also writes `<dir>/<name>.json` with ids, timestamps, tokens, request ids and cursors replaced by stable placeholders and values under password, secret and mfaCode keys redacted. `kumiko api-docs` uses a recording for the example request and the example response of the matching handler. The recipe `samples/recipes/api-docs` shows the whole flow.
  -->
- f6a8fa7: Webhook events get public contracts. `r.defineWebhookEvent` declares one, entity events get a derived contract without personal fields, `PatScopeDef.events` releases them per token scope, and `kumiko api-docs` writes `events.md` and an OpenAPI `webhooks` section.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: r.defineWebhookEvent declares a public webhook event contract
  detail: `r.defineWebhookEvent({ name, description, payload, version })` registers a contract under `<feature>:<name>`, separate from `r.defineEvent`, so an internal event is never released by accident. `registry.getWebhookEventContract(qn)` also returns the contract derived for an entity event (`ticket.created`, `ticket.updated`, `ticket.deleted`): every payload carries the entity `id`, created adds the releasable fields, updated adds `changes` and `previous`, deleted adds `previous`; `toEntityWebhookPayload(contract, event)` maps a stored entity event (aggregate id plus payload) to that shape and drops everything the contract does not release; personal fields, the CRUD `excludedFields`, money and located timestamp fields and encrypted, write-only or sensitive text fields are left out. `registry.getWebhookEventContracts()` lists the declared ones sorted by name. `parseWebhookPayload(contract, payload)` validates a payload and strips unknown keys. New exports: `WebhookEventContract`, `WebhookEventHandle`, `parseWebhookPayload`, `toEntityWebhookPayload`.
  -->
  
  <!-- kumiko-changes
  feature: personal-access-tokens
  type: improvement
  title: token scopes list the webhook events they release
  detail: `PatScopeDef.events` takes exact event names (no globs). Holding the scope at read or write level is enough to subscribe, `expandScopeEvents(config, granted)` returns the union. Boot fails when a scope lists an event without a public contract, for example an internal `r.defineEvent`. Revoking a token now has a title and a field label in every bundle locale.
  -->
  
  <!-- kumiko-changes
  feature: agent-tools
  type: improvement
  title: kumiko api-docs documents webhook events
  detail: When a scope lists events, the output gains `<locale>/events.md` (delivery text from `apiDocs.webhookDelivery`, versioning rules, one section per event with fields and a recorded example), an OpenAPI 3.1 `webhooks` section keyed by event name and an `events` page in `index.json`. New problems `webhookDeliveryTextMissing` and `webhookEventWithoutDescriptionTranslation`. Field descriptions come from `.describe()` on declared payloads and from the entity field translations on derived ones. `ApiDocsInput.webhookExamples` is optional; `kumiko api-docs` reads `<examplesDir>/webhooks/*.json`.
  -->
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: recordWebhookExample records validated webhook payloads for the generated docs
  detail: `recordWebhookExample({ name, dir, contract, payload })` from `@cosmicdrift/kumiko-testing/api-examples` validates the payload with `parseWebhookPayload` and throws with the issues when it breaks the contract. With `KUMIKO_RECORD_API_EXAMPLES=1` it writes `<dir>/webhooks/<name>.json` with ids, timestamps and secrets normalized. It always returns the parsed payload. `WebhookExampleFileSchema` is exported from `@cosmicdrift/kumiko-types/api-example`.
  -->

### Patch Changes

- Updated dependencies [5d9b870]
- Updated dependencies [93aba34]
- Updated dependencies [348275a]
- Updated dependencies [84dd88f]
- Updated dependencies [f6a8fa7]
  - @cosmicdrift/kumiko-types@0.412.0
  - @cosmicdrift/kumiko-framework@0.412.0
  - @cosmicdrift/kumiko-guards@0.412.0

## 0.411.0

### Minor Changes

- 2ade68f: A scaffolded app boots without `DEMO_ADMIN_PASSWORD`: with `KUMIKO_BOOTSTRAP_ADMIN_EMAIL` set, the first start creates that person as an admin without a password, who then sets one through "forgot password". `bun create kumiko-app <name> --blank` scaffolds this starter without the demo tasks.
  
  <!-- kumiko-changes
  feature: auth-email-password
  type: improvement
  title: seedAdmin works without a password
  detail: `SeedAdminOptions.password` is optional. Without it the account is created without a password hash and sets one through the password-reset flow. An existing account with the same email keeps its hash, as before.
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: seeds.bootstrapAdminFromEnv creates the app creator as admin
  detail: `runProdApp({ seeds: { bootstrapAdminFromEnv: true | { tenant, displayName, roles, globalRoles, emailVerified } } })` reads `KUMIKO_BOOTSTRAP_ADMIN_EMAIL` (optional, validated as an email in the env schema) and idempotently creates that account without a password, with the Admin and TenantAdmin roles in the tenant (`seeds.demoTenant` or the option's `tenant`), the SystemAdmin global role and a verified email. An empty variable seeds nothing. An existing account that already has a password (for example a self-registration with the same email) is left untouched: no verification, no membership, no role change; boot logs one warning without the email. It works next to `auth.admin`. Boot warns when the variable is set but neither `auth.passwordReset` nor `auth.mail` is configured, because the admin could never set a password.
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: fix
  title: Boot seeds run under an advisory lock
  detail: `applyStandardBootSeeds` holds a session advisory lock (`BOOT_SEEDS_LOCK_KEY`) while it seeds, for `runProdApp` and `runDevApp` alike. Two pods starting at the same time no longer race on add-only seeds such as the demo admin. The lock takes one pooled connection while the seeds run.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: scaffoldApp starter "blank"
  detail: `scaffoldApp({ starter: "blank" })` (`SCAFFOLD_STARTERS`, `ScaffoldStarter`) writes an app without the tasks demo, `src/seed.ts` and `DEMO_ADMIN_PASSWORD`. `bin/main.ts` seeds the creator through `seeds.bootstrapAdminFromEnv` and wires SMTP mail and password reset when `SMTP_HOST` and `APP_BASE_URL` are set; `delivery` is mounted. The welcome banner prints only the email when the dev admin has no password. The default starter `demo` is unchanged.
  -->
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: renderTestSetup starter "blank"
  detail: `renderTestSetup({ starter: "blank" })` skips the tasks integration and e2e files, ships a boot validation unit test and a boot integration test, and runs Playwright with `--pass-with-no-tests`.
  -->
  
  <!-- kumiko-changes
  feature: create-kumiko-app
  type: improvement
  title: --blank flag
  detail: `bun create kumiko-app <name> --blank` scaffolds the blank starter: no demo tasks, no seeded password; the creator sets one through "forgot password" after the first start with `KUMIKO_BOOTSTRAP_ADMIN_EMAIL`.
  -->
  
  <!-- kumiko-changes
  feature: auth-email-password
  type: fix
  title: Bootstrap admin seed is one-shot
  detail: `seedBootstrapAdmin` skips when the target tenant already has another member (also a removed one), so a deleted owner or one who changed their email is not re-created as a passwordless SystemAdmin on the next boot. Our own passwordless account without membership is still completed, and the has-password skip now re-checks the row right before the grants.
  -->
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: runScreenshots finishes CSS transitions before the capture
  detail: `runScreenshots` captures with `animations: "disabled"` like `runMatrix`. A scenario flow that toggles the dark theme no longer catches `transition-all` buttons mid-fade with their light-theme colours.
  -->

### Patch Changes

- Updated dependencies [7985ab1]
- Updated dependencies [2ade68f]
  - @cosmicdrift/kumiko-types@0.411.0
  - @cosmicdrift/kumiko-framework@0.411.0
  - @cosmicdrift/kumiko-guards@0.411.0

## 0.410.0

### Patch Changes

- Updated dependencies [f51a369]
  - @cosmicdrift/kumiko-types@0.410.0
  - @cosmicdrift/kumiko-framework@0.410.0
  - @cosmicdrift/kumiko-guards@0.410.0

## 0.409.0

### Patch Changes

- 86e7f73: Long text fields can be full-text searched (`find: "fuzzy"`), long values are split into pieces in Meilisearch, and the app reindexes affected entities on its first start.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: longText find "fuzzy", chunked Meilisearch documents, buildSearchSnippet
  detail: createLongTextField accepts find: "fuzzy" (no blind-index lookup, "exact" stays text-only); the decrypted value goes into the search document like any other searchable field. The Meilisearch adapter splits string fields over 8,000 characters into pieces cut at whitespace with about 200 characters of overlap, because Meilisearch indexes at most 65,535 word positions per attribute; nothing is cut off. Piece 0 keeps the document id every entity already had, further pieces are `<id>_c<n>` with _entityId and _chunk, the index gets distinctAttribute _entityId (an entity matches once) and the filterable attributes _entityId and _chunk. index/indexBatch delete leftover pieces of an earlier longer version, remove/removeBatch delete all pieces of an entity by filter. Default-configured indexes from before are upgraded on first use. New buildSearchSnippet(text, term, { radius }) from @cosmicdrift/kumiko-framework/search returns before/hit/after around the first hit. Also new: tryWithSessionAdvisoryLock (db) and the es-ops operation type search-reindex.
  migration: None. On the first start after the update the app reindexes the affected entities in the background, no manual step. Set KUMIKO_SKIP_SEARCH_REINDEX=1 to skip it.
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: Boot-time search reindex when search fields or the document format change
  detail: runProdApp and runWorkerApp start a background reindex (reindexEntity for every tenant that owns events) for each searchable entity whose search fingerprint, the sorted search fields plus the document format version 2, has no completion marker yet. The marker is a kumiko_es_operations row written only after a run without failing rows, so an aborted or failed run is retried on the next boot. A Postgres advisory lock lets one process run it while the others skip, and boot readiness does not wait for it. It needs a configured SearchAdapter in the process; KUMIKO_SKIP_SEARCH_REINDEX=1 opts out.
  -->
- 7433534: Jobs in setupTestStack reach a mounted file-provider plugin through ctx.services.files, as they do in production.
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: Test-stack jobs get ctx.services.files from mounted file providers
  detail: setupTestStack resolved the file-provider plugins only for the request path, so a job saw ctx.services.files undefined unless the stack got an explicit files option. The job context now carries the same resolver the production entrypoint builds (withFileProviderResolver), so a job that hashes or reads stored bytes behaves in tests as it does in production.
  -->
- Updated dependencies [1eecc1d]
- Updated dependencies [4161aa8]
- Updated dependencies [dcca36c]
- Updated dependencies [a8e08cf]
- Updated dependencies [6a8a07e]
- Updated dependencies [fb68269]
- Updated dependencies [8c2c032]
- Updated dependencies [61cb538]
- Updated dependencies [86e7f73]
- Updated dependencies [ef46965]
- Updated dependencies [41c8953]
- Updated dependencies [a9c8650]
- Updated dependencies [d680b38]
  - @cosmicdrift/kumiko-types@0.409.0
  - @cosmicdrift/kumiko-framework@0.409.0
  - @cosmicdrift/kumiko-guards@0.409.0

## 0.408.0

### Patch Changes

- Updated dependencies [d7a16a4]
  - @cosmicdrift/kumiko-framework@0.408.0
  - @cosmicdrift/kumiko-guards@0.408.0
  - @cosmicdrift/kumiko-types@0.408.0

## 0.407.0

### Patch Changes

- Updated dependencies [0929505]
- Updated dependencies [5da2b15]
- Updated dependencies [452d7fa]
  - @cosmicdrift/kumiko-framework@0.407.0
  - @cosmicdrift/kumiko-guards@0.407.0
  - @cosmicdrift/kumiko-types@0.407.0

## 0.406.0

### Patch Changes

- Updated dependencies [bba71a9]
- Updated dependencies [bba71a9]
  - @cosmicdrift/kumiko-framework@0.406.0
  - @cosmicdrift/kumiko-types@0.406.0
  - @cosmicdrift/kumiko-guards@0.406.0

## 0.405.0

### Patch Changes

- Updated dependencies [c0b5f51]
- Updated dependencies [403f98c]
- Updated dependencies [5f46e2b]
- Updated dependencies [6a35c7c]
- Updated dependencies [b3c8bc5]
  - @cosmicdrift/kumiko-framework@0.405.0
  - @cosmicdrift/kumiko-guards@0.405.0
  - @cosmicdrift/kumiko-types@0.405.0

## 0.404.1

### Patch Changes

- Updated dependencies [a4a43c2]
  - @cosmicdrift/kumiko-framework@0.404.1
  - @cosmicdrift/kumiko-guards@0.404.1
  - @cosmicdrift/kumiko-types@0.404.1

## 0.404.0

### Patch Changes

- Updated dependencies [7123167]
- Updated dependencies [7123167]
- Updated dependencies [1787f5d]
  - @cosmicdrift/kumiko-types@0.404.0
  - @cosmicdrift/kumiko-framework@0.404.0
  - @cosmicdrift/kumiko-guards@0.404.0

## 0.403.0

### Patch Changes

- Updated dependencies [28ffdc2]
  - @cosmicdrift/kumiko-types@0.403.0
  - @cosmicdrift/kumiko-framework@0.403.0
  - @cosmicdrift/kumiko-guards@0.403.0

## 0.402.0

### Patch Changes

- Updated dependencies [6fd7cbc]
- Updated dependencies [7822446]
- Updated dependencies [ba148ac]
  - @cosmicdrift/kumiko-framework@0.402.0
  - @cosmicdrift/kumiko-guards@0.402.0
  - @cosmicdrift/kumiko-types@0.402.0

## 0.401.0

### Minor Changes

- 2ee38e5: testing: `dropTestDb` drops a test database by name.
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: dropTestDb drops a test database by name
  detail: `dropTestDb(baseUrl, dbName)` from `@cosmicdrift/kumiko-testing/stack` drops a database through an admin connection, for persistent databases made with `createTestDb({ persistent: true, dbName })`; the cleanup of `createTestDb` uses it too.
  -->

### Patch Changes

- 883016c: testing: `stack.drainJobs()` reads the event high-water mark across tenants, so under row-level security it no longer returns while a shared consumer still has a backlog.
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: drainJobs waits for consumer backlogs under row-level security
  detail: `stack.drainJobs()` compared every shared consumer's cursor with the event high-water mark, but read that mark through the tenant-enforced pool. With `rowLevelSecurity: "on"` (the default) the mark was 0, every consumer counted as caught up, and the drain resolved after two dispatcher batches (400 events). A test behind a longer backlog then saw event-triggered jobs that had not run yet, so its result depended on how many events earlier tests in the same file had written. The drain now reads through the same cross-tenant runner as `stack.db`.
  -->
- Updated dependencies [a11ae25]
- Updated dependencies [2ee38e5]
  - @cosmicdrift/kumiko-framework@0.401.0
  - @cosmicdrift/kumiko-types@0.401.0
  - @cosmicdrift/kumiko-guards@0.401.0

## 0.400.0

### Patch Changes

- Updated dependencies [5e5fa91]
- Updated dependencies [4bf242b]
- Updated dependencies [fa62e07]
- Updated dependencies [d8c43e7]
- Updated dependencies [10ee71d]
- Updated dependencies [e742383]
- Updated dependencies [10ee71d]
  - @cosmicdrift/kumiko-framework@0.400.0
  - @cosmicdrift/kumiko-types@0.400.0
  - @cosmicdrift/kumiko-guards@0.400.0

## 0.399.0

### Patch Changes

- 8b09777: `loginViaUi` returns only after the app has left `/login`.
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: loginViaUi waits for the landing page after the login
  detail: loginViaUi returned as soon as the login form disappeared, while the app was still navigating to its landing page. A page.goto right after it was then interrupted by that navigation ("Navigation to … is interrupted by another navigation to …/d"). It now waits until the URL has left /login, with and without the MFA step.
  -->
- Updated dependencies [f6a0ca5]
- Updated dependencies [8cb9276]
- Updated dependencies [13a9366]
- Updated dependencies [13a9366]
- Updated dependencies [13a9366]
  - @cosmicdrift/kumiko-framework@0.399.0
  - @cosmicdrift/kumiko-guards@0.399.0
  - @cosmicdrift/kumiko-types@0.399.0

## 0.398.0

### Patch Changes

- Updated dependencies [1b96c8c]
- Updated dependencies [0fe069a]
  - @cosmicdrift/kumiko-types@0.398.0
  - @cosmicdrift/kumiko-framework@0.398.0
  - @cosmicdrift/kumiko-guards@0.398.0

## 0.397.0

### Minor Changes

- 390025c: `createJsonbField({ emptyValue: "array" })` declares a jsonb field that holds an array: its column default is `'[]'::jsonb` instead of `'{}'::jsonb`, and writes accept an array instead of a plain object.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: jsonb fields can default to an empty array
  detail: A jsonb field that stores a list had the fixed column default `{}`, so a row that never wrote it read an object while every other row read an array, and the generated write schema only accepted plain objects. `emptyValue: "array"` switches the column default to `[]` and the write schema to an array; the default stays `"object"`. The schema migration renders `ALTER COLUMN ... SET DEFAULT '[]'::jsonb`; existing rows that never wrote the field get `[]` with the next rebuild of the projection.
  -->

### Patch Changes

- Updated dependencies [e771b3d]
- Updated dependencies [390025c]
- Updated dependencies [9be3d0d]
- Updated dependencies [e771b3d]
- Updated dependencies [390025c]
- Updated dependencies [390025c]
  - @cosmicdrift/kumiko-framework@0.397.0
  - @cosmicdrift/kumiko-types@0.397.0
  - @cosmicdrift/kumiko-guards@0.397.0

## 0.396.0

### Patch Changes

- Updated dependencies [dd12c0d]
- Updated dependencies [5b24900]
- Updated dependencies [5b24900]
- Updated dependencies [5b24900]
  - @cosmicdrift/kumiko-framework@0.396.0
  - @cosmicdrift/kumiko-types@0.396.0
  - @cosmicdrift/kumiko-guards@0.396.0

## 0.395.0

### Patch Changes

- 092c5d7: Live updates from a separate worker process now reach the dev-server browser.
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: Live updates from a separate worker process reach the dev-server browser
  detail: The dev server always used an in-memory SSE broker, so it never subscribed to Redis. When a separate worker process won the shared event cursor it published live signals to Redis, and they never reached the browser. The dev server now uses the Redis-backed broker when REDIS_URL is set, and setupTestStack accepts an optional sseBroker. Its channels are prefixed per boot (KUMIKO_REDIS_CHANNEL_PREFIX if set, otherwise derived from the dev DB mode), so parallel dev servers on one Redis stay apart; a separate worker must set the same KUMIKO_REDIS_CHANNEL_PREFIX (the handle exposes it as sseChannelPrefix).
  -->
- Updated dependencies [6599341]
- Updated dependencies [373a722]
  - @cosmicdrift/kumiko-types@0.395.0
  - @cosmicdrift/kumiko-framework@0.395.0
  - @cosmicdrift/kumiko-guards@0.395.0

## 0.394.0

### Patch Changes

- 307f9cb: Content collection trees and the text block editor follow the server's access rules, and an edit screen opened to create names itself accordingly.
  
  <!-- kumiko-changes
  feature: template-resolver
  type: fix
  title: collection trees and Save follow the server's access rules
  detail: textBlocksClient({ tenantId }) no longer sends tenantIdOverride for `ownership: "user"` collections, and a tenant-wide tree that the server answers with tenant_override_requires_system_admin reloads on the session tenant, so members see and edit their own entries instead of an error. The Save button follows the collection's own access rule (DEFAULT_COLLECTION_ACCESS when none is declared), the same rule the list, item and set handlers check; the public text-block pair keeps TenantAdmin or SystemAdmin. A save reloads the tree of its collection, so a new per-user entry shows without a page reload. The editor sets the page header title to the entry title, so the breadcrumb no longer shows the screen behind it.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: edit screens opened without a record use screen:<id>.createTitle
  detail: When a detail screen is opened without an entity id and the feature translates `screen:<id>.createTitle`, the breadcrumb and page title use it instead of the edit title. managed-pages names its create state "New page".
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: compliance profile labels are English
  detail: The labels of the built-in compliance profiles (eu-dsgvo, swiss-dsg, de-hr-dsgvo-hgb, minimal) were German in the English source; locale packages keep their option translations, and the compliance-profiles catalog now shows those translations instead of the raw source label. Authority names such as the de-hr authority contact stay as the authority calls itself.
  -->
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: request-helper sessions carry a realistic IP and user agent
  detail: Sessions the request helper opens record a documentation-range IP and a desktop Chrome user agent instead of "test" and "request-helper", so seeded sample apps show plausible rows on My sessions.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: resizable tables size columns by content until the user resizes one
  detail: With `table.resizing` on (also through `bundledLists`), columns without a schema `width` no longer start at a flat 160px. The table keeps the auto layout and sizes them by content until the user drags or arrow-keys a column; that first resize stores the displayed widths of the other columns too, so nothing jumps. The first column of a resizable table breaks only when the table runs out of width, and a clickable first cell wraps instead of truncating, and dates and timestamps (also through a `format` renderer) stay on one line. `onWidthChange` gets an optional third argument with those widths. Stored widths from earlier sessions still apply; a browser that saved any view setting before this release still holds the old 160px widths until the view is reset. Apps with `bundledLists.table.resizing` (use-all-bundled, solon) see wider name columns and narrower leftover space on first visit.
  -->
- Updated dependencies [6effc06]
- Updated dependencies [307f9cb]
- Updated dependencies [6831978]
- Updated dependencies [a91f814]
- Updated dependencies [9638cd4]
- Updated dependencies [ddfbdbb]
- Updated dependencies [9c4e277]
- Updated dependencies [d24b405]
- Updated dependencies [eecf6fa]
- Updated dependencies [9638cd4]
- Updated dependencies [a91f814]
  - @cosmicdrift/kumiko-framework@0.394.0
  - @cosmicdrift/kumiko-types@0.394.0
  - @cosmicdrift/kumiko-guards@0.394.0

## 0.393.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.393.0
  - @cosmicdrift/kumiko-guards@0.393.0
  - @cosmicdrift/kumiko-types@0.393.0

## 0.392.2

### Patch Changes

- Updated dependencies [970a751]
  - @cosmicdrift/kumiko-framework@0.392.2
  - @cosmicdrift/kumiko-guards@0.392.2
  - @cosmicdrift/kumiko-types@0.392.2

## 0.392.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.392.1
  - @cosmicdrift/kumiko-guards@0.392.1
  - @cosmicdrift/kumiko-types@0.392.1

## 0.392.0

### Patch Changes

- 383b6a8: The `kumiko-testing` bin and the feature-ast codemods now expose a `main(argv)` that returns the exit code, so their logic can run in-process. Command-line behavior and exit codes are unchanged.
  
  <!-- kumiko-changes
  feature: feature-ast
  type: improvement
  title: Codemod entries return their exit code
  detail: The feature-ast codemods export main(argv) and runCodemod next to runCodemodCli; they return an exit code instead of calling process.exit, so callers can run them in-process. Invocation from the shell is unchanged.
  -->
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: kumiko-testing exports main(argv, io)
  detail: The kumiko-testing bin exports main(argv, io), which returns the exit code and writes through the given io, so its commands can run in-process. Invocation from the shell is unchanged.
  -->
- Updated dependencies [383b6a8]
- Updated dependencies [99eea8a]
- Updated dependencies [99eea8a]
- Updated dependencies [2d06eca]
- Updated dependencies [3cfb343]
- Updated dependencies [3d7f455]
- Updated dependencies [c22ca75]
- Updated dependencies [05c9bef]
- Updated dependencies [c639de3]
  - @cosmicdrift/kumiko-framework@0.392.0
  - @cosmicdrift/kumiko-guards@0.392.0
  - @cosmicdrift/kumiko-types@0.392.0

## 0.391.1

### Patch Changes

- Updated dependencies [70ceb25]
  - @cosmicdrift/kumiko-framework@0.391.1
  - @cosmicdrift/kumiko-guards@0.391.1
  - @cosmicdrift/kumiko-types@0.391.1

## 0.391.0

### Patch Changes

- Updated dependencies [8e6d41e]
- Updated dependencies [c823c6f]
- Updated dependencies [6629d51]
- Updated dependencies [ffe0424]
  - @cosmicdrift/kumiko-framework@0.391.0
  - @cosmicdrift/kumiko-types@0.391.0
  - @cosmicdrift/kumiko-guards@0.391.0

## 0.390.1

### Patch Changes

- 8297c01: `schema apply` in the production image heals the framework tables in the runtime's row-level security mode, plus follow-ups from the 0.390 bump: rebuild timestamp drift, scoped live check in `kumiko check`, codemod and upgrade fixes, zod and mailparser security ranges.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: schema apply in the production image uses the runtime's row-level security mode
  detail: The app image ships only kumiko/migrations, not kumiko/schema.ts. Without the schema file `schema apply` ran with row-level security "off", so kumiko_events, kumiko_snapshots and kumiko_archived_streams were not healed and the boot of an app in "on" mode (the default) failed with "framework tables without it". Without a schema file apply now uses the same default as runProdApp. RunSchemaCliOptions takes an optional rowLevelSecurity, which wins over the schema file; the scaffolded bin/kumiko.ts passes appConfig.rowLevelSecurity, like bin/main.ts does for runProdApp. Apps that do not set rowLevelSecurity need no change. An app that sets rowLevelSecurity "off" and keeps a hand-written bin/kumiko.ts must pass rowLevelSecurity: "off" to runSchemaCli, otherwise apply enables row-level security on the framework tables and the app's "off" boot check fails.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Projection rebuilds no longer report drift on timestamptz columns
  detail: Event payloads keep the microseconds of an instant, the live write stores milliseconds. A rebuild bound the payload's ISO string unchanged and wrote a different value, which the shadow diff reported as column drift. ISO instant strings bound to a timestamptz column are now truncated to milliseconds like Temporal.Instant values.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: The live row-level security check of `kumiko check` covers only the app's own tables
  detail: `schema validate` (the boot step of `kumiko check`) checks the live database when DATABASE_URL is set. On a dev database several apps share it failed on the other apps' tables. It now checks the tables kumiko/schema.ts declares plus the framework tables; tables no feature declares any more are still reported by the boot check, which runs against the app's own database. An unreachable database still fails the check.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: kumiko-upgrade runs the codemods of its own feature-ast install
  detail: The kumiko-upgrade bins of kumiko-cli and kumiko-dev-server now look for the codemod scripts from their own package first, so a feature-ast copy hoisted above the app (for example in a workspace parent) can no longer supply codemods of another version. runUpgradeCli takes an optional codemodResolveFrom for that; without it the search still starts at the repo root.
  -->
  
  <!-- kumiko-changes
  feature: feature-ast
  type: fix
  title: Codemods skip gitignored files, ctx-namespaces finds structural helpers across files
  detail: collectSourceFiles, used by the codemods, leaves out files the repository's .gitignore excludes, such as generated output and local worktrees. The ctx-namespaces codemod loads all files of a tsconfig project before rewriting, so a helper with a structural `{ query }` context type is migrated even when its handler caller sits in a file processed later.
  -->
  
  <!-- kumiko-changes
  feature: inbound-provider-imap
  type: fix
  title: mailparser moved to a version without known nodemailer advisories
  detail: mailparser moves to ^3.12.4, which pins nodemailer 10.2.1, so apps no longer get nodemailer 10.0.13 through it.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: zod range moved to ^4.6.7
  detail: All framework packages and the scaffold template require zod ^4.6.7, which fixes GHSA-MRHX-C7XC-M3W5.
  -->
- Updated dependencies [8297c01]
  - @cosmicdrift/kumiko-framework@0.390.1
  - @cosmicdrift/kumiko-guards@0.390.1
  - @cosmicdrift/kumiko-types@0.390.1

## 0.390.0

### Minor Changes

- 5d7dfe1: HandlerContext drops the boot wiring: services, lifecycle and tenants replace the flat members, and hooks receive the HandlerContext.
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: HandlerContext without wiring, hooks receive the HandlerContext
  codemod: scripts/codemod/ctx-namespaces.ts
  detail: HandlerContext has 19 members and no longer carries the AppContext wiring. ctx.services holds redis, cacheSync, jobRunner, searchAdapter, entityCache, secrets, kms, files, derivatives, configResolver, configEncryption, rateLimit, effectiveFeatures and masterKeyProvider; every key of an app's extraContext that the framework does not know now lives in ctx.services.extensions (it used to sit flat on the context through a spread, invisible to tsc). ctx.lifecycle holds afterCommit and afterRollback (replacing scheduleAfterCommit and scheduleAfterRollback), signal and runPreSave. ctx.tenants holds config (replacing configFor) and writeTarget (replacing forTenant). ctx.obs gains meter, and the flat log, tracer, _tenantId, systemUser and triggeredBy are gone; read ctx.user.tenantId and ctx.obs.log. JobContext no longer extends the shared wiring fields; it gets services and lifecycle.signal and keeps systemUser, triggeredBy and its job fields. All hooks (preSave, postSave, postSaveBatch, preDelete, postDelete, postDeleteBatch, preQuery, postQuery) and the system hook definitions receive the HandlerContext instead of the AppContext, and the batch hooks run on a real handler context built per flush. AppContext stays the flat boot wiring and declares services as never, so a handler or job context can no longer be passed to a function that takes an AppContext. The context of beforeTransaction no longer exposes ctx.systemDb.outsideTransaction, which was a hole next to the denied ctx.db.outsideTransaction. The member-resolution and pre-transaction contexts also drop the notify factories from ctx.services, and member resolution drops _fileProviderResolver, so neither can rebuild the denied notify or file storage. Helpers that took a structural context with an optional flat member read undefined once a handler context stopped carrying it; their shapes now make that a type error: requireSecretsContext, FileProviderContext (createFileProviderForTenant) and MailTransportContext (createTransportForTenant) take a required secrets key (handlers pass { secrets: ctx.services.secrets, user: ctx.user }), and CreateFileRefContext/UploadFileBytesContext read services.files, so a handler or job context passes straight in. bridgeStub accepts a services option.
  migration: |
    Run kumiko-upgrade --apply; it runs the ctx-namespaces codemod. It rewrites ctx.redis, cacheSync, jobRunner, searchAdapter, entityCache, secrets, kms, files, derivatives, configResolver, effectiveFeatures and the other service members to ctx.services.*, scheduleAfterCommit and scheduleAfterRollback to ctx.lifecycle.afterCommit and afterRollback, signal to ctx.lifecycle.signal, configFor and forTenant to ctx.tenants.config and writeTarget, and hook parameters annotated AppContext to HandlerContext, including context.log to context.obs.log in the hook body. Keys of your extraContext that you read through a cast move to ctx.services.extensions. Listed for manual review: ctx.systemUser, ctx.triggeredBy and ctx._tenantId on a HandlerContext (read ctx.user), a handler or job context passed to a function that takes an AppContext (narrow that parameter to the members it reads), spread literals next to moved members, and a handler or job context passed to a parameter whose structural type reads a moved member (it would read undefined without a type error). Hand-built test contexts take services, lifecycle and tenants from bridgeStub({ services }).
  -->
- 22f792d: Dependency security update: happy-dom 21.0.4 (GHSA-834V-8H66-3H79) and undici 7.30.1 (GHSA-XJJ6-F33Q-929C).
  
  <!-- kumiko-changes
  feature: testing
  type: breaking
  title: happy-dom and undici updated for security advisories
  migration: |
    Bump @happy-dom/global-registrator (and happy-dom, if listed) to ^21.0.4 in the app's devDependencies; the kumiko-testing peer range is now ^21.0.4. happy-dom 21 is a major release: run the app's DOM test suite after the bump.
  detail: The happy-dom range for the global registrator and the DOM test setup moves to ^21.0.4 (fixes GHSA-834V-8H66-3H79, incomplete fix for an unsanitized import alias leading to host code execution), undici is pinned to 7.30.1 (fixes GHSA-XJJ6-F33Q-929C, denial of service through an unhandled error on excessive content-encodings).
  -->
- cd2937c: defineAppE2eConfig accepts isolatedSpecs to run state-changing e2e specs serially after the parallel projects.
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: Run e2e specs that change global app state in an isolated project
  detail: defineAppE2eConfig takes an isolatedSpecs option with the same pattern form as testMatch. Matching specs are removed from chromium and from every app project and run in a separate chromium-isolated project with one worker, only after all other projects have finished. Apps use it for specs that change state shared across the app, such as creating catalog channels. With isolatedSpecs set, every app project needs a name, and a run with --shard throws because Playwright does not shard dependency projects. Without the option the generated config is unchanged.
  -->
- 8d06990: extraContext factories get the raw db in the test stack and dev, createTenantDb in system mode takes a reason, and a new guard rejects session-level row level security settings.
  
  <!-- kumiko-changes
  feature: testing
  type: breaking
  title: extraContext factories get the raw db in the test stack and dev
  migration: |
    Services built in extraContext that read across tenants at request time, or that a test calls directly, must scope themselves: createTenantDb({ db, tenantId, mode: "system", reason: "<why>" }). Test code reads through stack.db.
  detail: The test stack and dev now pass the enforcing pool to extraContext factories, as runProdApp does, so request-time services keep the ambient request scope and a tenant leak shows up in tests instead of only in production.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: createTenantDb mode system requires a reason
  migration: |
    Add `reason: "<why this access spans tenants>"` to every createTenantDb({ mode: "system" }) call. The reason must be a non-empty string literal: an empty reason throws InternalError at construction, and the internal-subpath-imports guard rejects a missing, empty or non-literal reason.
  detail: The system scope a TenantDb opens for its statements now carries that reason, so a scope leak assertion names the call site. Tenant mode takes no reason.
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: New guard rls-session-settings
  detail: Flags SET and SET SESSION on kumiko.* settings and set_config with is_local false in any source or test string, kumiko.* writes outside rls-scope.ts in non-test code, and a set_config in rls-scope.ts without literal true. A session-level setting survives on a pooled connection and leaks one request's scope into the next.
  -->
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: Export applicationRoleUrlOf from kumiko-testing/stack
  detail: Use it to boot runProdApp in tests against the app role. It returns the URL of a database as the non-bypass application role with the password of TEST_DATABASE_URL; pair it with createTestDb({ applicationRole: true }).
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Signature routes read and write secrets in a system scope
  detail: With row level security on, verify() and the handler of a signature route (subscription webhooks, mail connect callbacks) read the secrets of a tenant named by the signed request before any tenant scope exists, and failed. deps.secrets now opens the system scope for each secret access only, so plugin code that parses the unauthenticated body stays unscoped.
  -->
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: The test application role is realigned to the configured password
  detail: createApplicationRole used to return early when the role existed, so a kumiko_app role with another password made every integration test fail with 28P01. It now runs ALTER ROLE with the configured password and the NOSUPERUSER NOBYPASSRLS attributes.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: RLS boot check tells known tables from orphaned ones
  migration: |
    assertRowLevelSecurityBootState takes the known tables as a required third argument: pass knownTablesOf(features), both exported from the db subpath.
  detail: With rowLevelSecurity on, the boot check lists tenant tables without row-level security in two groups. Tables the app schema knows point to kumiko schema generate. Tables no feature declares anymore, including retired framework tables, are named as orphaned and point to dropping them by migration. The check itself stays strict.
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: rls-session-settings also scans .sql files
  detail: Consumer migrations are checked statement by statement for session-level SET kumiko.*, set_config with is_local false and any kumiko.* write.
  -->
- 6d20414: Row level security at runtime: connections set the tenant or system scope in every transaction, one rowLevelSecurity value in kumiko.config.ts drives schema tooling and boot, and the test stack and the dev server run with it on.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Connections set the row level security scope in every transaction
  detail: createDbConnection takes rowLevelSecurity "off" or "on" (default "off", the connection is unchanged). With "on", every statement and transaction sets kumiko.tenant_id and kumiko.scope transaction-locally from the ambient scope. TenantDb sets its tenant, and the system scope for system-mode TenantDbs, global tables and a granted unsafeRaw. Dispatch sets the user's tenant per command, or the system scope for a system-scoped handler. Event store reads and writes use the stream's tenant. Jobs, the event dispatcher, member resolution, migrations, boot seeds, retention, reindex, blind-index cleanup, the PII backfill, projection apply, auth providers and the tenant lifecycle check run in system scope. A statement without a scope sees no tenant rows. The functions that set a scope (runInRowLevelSecurityScope, runInSystemRowLevelSecurityScope, tenantRowLevelSecurityScope, systemScopedRunner) are not part of the public db subpath; framework packages import them from @cosmicdrift/kumiko-framework/internal/row-level-security, which no guard closes to apps yet. App code reaches the system scope through a system-scoped handler, a job or a granted unsafeRaw.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: One rowLevelSecurity value in kumiko.config.ts for schema tooling and runners
  detail: AppConfig.rowLevelSecurity ("off" by default) is exported by the managed kumiko/schema.ts as ROW_LEVEL_SECURITY. kumiko-schema generate and validate render and check the policies from it, and apply opens its connection in that mode; the CLI has no flag of its own. The API, worker and all-in-one entrypoints take the same option and refuse a context whose connection runs in another mode. unsafePushTables with "on" reads the catalog first and runs no lock and no DDL for a table that already has ENABLE, FORCE and both kumiko policies.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Projection rebuilds run in system scope under row level security
  detail: The rebuild transaction no longer turns row_security off, so a rebuild works as a NOSUPERUSER NOBYPASSRLS table owner under FORCE. Before the first guard read it locks the live table in SHARE UPDATE EXCLUSIVE mode, which blocks policy DDL and a second rebuild of the same table, and reads the catalog. When row level security is enabled, kumiko_tenant_isolation must exist as a PERMISSIVE policy for ALL commands and PUBLIC and no RESTRICTIVE policy may exist; otherwise the rebuild fails with the table and its policies and leaves the live table untouched. Other permissive policies carry over to the swapped-in table. Multi-stream rebuilds follow the same rule.
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: runProdApp checks the row level security state at boot
  detail: RunProdAppOptions.rowLevelSecurity ("off" by default) sets the mode of every connection; the scaffolded server entry passes appConfig.rowLevelSecurity. With "on", boot fails when the database role has SUPERUSER or BYPASSRLS, because Postgres then skips every policy, and when a table with tenant_id lacks ENABLE, FORCE or one of the two kumiko policies; the message lists the tables. With "off", boot fails while any table still has row level security enabled and points to the DISABLE migration that kumiko-schema generate writes.
  -->
  
  <!-- kumiko-changes
  feature: user-data-rights
  type: fix
  title: User data export and forget cleanup run in system scope
  detail: runUserExport and runForgetCleanup walk every tenant of a user, so they enter the system scope themselves instead of depending on the caller's scope. A direct call outside a job no longer exports or erases nothing under row level security "on".
  -->
  
  <!-- kumiko-changes
  feature: testing
  type: breaking
  title: The test stack runs with row level security on as role kumiko_app
  detail: setupTestStack creates the role kumiko_app (LOGIN NOSUPERUSER NOBYPASSRLS, password taken from TEST_DATABASE_URL) once, makes it owner of the test database and opens every pool as that role with rowLevelSecurity "on"; template databases are built the same way. stack.db runs in system scope and sees every tenant's rows as before. The new stack.unscopedDb is the enforced pool the services use, on which a statement without a scope sees no tenant rows. rowLevelSecurity: "off" in the stack options restores the superuser stack without policies. createTestDb takes applicationRole: true for the same setup.
  migration: App code that reads or writes tenant tables through a raw connection outside a request, a job or a TenantDb now sees no rows in integration tests. Test code that calls such a path directly runs it inside runInSystemRowLevelSecurityScope or runInRowLevelSecurityScope(tenantRowLevelSecurityScope(tenantId), ...) from @cosmicdrift/kumiko-testing/helpers. Production code works through a TenantDb for the tenant, a job, a system-scoped handler or a granted unsafeRaw. Tests that need superuser rights on stack.db, such as CREATE EXTENSION, CREATE ROLE or event triggers, open their own connection from TEST_DATABASE_URL or use createTestDb(). Manual migration, there is no codemod.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: breaking
  title: The dev server runs with row level security on
  detail: runDevApp and createKumikoServer default to rowLevelSecurity "on" and run the dev stack as kumiko_app. On boot against a persistent dev database, the stack creates the role and transfers ownership of the database and of the public schema's tables, views and sequences to kumiko_app. The database user in DATABASE_URL needs the right to create roles, which the superuser of a local Postgres has. Code that reads tenant tables through a raw connection without a scope sees no rows in development; the boot does not detect this. runSchemaApply takes rowLevelSecurity, and the managed kumiko/schema.ts exports ROW_LEVEL_SECURITY from appConfig; the managed file updates on the next sync.
  migration: Pass rowLevelSecurity: "off" to runDevApp while fixing code paths without tenant context; the dev database keeps kumiko_app as owner. A server entry written by an older scaffold passes appConfig.rowLevelSecurity to runProdApp by hand once the app turns row level security on. Manual migration, there is no codemod.
  -->
- f6d230f: Postgres row level security is on by default, system scopes carry a mandatory reason, and the event write path keeps the caller's tenant scope.
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: rowLevelSecurity defaults to "on"
  migration: |
    In the app repo, once with the bump: run `kumiko sync-managed --write` (the managed kumiko/schema.ts now reads `export const ROW_LEVEL_SECURITY = appConfig.rowLevelSecurity;`), then `kumiko schema generate` and commit the migration. It contains ENABLE and FORCE ROW LEVEL SECURITY plus the policies `kumiko_tenant_isolation` and `kumiko_system_tenant_read` for every tenant table. The schema apply (the migrate init container in production) creates them; there is no manual database step. Without the migration, boot at "on" refuses to start and names the unprotected tables.
    The app's database role must not skip policies; boot refuses it otherwise. Check it as that role with `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user` (both must be false). Callers of createDbConnection without a mode now get "on"; tools that touch no tenant rows (schema baseline/status, the KMS key store) pass "off" explicitly, and the operator commands backfill-pii, waitlist-migrate, project and consumer run on an enforcing connection in system scope, so they work against both modes.
    Way back: set `rowLevelSecurity: "off"` in kumiko.config.ts and run `kumiko schema generate`; the generated migration contains DISABLE ROW LEVEL SECURITY and drops the policies. At "off" runProdApp and runWorkerApp log a boot warning.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Boot hooks with a db dependency get a system-scoped db at rowLevelSecurity "on"
  migration: |
    No action unless a hook relied on the unscoped pool. The anonymousAccess factory, enrichAnonymousAccess, the runProdApp `wire` hook and runWorkerApp `wireComponents` now receive a system-scoped db, the same in prod, dev and the test stack, so tenant resolution and boot reads see rows across tenants. Anything the anonymousAccess factory builds keeps that db at request time and therefore reads across tenants for anonymous callers: filter by the resolved tenant yourself. In prod, extraContext factories keep the ambient request scope; the test stack and dev still hand them a system-scoped db, so a service that needs cross-tenant reads at request time must scope itself.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: runInSystemRowLevelSecurityScope and systemScopedRunner take a reason
  migration: |
    Call runInSystemRowLevelSecurityScope("<why this access spans tenants>", fn) and systemScopedRunner(runner, "<reason>"). An empty or whitespace reason throws InternalError; the scope leak assertion names the reason.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: A projection write under a tenant scope can no longer land in another tenant
  migration: |
    A command that writes an entity row for another tenant through ctx.db now fails with SQLSTATE 42501; move that write to ctx.systemDb.acknowledgeCrossTenant in an r.systemScope() feature.
  detail: applyEntityEvent keeps an ambient tenant scope instead of wrapping every write in a system scope. Writes for other tenants go through ctx.systemDb.acknowledgeCrossTenant in an r.systemScope() feature. Replays, rebuilds and global entities still write system scoped.
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: New guard internal-subpath-imports
  detail: Flags kumiko-framework/internal/* imports outside the framework repo, row level security scope helpers from kumiko-testing/helpers in non-test code, and system scope calls without a literal reason.
  -->
  
  <!-- kumiko-changes
  feature: jobs
  type: fix
  title: Tenant job run rows are written in the tenant's scope
  detail: With row level security on, the queued, started and finished rows of tenant-visible job runs were rejected by Postgres when the job was dispatched outside a request scope, and the logger only logged the error. The logger now scopes its tenant writes to the job's tenant and logs a rejected write as a missing row-level-security scope instead of a generic write failure.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: composeFeatures no longer warns about its own bundled copies
  detail: Composing the output of a first composeFeatures pass again drops the earlier bundled instances silently; only copies the app supplied itself still warn.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Scoped pool statements pipeline their transaction
  detail: A pool statement under a row level security scope sends BEGIN, the transaction-local scope, the statement and COMMIT pipelined on one reserved connection instead of waiting for each, which cuts its roundtrips roughly in half. The connection returns to the pool only after COMMIT settled.
  -->
- 2376b07: Adds updateRowViaEventStore, deleteRowViaEventStore and deleteRowsViaEventStore, test helpers that change event-sourced rows through the event store.
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: Test helpers for event-store writes
  detail: The testing helpers gain updateRowViaEventStore, deleteRowViaEventStore and deleteRowsViaEventStore. They update or delete rows of an event-sourced table through the event-store executor, so the event log and the projection stay in step, instead of writing the projection table directly.
  -->
- 6c1151a: Adds seedRowViaEventStore, a test helper that seeds a row of an event-sourced entity table through the event store.
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: Seed event-sourced rows through the event store
  detail: The testing helpers gain seedRowViaEventStore(db, table, values). It takes the same arguments as seedRow, appends a created event through the event-store executor and projects the row, so a rebuild keeps the seeded row. The row's tenantId selects the acting tenant; global entities such as user are seeded without a tenantId, because the executor rejects one on them. It throws for tables that are not event-sourced entity tables, for a non-string id and when the executor rejects the row. To support this, buildEntityTable and r.entity now remember which entity a managed table belongs to; nothing changes for apps.
  -->

### Patch Changes

- aa8319f: CI runs the Playwright e2e suites in two shard jobs behind the required `e2e` check.
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: The e2e suites run in two parallel CI shards
  detail: The framework CI splits the Playwright e2e suites across two runners instead of running them one after another on a single runner. The required e2e check passes only when both shards succeed. Nothing changes for apps; the package is only republished.
  -->
- 654a6c6: The puppeteer render tests, including the egress guard, run in CI.
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: The puppeteer render tests, including the egress guard, run in CI
  detail: The integration job installs Chrome through the trusted puppeteer postinstall and caches it between runs, so the real render tests no longer skip in CI. Nothing changes for apps; the package is only republished.
  -->
- Updated dependencies [1a7eebe]
- Updated dependencies [5d7dfe1]
- Updated dependencies [a01d30a]
- Updated dependencies [454b49d]
- Updated dependencies [4b36bd9]
- Updated dependencies [21b70ba]
- Updated dependencies [620f2c2]
- Updated dependencies [21b70ba]
- Updated dependencies [c381fed]
- Updated dependencies [be576a7]
- Updated dependencies [5ee91c6]
- Updated dependencies [febcd93]
- Updated dependencies [abef0e6]
- Updated dependencies [01a611f]
- Updated dependencies [c2fd4b3]
- Updated dependencies [3131c5c]
- Updated dependencies [8d06990]
- Updated dependencies [c2fd4b3]
- Updated dependencies [6d20414]
- Updated dependencies [f6d230f]
- Updated dependencies [e0e2dfe]
- Updated dependencies [22f9f23]
- Updated dependencies [6c1151a]
- Updated dependencies [54cda5b]
- Updated dependencies [9e6de88]
  - @cosmicdrift/kumiko-framework@0.390.0
  - @cosmicdrift/kumiko-types@0.390.0
  - @cosmicdrift/kumiko-guards@0.390.0

## 0.389.0

### Minor Changes

- 7e1bd28: New `@cosmicdrift/kumiko-testing/helpers/mock-module` with `mockModuleForFile(specifier, realModule, overrides, { restoreOverrides })`: mocks a module with the real exports plus overrides and restores it in `afterAll`.
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: mockModuleForFile restores module mocks automatically
  detail: bun's mock.module is process-global, so tests had to copy the real module and restore it by hand in afterAll. The helper does both and can point re-exporting modules back at the real export.
  -->
- 2602c62: Signature extra routes get `deps.dispatchWriteAs({ handlerQn, payload, tenantId, roles })`, a write as the tenant's system user with the "system" role plus exactly the named roles, without SystemAdmin. E2E extra seeders get `ctx.writeAs(roles, handlerQn, payload)` bound to the seeded tenant, so a seeder can write to handlers gated on app roles without adding the role "system" to production handlers.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: E2E seeders and signature routes can write with explicit roles
  detail: dispatchWriteAs on signature route deps and writeAs on the E2E seeder context run a write as the tenant's system user with the "system" role plus the given roles, without SystemAdmin. write() keeps running as SystemAdmin.
  -->
- 2602c62: `@cosmicdrift/kumiko-testing/e2e` exports `presentIdentitiesOnPage`, `restoreIdentitiesOnPage` and `withPresentedIdentities(page, mappings, fn)`. Specs can show stable identities for their own `page.screenshot` calls and get the real values back even when the callback throws.
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: E2E specs can present stable identities around their own screenshots
  detail: withPresentedIdentities replaces generated identities in page text and form values, runs the callback and restores the originals in a finally block. The lower-level present and restore functions are exported too.
  -->

### Patch Changes

- 1b3a297: Bun.SQL is the only Postgres driver and the postgres-js fork is gone.
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Bun.SQL replaces postgres-js as the only Postgres driver
  detail: createDbConnection opens a Bun.SQL pool and needs Bun 1.4.4 or newer, the first release that drops a cached statement plan after DDL on the same connection. The handle gains listenClient for LISTEN/NOTIFY. Server errors carry the code ERR_POSTGRES_SERVER_ERROR with the SQLSTATE in errno and the constraint name in constraint; connection failures carry ERR_POSTGRES_CONNECTION_CLOSED, ERR_POSTGRES_CONNECTION_REFUSED, ERR_POSTGRES_CONNECTION_TIMEOUT or ERR_POSTGRES_CONNECTION_FAILED. extractPgError, isUniqueViolation, isTableAlreadyExists, constraintOf and the newly exported isUndefinedTable read that shape. The onNotice option is removed, because Bun.SQL has no notice hook and drops server notices. The ssl option takes Bun's tls value (a boolean, "disable", "prefer", "require", "verify-ca", "verify-full" or a TLS options object); ssl true and a TLS object without rejectUnauthorized still verify the server certificate, as they did with postgres-js. DB_PROVIDER is refused at boot for every non-empty value, "postgres" included.
  migration: Read SQLSTATE and constraint only through extractPgError or the is* helpers from @cosmicdrift/kumiko-framework/db; a direct err.code === "23505" check or an err.constraint_name read no longer matches. Replace checks for CONNECTION_CLOSED, CONNECTION_ENDED, CONNECTION_DESTROYED or CONNECT_TIMEOUT with the ERR_POSTGRES_CONNECTION_* codes. Drop onNotice from createDbConnection calls. Remove DB_PROVIDER from every environment. Run on Bun 1.4.4 or newer in engines, CI and images. Code that imports postgres itself must declare its own dependency or move to Bun.SQL, since the framework no longer installs it. Manual migration, there is no codemod.
  -->
  
  <!-- kumiko-changes
  feature: types
  type: breaking
  title: DbConnection, DbTx and PgClient are Bun.SQL types and postgres is no longer a peer dependency
  detail: DbConnection is SQL | RawDbClient, DbTx is TransactionSQL | RawDbClient and PgClient is SQL from the bun module, so the package type-checks against bun-types instead of postgres. The postgres peer dependency is removed.
  migration: Remove postgres from your dependencies unless your own code imports it. Annotations that named postgres.Sql or postgres.TransactionSql for framework handles become SQL and TransactionSQL from "bun", or the DbConnection and DbTx aliases. Manual migration, there is no codemod.
  -->
  
  <!-- kumiko-changes
  feature: testing
  type: breaking
  title: captureClosedConnectionError returns a Bun.SQL error
  detail: The helper opens Bun.SQL pools, so the captured error has the code ERR_POSTGRES_CONNECTION_CLOSED instead of the postgres-js CONNECTION_CLOSED. The client of createTestDb is the connection handle's listenClient, the same Bun.SQL pool as before.
  migration: Tests that compared the captured error's code with CONNECTION_CLOSED compare with ERR_POSTGRES_CONNECTION_CLOSED or call isClosedConnectionError. Manual migration, there is no codemod.
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: fix
  title: The renderer-web stylesheet fallback checks tailwindcss in node_modules
  detail: canResolveTailwindStylesheet looks for tailwindcss in the node_modules directories above the stylesheet, as Tailwind does, instead of asking Bun.resolveSync. On Bun 1.4.4 the resolver auto-installs tailwindcss next to a renderer copy in Bun's install cache, so a build without a node_modules tree took the fallback and then failed in Tailwind with "Can't resolve 'tailwindcss'". Such a build skips the fallback stylesheet again.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: Scaffolded apps pin Bun 1.4.4
  detail: The deploy Dockerfile template, the managed public CI workflow and the scaffolded bun-types range move from Bun 1.4.0 to 1.4.4, the minimum the Bun.SQL driver needs. The managed CI workflow updates on the next sync; the deploy Dockerfile is only written at scaffold time.
  migration: Raise BUN_VERSION in an existing deploy Dockerfile to 1.4.4 and bun-types to ^1.4.4 by hand.
  -->
- d8f0b95: The e2e fixture keeps the Chromium HTTP cache on and enforces an app boot budget.
  
  <!-- kumiko-changes
  feature: testing
  type: breaking
  title: e2e tests fail after more than 8 app boots; the per-test client IP no longer disables the HTTP cache
  detail: The test fixture sent the per-test X-Forwarded-For through context.route, which turns Chromium's HTTP cache off for the whole context, so every page.goto re-downloaded all assets and GET /api/schema. It now uses setExtraHTTPHeaders and the cache stays on. The fixture also counts GET /api/schema per test and fails a passing test that boots the app more than 8 times (default of the new maxAppBootsPerTest fixture option), and closes pages left open (window.open tabs) before the context closes.
  migration: Seed through tenant.api, tenant.seed and tenant.addUser instead of calling page.goto(APP_BASE_PATH) before every seed; each page.goto reloads the app. runMatrix and runScreenshots boot the app once per test themselves, so they need no change; only your own scenario flows or specs that navigate on purpose raise the budget with test.use({ maxAppBootsPerTest: <n> }). Manual migration, there is no codemod. The X-Forwarded-For header is now sent on every request of the context, including cross-origin ones.
  -->
- ed0b92b: loginViaUi waits for the MFA auto-submit instead of pressing Enter.
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: loginViaUi no longer races the MFA auto-submit
  detail: The MFA code field submits itself on the sixth digit since 0.388. loginViaUi now fills the code while waiting for the verify response and no longer presses Enter on a field that may already be disabled.
  -->
- 0fd0f44: Added `consoleCallsFromNamespace` to the testing helpers so "stays silent" tests count every console call of a logger namespace instead of one message text.
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: consoleCallsFromNamespace test helper for silent-log assertions
  detail: Filters a console spy by logger namespace prefix, so a new or reworded warning from the module under test fails a silent test. The boot-validator, client-ip and settings-hub silent tests use it.
  -->
- d8f9c73: The upload ledger stamps rows with the injected `AppContext.clock` (the source behind `ctx.tz`) instead of the wall clock, so the orphan-upload sweep and the ledger agree under a controlled clock. The test stack passes its `extraContext.clock` through.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: upload ledger uses the injected clock
  detail: createFileUploadLedger and withUploadLedger take an optional now function, and the file provider resolver wires AppContext.clock into it. Without a clock the system time is used as before.
  -->
- Updated dependencies [47ba075]
- Updated dependencies [1b3a297]
- Updated dependencies [ed98312]
- Updated dependencies [c16fa0c]
- Updated dependencies [ac00e8a]
- Updated dependencies [7ca1a98]
- Updated dependencies [95b16ff]
- Updated dependencies [1b8c7ba]
- Updated dependencies [7b3c3c0]
- Updated dependencies [77a25ac]
- Updated dependencies [e2211ac]
- Updated dependencies [641f268]
- Updated dependencies [ffbb25e]
- Updated dependencies [641f268]
- Updated dependencies [ad0c891]
- Updated dependencies [947470b]
- Updated dependencies [dd5fd28]
- Updated dependencies [a50674e]
- Updated dependencies [53e2a0e]
- Updated dependencies [ab1ca17]
- Updated dependencies [5b72552]
- Updated dependencies [768a67e]
- Updated dependencies [ed57bf8]
- Updated dependencies [a407a3c]
- Updated dependencies [d8f9c73]
- Updated dependencies [91fb415]
- Updated dependencies [74d804f]
- Updated dependencies [8628ea3]
- Updated dependencies [9253635]
- Updated dependencies [a50674e]
- Updated dependencies [5b707a6]
- Updated dependencies [cee9e32]
- Updated dependencies [aa83c70]
- Updated dependencies [a50674e]
- Updated dependencies [80399a2]
- Updated dependencies [a50674e]
- Updated dependencies [ff84ee4]
- Updated dependencies [2602c62]
- Updated dependencies [2602c62]
- Updated dependencies [2602c62]
- Updated dependencies [2602c62]
- Updated dependencies [2602c62]
- Updated dependencies [2602c62]
- Updated dependencies [8449190]
- Updated dependencies [080c5e7]
- Updated dependencies [76c95ae]
  - @cosmicdrift/kumiko-framework@0.389.0
  - @cosmicdrift/kumiko-types@0.389.0
  - @cosmicdrift/kumiko-guards@0.389.0

## 0.388.0

### Patch Changes

- d4dde3f: `runProdApp()`, `runDevApp()` and `setupTestStack()` are now short composers that call one named phase function per boot step. Step order, log and error texts, wait paths and shutdown order are unchanged.
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: runProdApp split into boot phases, boot steps shared with dev and worker
  detail: runProdApp() keeps its signature and behavior. Config resolution, feature composition, dependency connection, request context, auth wiring, entrypoint, seeds and the returned handle now live in run-prod-app-*.ts files next to run-prod-app.ts. Steps that prod, dev and the worker ran as copies (env defaults, feature composition, boot validation, the auth-mfa switch-tenant gate, the tier and feature-toggle resolver, standard boot seeds, shared auth routes, the KMS health gate and the database pools) live once in the new subpath @cosmicdrift/kumiko-server-runtime/boot/shared-boot-steps. requireEnv is still exported from run-prod-app under the same name.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: runDevApp split into boot phases
  detail: runDevApp() keeps its signature and behavior. Config resolution and boot validation (run-dev-app-config.ts), late-bound tier, session and token wiring plus the onAfterSetup step (run-dev-app-auth.ts) and the createKumikoServer options (run-dev-app-server-options.ts) are separate phases. Steps shared with prod come from @cosmicdrift/kumiko-server-runtime/boot/shared-boot-steps. A new unit test covers the late-bound tier resolver's boot-order guard and trialGate delegation.
  -->
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: setupTestStack split into setup phases
  detail: setupTestStack() keeps its signature and behavior. Feature validation, storage provisioning with its DDL cleanup, cache sync, services, the job runner and the server start are separate phases in stack/test-stack-setup.ts. The cleanup on a failed setup still stops the job runner, closes cache sync and drops the test database and Redis in that order.
  -->
- 73258c0: Testing helper fixes: barrier timeout, SSE CRLF, boundary guard on all pages, Redis connect cleanup.
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: Barrier, SSE reader, boundary guard and Redis helper fixes
  detail: createBarrier rejects late arrivals after a timeout instead of hanging. readSseFrames accepts CRLF and CR line endings. The error-boundary guard observes every page of the context and no longer fails on closed pages. createTestRedis disconnects the client when the initial connect fails. createE2eSeedRoutes of the e2e/seed-route subpath is also available as createE2eSeedRoutesWith, the old name stays as a deprecated alias.
  -->
- 52859ba: Review fixes: stricter boot checks for handler field references and `r.requires`, `r.bootCheck` failures no longer get a redundant suffix, embedded lists keep `minItems` in the JSON schema, and tests share one console-call filter helper.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Unknown keys in a handler field references meta fail the boot
  detail: A references meta such as `{ entity: "channel", bY: "key" }` is reported as invalid instead of silently reading as an id reference, so a misspelled `by` can no longer turn a business-key field into an id field.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: r.requires rejects malformed arguments
  detail: `r.requires` now throws when called with more than one argument or without a `features` string array, instead of dropping extra arguments or registering the object as a dependency name.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: r.bootCheck failures keep the check's own message
  detail: The boot error no longer appends a generic sentence, so messages ending in a period are not doubled and the check's text is the whole explanation.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Embedded list minimum stays in the JSON schema
  detail: A required or `minItems` embedded list again reports `minItems` in `z.toJSONSchema` output, so agent manifests tell callers that at least one row is needed.
  -->
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: consoleCallsMentioning helper for console spies
  detail: `@cosmicdrift/kumiko-testing/helpers` exports `consoleCallsMentioning(spy, fragment)` and `ConsoleSpyLike`, replacing the per-file filters tests used to ignore console output of other test files.
  -->
- Updated dependencies [7e54012]
- Updated dependencies [f81f639]
- Updated dependencies [bd38fdc]
- Updated dependencies [7447ac1]
- Updated dependencies [7e54012]
- Updated dependencies [b4be520]
- Updated dependencies [e1c01e4]
- Updated dependencies [2b49eb8]
- Updated dependencies [be79841]
- Updated dependencies [1adee91]
- Updated dependencies [9eec92b]
- Updated dependencies [044428c]
- Updated dependencies [9ba9cf4]
- Updated dependencies [f81f639]
- Updated dependencies [7e54012]
- Updated dependencies [7e54012]
- Updated dependencies [4ce85cd]
- Updated dependencies [ee0aaf9]
- Updated dependencies [374a12b]
- Updated dependencies [014b9ab]
- Updated dependencies [0528a2d]
- Updated dependencies [b62c381]
- Updated dependencies [a10796c]
- Updated dependencies [70f0718]
- Updated dependencies [ab7c4ee]
- Updated dependencies [22bc0a7]
- Updated dependencies [32cf2fe]
- Updated dependencies [5e03e77]
- Updated dependencies [52859ba]
- Updated dependencies [6884324]
- Updated dependencies [2638a4a]
- Updated dependencies [b137525]
- Updated dependencies [f507989]
- Updated dependencies [da784a9]
- Updated dependencies [c23dce0]
- Updated dependencies [ff5f68e]
  - @cosmicdrift/kumiko-framework@0.388.0
  - @cosmicdrift/kumiko-types@0.388.0
  - @cosmicdrift/kumiko-guards@0.388.0

## 0.387.0

### Patch Changes

- e4ea6e1: Source comments in types, server-runtime, dev-server, guards, testing, cli, create-kumiko-app and renderer-mail-html are English and no longer carry issue numbers or planning labels.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: English source comments without issue references in the smaller packages
  detail: Comments in types, server-runtime, dev-server, guards, testing, cli, create-kumiko-app and renderer-mail-html are translated to English, and issue numbers and planning labels are removed while the reason they stood for stays. Pure paraphrases of the code are dropped. No code changes; the comment-language baseline is lowered accordingly.
  -->
- Updated dependencies [10d7581]
- Updated dependencies [935306d]
- Updated dependencies [39afc25]
- Updated dependencies [e4ea6e1]
- Updated dependencies [5a25c89]
- Updated dependencies [f604177]
- Updated dependencies [2b4c84a]
- Updated dependencies [c25b54f]
- Updated dependencies [de7a63d]
  - @cosmicdrift/kumiko-framework@0.387.0
  - @cosmicdrift/kumiko-guards@0.387.0
  - @cosmicdrift/kumiko-types@0.387.0

## 0.386.0

### Patch Changes

- 5759e39: Integration runs build each distinct test schema once as a template database and clone it per test stack with `CREATE DATABASE ... TEMPLATE`, instead of running the DDL for every stack.
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: Integration test stacks clone a migrated template database
  detail: kumiko-testing integration and the framework integration runner set a run id; setupTestStack then builds one template per schema fingerprint under an advisory lock and clones it, and the runner drops the templates at the end. Plain bun test runs keep the in-place DDL path. setupAppTestStack skips pushEntityProjectionTables on fresh databases.
  -->
- 36cc135: `createTestRedis` resolves only once its connection is ready.
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: createTestRedis waits for a ready connection
  detail: The test Redis client connected in the background, so the first rate-limit check in a test file could see status "connect" and fail with "rate-limit redis connection not ready". createTestRedis now connects explicitly and returns after the connection is ready.
  -->
- Updated dependencies [f0a9e8f]
- Updated dependencies [5759e39]
  - @cosmicdrift/kumiko-framework@0.386.0
  - @cosmicdrift/kumiko-types@0.386.0
  - @cosmicdrift/kumiko-guards@0.386.0

## 0.385.0

### Patch Changes

- e345be5: Tests use the shared `waitFor` and `sleep` helpers instead of inline timeout promises.
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: Tests use waitFor and sleep helpers instead of inline timers
  detail: Fixed waits that back a TTL bound, an absence or an ordering gap use sleep with a reason; the combobox debounce test polls with waitFor.
  -->
- Updated dependencies [3b011a8]
- Updated dependencies [9950dd0]
- Updated dependencies [e345be5]
  - @cosmicdrift/kumiko-framework@0.385.0
  - @cosmicdrift/kumiko-types@0.385.0
  - @cosmicdrift/kumiko-guards@0.385.0

## 0.384.0

### Minor Changes

- c28119a: The Unsafe-Append-Event guard is removed because the event store enforces the same rules at runtime.
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: Unsafe-Append-Event guard removed
  detail: The event store rejects unregistered event types and validates every payload against its schema at runtime, for appendEvent and unsafeAppendEvent alike, so the static guard is redundant.
  migration: Delete `.kumiko-unsafe-append-event-baseline.json`.
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: Access-Denied-Test guard replaced by a contract test helper
  detail: Roles are checked centrally before the payload is parsed. The new `expectRoleRestrictedHandlersDenyForeignRole` test helper proves this over HTTP for every role-restricted write and query handler, so the guard that searched for a matching test per handler is removed.
  migration: In an app integration test with setupTestStack and the app features, call `expectRoleRestrictedHandlersDenyForeignRole(stack)` and remove the "Access-Denied-Test Guard" entry from `.kumiko-security-baseline.json`.
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: i18n-Keys guard no longer checks locales
  detail: The guard only reports keys that are used without a definition. Locale completeness moved to the boot validator, which sees the real registered translations of every feature.
  migration: Delete `src/i18n-guard-locales.ts` if it exists.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Boot fails when a feature leaves a locale out of some of its translation keys
  detail: Within one feature, every translation key must carry every locale that any key of the same feature carries. A missing locale or an empty string fails boot with one error listing all gaps. Features with a single locale across all keys are unaffected, as are locale packages. A plural object counts as present.
  migration: Add the missing locale to each listed key, or move that locale out of the feature into a locale package.
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: PII-Annotations guard removed
  detail: Entity text and longText fields now have to declare their personal stance by type and at boot, so the static guard that searched for unannotated fields is redundant.
  migration: Delete `.kumiko-pii-annotations-baseline.json`.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Entity text fields must declare a personal stance
  detail: FieldsMap requires the personal stance of text and longText fields by type, and boot throws for such a field without one. The name heuristic for PII-typical names stays a warning and only applies to other field types.
  migration: Move raw `{ type: "text" }` and `{ type: "longText" }` entity fields to createTextField / createLongTextField with `personal` ("self", "tenant", "ref", `{ of }`, or false with a `reason`). tsc shows each place.
  -->

### Patch Changes

- Updated dependencies [c28119a]
- Updated dependencies [26cd745]
- Updated dependencies [26cd745]
- Updated dependencies [26cd745]
  - @cosmicdrift/kumiko-framework@0.384.0
  - @cosmicdrift/kumiko-guards@0.384.0
  - @cosmicdrift/kumiko-types@0.384.0

## 0.383.1

### Patch Changes

- Updated dependencies [4ea38e1]
  - @cosmicdrift/kumiko-framework@0.383.1
  - @cosmicdrift/kumiko-guards@0.383.1
  - @cosmicdrift/kumiko-types@0.383.1

## 0.383.0

### Patch Changes

- 9ef4b39: Support-friendly error UI, client error reporting, a wider leave guard and an IBAN text format: errors show a copyable reference, browser errors reach the server, global navigation asks before dropping unsaved input and `format: "iban"` validates IBANs.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Error reference with copy button in toasts, banners and fallbacks
  detail: A server error that carries a request id now shows "Error ID: <id>" with a copy button in toasts, action error banners, the write-form error section, query error banners and list empty states. The root and screen error fallbacks show a per-error id the same way; the root fallback is styled with inline styles so it stays readable without CSS. New exports ErrorReference, ErrorNotice and errorNoticeOf; New keys kumiko.error.reference, kumiko.error.copyReference and kumiko.error.referenceCopied in all locale packages.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: HeaderActionsBar onError receives an ErrorNotice instead of a string
  detail: The onError prop of HeaderActionsBar is now (notice: ErrorNotice | null) => void, where ErrorNotice is { message, requestId? }, so the error reference can be shown next to the message.
  migration: change the handler to read notice.message (and notice.requestId); a handler that stores the string only needs `notice?.message ?? null`
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: createKumikoApp reports browser errors to POST /api/client-errors
  detail: New option reportClientErrors (default true) sends error-boundary errors (kind render) and window error and unhandledrejection events (kind unhandled) to /api/client-errors with the same errorId the fallback shows, at most 5 reports per page load, identical messages once, path without query and hash, CSRF header when a token is present. A custom onError runs in addition and receives { errorId, screen? } as third argument. Set reportClientErrors: false to opt out.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Global navigation with search params asks before dropping unsaved input
  detail: navigateWithReturnTo, navigateToReturn, the metric tab navigation, closing the editor panel and the target resolver now go through the leave guard, and a requestLeave nested in a confirmed leave no longer asks twice. List filters and sorting stay unguarded because they do not unmount a form. The mail designer registers its draft as unsaved input, so link and browser navigation ask before discarding it.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Text field format "iban"
  detail: createTextField({ format: "iban" }) validates the value server-side (spaces ignored, case-insensitive, country and check digits shape plus mod-97) and reports invalid_format with format iban, which the form maps to errors.validation.invalid_format.iban (texts in en, de, es, fr, it). The value is stored as typed.
  -->
- Updated dependencies [72ac4b1]
- Updated dependencies [9ef4b39]
- Updated dependencies [9ef4b39]
- Updated dependencies [9ef4b39]
  - @cosmicdrift/kumiko-framework@0.383.0
  - @cosmicdrift/kumiko-types@0.383.0
  - @cosmicdrift/kumiko-guards@0.383.0

## 0.382.0

### Minor Changes

- 7548064: Add `withEnv` and `readSseFrames` to the test helpers. `withEnv` sets environment overrides for one callback and restores the previous values afterwards, deleting keys that were unset before. `readSseFrames` reads an SSE response up to a condition, joining chunks and multi-line data fields, skipping pings and cancelling the stream.
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: withEnv and readSseFrames test helpers
  detail: withEnv restores process.env after a callback so parallel no-isolate runs do not leak variables; readSseFrames replaces hand-written SSE stream parsers in tests.
  -->

### Patch Changes

- @cosmicdrift/kumiko-framework@0.382.0
  - @cosmicdrift/kumiko-guards@0.382.0
  - @cosmicdrift/kumiko-types@0.382.0

## 0.381.0

### Minor Changes

- 5470b13: Adds `createBarrier` and `burst` to `@cosmicdrift/kumiko-testing/helpers` and exposes the resolved pool size as `TestStack.dbPoolMax`, so concurrency tests prove that handler calls overlapped instead of racing a sleep.
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: Deterministic concurrency test helpers
  detail: createBarrier proves handler calls overlapped, burst fires N requests and tallies statuses with a guard against the pool size, TestStack exposes dbPoolMax.
  -->

### Patch Changes

- @cosmicdrift/kumiko-framework@0.381.0
  - @cosmicdrift/kumiko-guards@0.381.0
  - @cosmicdrift/kumiko-types@0.381.0

## 0.380.0

### Patch Changes

- 07ccdc9: The compile-time write lock on event-fed tables is fail-closed: a write compiles only for a Writable table or a runner that carries the executor capability, so type-erased tables are rejected instead of accepted.
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Writes compile only for Writable tables or capable runners
  detail: The negative ExecutorOnly brand is replaced by positive brands. table(), defineUnmanagedTable and deriveEntityTableMeta with source "unmanaged" return Writable tables; buildEntityTable and r.projection tables do not. insertOne, updateMany, deleteMany, the upsert and counter helpers and the TenantDb and db.global() write methods accept a Writable table, or any table when the runner is an ExecutorManagedRunner or ExecutorManagedTenantDb. Widening a table to SchemaTable or EntityTableMeta drops the brand, so erased tables no longer compile. Projection apply functions receive tx as ExecutorManagedRunner. The runtime lock is unchanged.
  migration: Apply functions that annotate `tx` as `DbRunner`, inline or standalone, type it as `ExecutorManagedRunner` (or drop the annotation / annotate the function with SingleStreamApplyFn/MultiStreamApplyFn). Own write helpers take `WritableTable` for direct-write tables, or `ExecutorManagedRunner` / `ExecutorManagedTenantDb` when they write event-fed tables from an apply, rebuild or tenant-destroy context, instead of `SchemaTable`/`EntityTableMeta`. Tables annotated as `SchemaTable` lose the `Writable` brand; drop the annotation or add `& Writable`. Tenant-destroy hooks keep using the db they receive. Affects kumiko-enterprise, solon, money-horse, kumiko-studio, publicstatus.
  -->
- Updated dependencies [07ccdc9]
  - @cosmicdrift/kumiko-framework@0.380.0
  - @cosmicdrift/kumiko-types@0.380.0
  - @cosmicdrift/kumiko-guards@0.380.0

## 0.379.0

### Patch Changes

- 94d55c0: Event-fed tables (r.entity and r.projection) reject direct writes at runtime. Only the entity executor, projection apply and rebuild, declared unsafe projection steps, tenant-destroy hooks and the new deleteRowsWithoutReplayableStream helper may write them. unsafeRaw() no longer unlocks them.
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Direct writes on event-fed tables throw at runtime
  detail: buildEntityTable and r.projection mark their tables. insertOne, updateMany, deleteMany, the upsert and counter helpers, ctx.db write methods and db.global() writes throw AccessDeniedError on a marked table unless the runner carries the framework write capability. The executor, projection apply, rebuild, unsafeProjectionDelete, tenant-destroy hooks and deleteRowsWithoutReplayableStream hold it; ctx.db.unsafeRaw() never does. Retention deletes only rows whose stream is gone or archived. The cascade delete hook, the soft-delete purge jobs and seedReferenceData now write through the executor, so their effect survives a rebuild; cascade children are written as the system user, and softDelete children are soft-deleted instead of hard-deleted. The direct-entity-writes guard has no exceptions left.
  migration: Write event-fed rows through the executor (r.crud, ctx.write, createEventStoreExecutor). Projection apply functions must use the db they receive. Test seeds and teardown use seedRow, seedRows, updateRows, deleteRows and clearTables from kumiko-testing instead of hand-written wipe helpers. Do not pass ctx.db.unsafeRaw() to code that deletes event-fed rows; pass ctx.db inside a tenant-destroy hook. Retention code calls deleteRowsWithoutReplayableStream after pruning or archiving the events. seedReferenceData takes the registry instead of a table map. Affects kumiko-enterprise, kumiko-studio and solon.
  -->
- 7b01b0d: Internal peer dependencies between the Kumiko packages are `workspace:*`, so publish pins them to the exact release version instead of an open range.
  
  <!-- kumiko-changes
  feature: cli
  type: improvement
  title: Internal peer dependencies are published as exact versions
  detail: The peer dependencies between the Kumiko packages (cli, guards, bundled-features, testing) are workspace:* in the repo, so publish pins them to the release version instead of an open range.
  -->
- Updated dependencies [ba1a10e]
- Updated dependencies [aa886cc]
- Updated dependencies [ba1a10e]
- Updated dependencies [ba1a10e]
- Updated dependencies [ba1a10e]
- Updated dependencies [632da48]
- Updated dependencies [94d55c0]
- Updated dependencies [d72e1fc]
- Updated dependencies [ba1a10e]
- Updated dependencies [632da48]
- Updated dependencies [e71d63f]
- Updated dependencies [9d81e04]
- Updated dependencies [7b01b0d]
- Updated dependencies [7b01b0d]
- Updated dependencies [ece210b]
- Updated dependencies [7b01b0d]
- Updated dependencies [7b01b0d]
- Updated dependencies [ece210b]
- Updated dependencies [434be6e]
  - @cosmicdrift/kumiko-framework@0.379.0
  - @cosmicdrift/kumiko-types@0.379.0
  - @cosmicdrift/kumiko-guards@0.379.0

## 0.378.0

### Patch Changes

- Updated dependencies [2d7ee3e]
- Updated dependencies [0250376]
- Updated dependencies [b029d91]
- Updated dependencies [b029d91]
- Updated dependencies [a08f6d6]
- Updated dependencies [6352d97]
  - @cosmicdrift/kumiko-types@0.378.0
  - @cosmicdrift/kumiko-framework@0.378.0
  - @cosmicdrift/kumiko-guards@0.378.0

## 0.377.0

### Patch Changes

- 9400d43: kumiko-http moves into kumiko-framework and kumiko-repo-manifest into kumiko-guards. The old packages stay as deprecated re-export shims until the consumer pass of wave 4. The new `package-merge` codemod rewrites imports and package.json dependencies.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: http moved into framework
  detail: egress(), the host policy helpers and their errors are implemented in @cosmicdrift/kumiko-framework/http. @cosmicdrift/kumiko-http now only re-exports that subpath and is removed after the consumer pass of wave 4.
  migration: Run bun kumiko-upgrade --apply, or bun kumiko codemod package-merge . --write. It rewrites imports of @cosmicdrift/kumiko-http to @cosmicdrift/kumiko-framework/http and replaces the kumiko-http dependency in package.json with kumiko-framework.
  codemod: scripts/codemod/package-merge.ts
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: repo-manifest moved into guards
  detail: The kumiko.json schema and loader are exported from @cosmicdrift/kumiko-guards/repo-manifest, the app port reader from @cosmicdrift/kumiko-guards/repo-manifest/app-ports. @cosmicdrift/kumiko-repo-manifest now only re-exports them and is removed after the consumer pass of wave 4. @cosmicdrift/kumiko-framework is an optional peer for the app-ports subpath.
  migration: Run bun kumiko-upgrade --apply, or bun kumiko codemod package-merge . --write. It rewrites imports of @cosmicdrift/kumiko-repo-manifest (and its /app-ports subpath) to @cosmicdrift/kumiko-guards/repo-manifest and replaces the dependency in package.json with kumiko-guards.
  codemod: scripts/codemod/package-merge.ts
  -->
  
  <!-- kumiko-changes
  feature: http
  type: improvement
  title: kumiko-http is a deprecated shim over kumiko-framework/http
  detail: The package only re-exports @cosmicdrift/kumiko-framework/http and is removed after the consumer pass of wave 4.
  migration: Import from @cosmicdrift/kumiko-framework/http, or run bun kumiko codemod package-merge . --write.
  -->
  
  <!-- kumiko-changes
  feature: repo-manifest
  type: improvement
  title: kumiko-repo-manifest is a deprecated shim over kumiko-guards/repo-manifest
  detail: The package only re-exports @cosmicdrift/kumiko-guards/repo-manifest and its app-ports subpath and is removed after the consumer pass of wave 4.
  migration: Import from @cosmicdrift/kumiko-guards/repo-manifest, or run bun kumiko codemod package-merge . --write.
  -->
  
  <!-- kumiko-changes
  feature: cli
  type: improvement
  title: kumiko codemod lists package-merge
  detail: kumiko codemod package-merge rewrites imports and package.json dependencies of merged packages.
  -->
- c00af64: kumiko-renderer-web moves into kumiko-renderer as `@cosmicdrift/kumiko-renderer/web` (with `/web/styles.css` and `/web/theme-plugin`). The old package stays as a deprecated re-export shim until the consumer pass of wave 4. The `package-merge` codemod rewrites imports, package.json dependencies and, new, CSS `@import`/`@plugin`/`@config` specifiers.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: renderer-web moved into renderer
  detail: The web bindings are exported from @cosmicdrift/kumiko-renderer/web, the stylesheet from @cosmicdrift/kumiko-renderer/web/styles.css and the Tailwind theme plugin from @cosmicdrift/kumiko-renderer/web/theme-plugin. @cosmicdrift/kumiko-renderer-web now only re-exports these and is removed after the consumer pass of wave 4.
  migration: Run bun kumiko-upgrade --apply, or bun kumiko codemod package-merge . --write. It rewrites imports and CSS @import lines of @cosmicdrift/kumiko-renderer-web (including /styles.css and /theme-plugin) to @cosmicdrift/kumiko-renderer/web and replaces the dependency in package.json with kumiko-renderer.
  codemod: scripts/codemod/package-merge.ts
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: package-merge codemod covers renderer-web and CSS files
  detail: The mapping table of the package-merge codemod gained the renderer-web move into kumiko-renderer/web, and the codemod now also rewrites .css files (@import, @plugin, @config). A @source path into the old package is reported for manual follow-up.
  codemod: scripts/codemod/package-merge.ts
  -->
  
  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: kumiko-renderer-web is a deprecated shim over kumiko-renderer/web
  detail: The package only re-exports @cosmicdrift/kumiko-renderer/web and its theme-plugin, and its styles.css imports the new stylesheet. It is removed after the consumer pass of wave 4.
  migration: Import from @cosmicdrift/kumiko-renderer/web, or run bun kumiko codemod package-merge . --write.
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: renderer-boundaries guard leaves the web subtree unscanned
  detail: renderer/src/web may use the DOM and every web dependency; the shared renderer root and headless/live must not import it. The tailwind-scan-surface guard follows the new stylesheet location through package exports and shim imports.
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: comment-lang touched mode pairs renames
  detail: The touched mode diffs a moved file against its old path, so moving a file no longer counts every German comment in it as new.
  -->
  
  <!-- kumiko-changes
  feature: cli
  type: fix
  title: project rebuild keeps blind indexes and aborts without crypto, events prune names its aggregate types
  detail: `kumiko project rebuild` now wires the subject KMS and blind-index key from the env like `schema apply` and `ops backfill-pii`, so rebuilding a PII projection no longer nulls its bidx columns. Without the crypto env an app with PII fields aborts the rebuild unless `--allow-plaintext-pii <reason>` is passed. `kumiko events prune` takes the required `--aggregate-types <a,b>` flag; before, it always failed because pruneEvents needs explicit aggregate types.
  -->
- Updated dependencies [e552c13]
- Updated dependencies [c00af64]
- Updated dependencies [60a29a8]
- Updated dependencies [9400d43]
- Updated dependencies [c00af64]
- Updated dependencies [c00af64]
- Updated dependencies [fd450c2]
  - @cosmicdrift/kumiko-framework@0.377.0
  - @cosmicdrift/kumiko-types@0.377.0
  - @cosmicdrift/kumiko-guards@0.377.0

## 0.376.0

### Minor Changes

- e3e3faa: kumiko-testing no longer reaches into bundled-features or dev-server. The functions that need them (`setupAppTestStack`, `seedTenant`, `persistTenantRows`, `createE2eSeedRoutes`) are bound in the new `@cosmicdrift/kumiko-dev-server/testing` subpath, so the testing package has no optional peers left. Framework tests that exercised dispatcher-live, dev-server or the tier engine moved into the packages they test, and `scripts/check-package-cycles.ts` checks the package graph.
  
  <!-- kumiko-changes
  feature: testing
  type: breaking
  title: Test stack and seed helpers moved to @cosmicdrift/kumiko-dev-server/testing
  detail: setupAppTestStack, SetupAppTestStackOptions, seedTenant, persistTenantRows and createE2eSeedRoutes are no longer exported from @cosmicdrift/kumiko-testing; the bundled-features and dev-server optional peers are gone.
  migration: Import the five names from @cosmicdrift/kumiko-dev-server/testing and add @cosmicdrift/kumiko-dev-server to your dependencies; run bun kumiko-upgrade --apply to rewrite the imports. Namespace imports are listed as manual.
  codemod: scripts/codemod/testing-injection.ts
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: ./testing subpath with the bound test stack and seed helpers
  detail: setupAppTestStack, seedTenant, persistTenantRows and createE2eSeedRoutes, wired to the bundled user, tenant and auth features.
  -->

### Patch Changes

- 6a15526: Managed workflows pin the infra reusables through `package.json#kumiko.deploy.infraRef` and have a public variant. `kumiko-upgrade --apply` writes a CHANGELOG.md. The pre-push bypass is gone. The testing preload reads the Meilisearch port from the app config.
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: Managed workflows take infraRef, visibility and app-* jobs
  detail: ci.yml and release.yml render the infra reusables as @<infraRef> from package.json#kumiko.deploy.infraRef. Without it sync-managed renders @main and kumiko check managed warns; this warning becomes an error in a later release. kumiko.deploy.visibility "public" renders a self-contained ci.yml and a release.yml that only prints the gh workflow run hint for the public rollout. Jobs named app-* survive a sync and are not drift. kumiko.deploy.docStatusGuard false renders doc-status-guard false.
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: The pre-push bypass is gone
  detail: PRE_PUSH_SKIP no longer skips the hook, neither in the shipped hook nor in kumiko-pre-push. KUMIKO_CHECK_WT=1 only stops the hook from re-entering a wrapping scripts/check-wt.sh. The i18n-keys guard treats keys defined by installed @cosmicdrift packages as known.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: kumiko-upgrade writes CHANGELOG.md and shows manual entries with --verbose
  detail: --apply adds one section per bump to CHANGELOG.md in the app (changed packages, breaking titles, manual migrations with status, codemods applied); a re-run of the same bump replaces its section. --verbose prints detail and migration of the open manual entries. A second --apply keeps the codemods already recorded in the marker. The biome-app preset allows console in bin and scripts. AppConfig takes an optional includeBundled flag that the managed kumiko/schema.ts uses to compose the bundled auth features.
  -->
  
  <!-- kumiko-changes
  feature: repo-manifest
  type: improvement
  title: App port reader moves to repo-manifest/app-ports
  detail: listAppPorts, findPortCollisions, scanWorkspaceApps and readStaticAppConfig are exported from @cosmicdrift/kumiko-repo-manifest/app-ports. dev-server managed-files re-exports the same names.
  -->
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: MEILI_URL in the test preload follows the app's Meilisearch port
  detail: service-env-defaults derives MEILI_URL from ports.infra.meilisearch of the app's kumiko.config.ts when the variable is unset; without a configured port the old default stays.
  -->
  
  <!-- kumiko-changes
  feature: cli
  type: fix
  title: kumiko ports and sync-managed use the shared port reader and print managed warnings
  detail: kumiko ports reads from repo-manifest/app-ports; check managed and sync-managed print the infraRef warning.
  -->
- Updated dependencies [05ba6c5]
- Updated dependencies [6a15526]
- Updated dependencies [e3e3faa]
  - @cosmicdrift/kumiko-types@0.376.0
  - @cosmicdrift/kumiko-framework@0.376.0
  - @cosmicdrift/kumiko-repo-manifest@0.376.0

## 0.375.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.375.0
  - @cosmicdrift/kumiko-types@0.375.0

## 0.374.0

### Patch Changes

- Updated dependencies [40b8667]
- Updated dependencies [de5d674]
- Updated dependencies [47e3a05]
- Updated dependencies [926e08e]
- Updated dependencies [1d72366]
- Updated dependencies [c3df9a2]
- Updated dependencies [1b710f1]
- Updated dependencies [8e735ed]
- Updated dependencies [fc221ab]
  - @cosmicdrift/kumiko-types@0.374.0
  - @cosmicdrift/kumiko-framework@0.374.0

## 0.373.0

### Patch Changes

- Updated dependencies [6913834]
- Updated dependencies [6913834]
  - @cosmicdrift/kumiko-framework@0.373.0
  - @cosmicdrift/kumiko-types@0.373.0

## 0.372.0

### Minor Changes

- a45b3ee: `defineAppE2eConfig` can target a running instance, and `csrfFetch` reads the https csrf cookie
  
  Set `KUMIKO_E2E_REMOTE_BASE_URL` (http or https URL) and the template starts no web server and uses that URL as `baseURL`; `KUMIKO_E2E_STORAGE_STATE` adds a recorded Playwright session file. Timeouts, viewport and device scale factor stay with the template, so a `*.real.spec.ts` runs unchanged against staging or prod. A storage state without a remote base URL, or a URL that is not http(s), fails with a clear message.
  
  `csrfHeaderFromCookies` and `csrfFetch` now find the csrf cookie under both `__Host-kumiko_csrf` (https) and `kumiko_csrf` (http), prefixed first. Against an https target they used to answer 403 `csrf_token_mismatch`.
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: defineAppE2eConfig runs against a remote instance via KUMIKO_E2E_REMOTE_BASE_URL; csrfFetch handles the __Host- csrf cookie
  detail: KUMIKO_E2E_STORAGE_STATE supplies a recorded session. Without the remote env nothing changes.
  -->
- 27b759f: Orphaned upload bytes are swept
  
  Bytes written by `POST /files`, `createFileRefFromBytes`, `uploadFileBytesBeforeTransaction` and the seed `createFileRef` are recorded in the new `store_file_upload_ledger` table before they reach storage. The commit that creates the fileRef row removes the ledger row in its own transaction. The new hourly `files:job:sweep-orphaned-uploads` job deletes the bytes (original and derivatives) of uploads still unclaimed after `uploadSweepGraceHours` (default 24, minimum 1; option of `createFilesFeature`). A commit that arrives after its upload was swept fails with `upload expired`. Plain `files.ref(key).write()` stays untracked and is never swept.
  
  `FileContext` gains `writeUploadBytes` and `forgetUploadBytes`, `FileProviderResolver` may carry `uploadLedgerFor`, and `TenantDb.deleteMany` now returns the number of deleted rows. Build a tenant's `FileContext` with `createTenantFileContext(resolver, tenantId)` so it carries the resolver's ledger.
  
  <!-- kumiko-changes
  feature: files
  type: breaking
  title: Orphaned upload bytes are swept through a new upload ledger
  detail: The files feature registers the store_file_upload_ledger table and an hourly sweep job. FileContext has the new methods writeUploadBytes and forgetUploadBytes, which the four upload paths use; a custom FileContext or resolver must provide the ledger (withUploadLedger wraps a resolver). TenantDb.deleteMany resolves to the number of deleted rows instead of void. A fileRef commit whose ledger row was already swept throws InternalError "upload expired".
  migration: Generate and apply a migration with `kumiko-schema generate` — uploads fail without the new store_file_upload_ledger table
  -->
- 221f81c: JWT verification drops the `system` and `all` roles
  
  A token signed with the right key could carry `roles: ["system"]` and be treated as the in-process System identity. `verify()` now removes `system` and `all` from the roles claim; minting never grants them. `anonymous`, `SystemAdmin` and all other roles are kept. The test request helper (`stack.http.*`) now throws when handed a user with the `system` role; use `stack.dispatcher.write/query` for system calls.
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Tokens carrying system or all lose those roles on verify
  detail: jwt.verify strips the system and all roles that session minting never grants, so a self-signed or leaked-key token cannot act as System.
  migration: Apps that mint their own tokens with the `system` role must stop doing so and use `createSystemUser` or system dispatch in-process instead. Tokens issued by the framework are unaffected. Tests that send a system user over `stack.http.*` must switch to `stack.dispatcher.write/query`.
  -->

### Patch Changes

- Updated dependencies [a4401ab]
- Updated dependencies [de53a14]
- Updated dependencies [236858e]
- Updated dependencies [5cd8710]
- Updated dependencies [27b759f]
- Updated dependencies [221f81c]
- Updated dependencies [dca222d]
- Updated dependencies [2cb8b4f]
- Updated dependencies [4224023]
- Updated dependencies [9bc4bc4]
- Updated dependencies [7c04d2a]
  - @cosmicdrift/kumiko-framework@0.372.0
  - @cosmicdrift/kumiko-types@0.372.0

## 0.371.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.371.1
  - @cosmicdrift/kumiko-types@0.371.1

## 0.371.0

### Patch Changes

- 5a822b2: Consumer findings from the second rollout wave
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: Default mail resolveEmail finds users of any tenant
  detail: The default resolveEmail of the mail boot option loads the user by id only. Rows in read_users carry the system tenant, so the former tenantId filter returned null for every real tenant.
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: extraContext factories see the boot env, billing hook and new exports
  detail: The merged env, including the defaults of declarative boot options such as FILE_STORAGE_PROVIDER from fileStorage, is passed to extraContext factories as env. resolveBillingOption, parseRunMode, HostDispatchFn, buildDemoModeRoute and withDemoReadOnlyFetch are exported from the package index. The billing boot option accepts afterSync.
  -->
  
  <!-- kumiko-changes
  feature: file-provider-s3
  type: improvement
  title: S3 endpoint over http outside production
  detail: s3EndpointSchema rejects http on non-loopback hosts only when NODE_ENV=production, so compose hostnames such as minio work in smoke setups.
  -->
  
  <!-- kumiko-changes
  feature: auth-foundation
  type: improvement
  title: Boot warning when anonymous routes run without anonymousAccess
  detail: A boot warning names anonymousAccess when host-routing, managed-pages or legal-pages is mounted without it; anonymous requests get no tenant until the option is set.
  -->
  
  <!-- kumiko-changes
  feature: billing-foundation
  type: improvement
  title: Billing webhook sync exposes afterSync
  detail: The billing webhook sync calls afterSync({ tenantId, tier, changed, event }) after every webhook, with changed false when the tier stayed the same.
  -->
  
  <!-- kumiko-changes
  feature: delivery
  type: improvement
  title: Unsubscribe endpoint answers form posts with an HTML page
  detail: POST on the delivery unsubscribe route returns an HTML confirmation page for a form post and JSON for a bare POST. The behavior is unchanged; this only documents it.
  migration: Clients that post the unsubscribe form expect HTML, API clients that post without a form content type expect JSON. No code change is needed.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Dry-run env table and boot check respect required overrides and the fileStorage default
  detail: The env table of KUMIKO_DRY_RUN_ENV=boot shows a variable as required when the app schema overlays required() on an optional field, and the error says required. The schema-cli boot check applies runProdApp's fileStorage default instead of demanding FILE_STORAGE_PROVIDER.
  -->
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: Scaffold test:dom passes without test files
  detail: The scaffold sets test:dom to pass without test files and adds the devDependencies @testing-library/react, @testing-library/dom and @happy-dom/global-registrator.
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: Pre-push shim stops at the repo boundary, nearest kumiko.json wins, process.env guard covers bin
  detail: The pre-push shim searches upward only through ancestors up to the git root and fails with a message when nothing is found. findLocalRepo prefers the nearest kumiko.json over the git root. guard-no-direct-process-env scans bin/**/*.ts including bin/ops.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: composeGdprStack access, composePagesStack terms, migrate-step project name
  detail: composeGdprStack({ access }) is passed to compliance-profiles and composeOpsStack({ access }) to delivery as their handler roles. composePagesStack({ terms }) is passed to legal-pages. DevHostDispatch and DevHostDispatchResult are exported. The migrate-step.sh template and the managed pre-push template follow the show-pony version, with the compose project name taken from docker compose config.
  -->
  
  <!-- kumiko-changes
  feature: cli
  type: improvement
  title: kumiko codemod lists and runs codemods
  detail: kumiko codemod lists the codemods without a name. kumiko codemod <name> runs one against the current directory as a dry run and applies it with --write.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Missing-screen page spaces title and hint like other cards
  detail: The page-not-available card renders title and hint through the Card title and subtitle slots.
  -->
  
  <!-- kumiko-changes
  feature: locale-de
  type: improvement
  title: errors.demoReadOnly translated
  detail: The read-only demo error has German copy in the informal and formal catalogs.
  -->
  
  <!-- kumiko-changes
  feature: locale-es
  type: improvement
  title: errors.demoReadOnly translated
  detail: The read-only demo error has Spanish copy.
  -->
- Updated dependencies [5a822b2]
  - @cosmicdrift/kumiko-framework@0.371.0
  - @cosmicdrift/kumiko-types@0.371.0

## 0.370.0

### Minor Changes

- 8ff5d19: envSchema required, boot dry run checks the env without values
  
  <!-- kumiko-changes
  feature: server-runtime
  type: breaking
  title: runProdApp requires envSchema
  detail: envSchema on runProdApp is no longer optional. Without it the boot throws a KumikoBootError that points to composeEnvSchema. An app without its own variables passes composeEnvSchema({ core: frameworkCoreEnvSchema, features }).
  migration: Pass envSchema: composeEnvSchema({ core: frameworkCoreEnvSchema, features }) to runProdApp, with composeEnvSchema from @cosmicdrift/kumiko-framework/env and frameworkCoreEnvSchema from @cosmicdrift/kumiko-dev-server/env-schema. App-level variables go into extend. Delete hand-written env checks that ran before runProdApp; the schema covers them.
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: KUMIKO_DRY_RUN_ENV=boot prints an env table and exits 0 on missing values
  detail: The boot dry run lists every variable of the composed schema with its feature, whether it is required, and whether it is set, missing or invalid. DATABASE_URL, REDIS_URL and JWT_SECRET appear with source server-runtime when the schema does not declare them, since runProdApp reads them itself. Values are never printed, and a validation message that quotes the value is replaced. A keyring the master-key provider cannot use fails the dry run. An invalid value exits 1. A missing required value exits 0 and says the feature wiring was not validated; with every variable present the dry run validates the wiring as before. NODE_ENV=production does not change this. The MFA secret binding and other env reads run after this exit, so an empty env no longer crashes the dry run.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: inspectEnv, renderEnvInspection and the dry-run mode parser
  detail: inspectEnv(schema, env, { sources }) checks each field on its own and returns its status (set, unset, missing, invalid) without the value; renderEnvInspection renders those rows as the boot table. parseDryRunEnvMode reads KUMIKO_DRY_RUN_ENV (1, true, human, json, pulumi, k8s, boot) and isDryRunEnvActive tells module-level code whether a dry run is running. DRY_RUN_ENV_VAR names the variable.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: createEnvMasterKeyProvider defers the keyring check in a dry run
  detail: While KUMIKO_DRY_RUN_ENV is set, createEnvMasterKeyProvider no longer throws at construction on a missing or malformed keyring; the first key operation throws instead. Apps that build the provider at module load can run the boot dry run on an empty env. Outside a dry run the check still runs at construction, and the boot probe for encrypted entity fields forces it in both cases.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: runDevApp binds the MFA token secrets
  detail: When auth-mfa is mounted and JWT_SECRET is set, runDevApp binds the MFA token secrets the same way runProdApp does.
  -->
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: setupTestStack binds the MFA token secrets
  detail: setupTestStack binds the auth-mfa token secrets from the stack's JWT secret, independent of the host env, so tests that mount auth-mfa without explicit secrets keep working.
  -->
- c051152: Managed files, kumiko.config.ts with defineAppConfig, script standard and port registry
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: defineAppConfig in @cosmicdrift/kumiko-framework/config, plus biome and tsconfig presets for apps
  detail: kumiko.config.ts default-exports defineAppConfig({ features, prodFeatures?, client: { entries }, ports: { dev, e2e, infra? } }). defineAppConfig throws on ports outside 1..65535, a port claimed twice within the app, an empty client.entries list and entries that leave the app. allAppFeatures(config) returns features plus prodFeatures. New exports @cosmicdrift/kumiko-framework/biome (Biome 2.5.7 preset with vcs.useIgnoreFile false) and @cosmicdrift/kumiko-framework/tsconfig.app.json; an app's biome.json and tsconfig.json extend them and keep their own overrides next to extends.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: Managed files: one template source for the scaffold, kumiko check managed and kumiko sync-managed
  detail: deploy/Dockerfile, deploy/Dockerfile.dockerignore, deploy/migrate-step.sh, .husky/pre-push, .github/workflows/{ci,release,cache-cleanup}.yml, the bunfigs and kumiko/schema.ts carry a kumiko-managed marker on line 1 (line 2 after a shebang or # syntax= line). kumiko new app writes them, plus kumiko.config.ts, bin/server.ts (was bin/dev.ts), bin/env-schema.ts, e2e/_helpers and src/__tests__/_setup.ts; bunfig.ci.toml is gone. kumiko/schema.ts is generated from kumiko.config.ts. kumiko-init-deploy prints a deprecation notice and goes away in the next release. Release targets come from package.json#kumiko.deploy.namespace and .deployment (default: the app name).
  migration: Existing apps: add kumiko.config.ts with defineAppConfig, then run kumiko sync-managed (dry run), kumiko sync-managed --write --adopt for files that are identical or should follow the template, and mark deliberate deviations with "# kumiko-managed: local <reason>" on line 2. Until kumiko.config.ts calls defineAppConfig, kumiko check only warns about drift and missing scripts.
  -->
  
  <!-- kumiko-changes
  feature: cli
  type: improvement
  title: kumiko check gains the managed and scripts steps; new kumiko sync-managed and kumiko ports
  detail: kumiko check managed compares framework-owned files with the installed templates and prints a diff; files with a local marker are skipped and listed. kumiko check scripts requires dev, build, start, typecheck, lint, check, test, test:unit, test:integration, test:integration:ci, test:dom (with uiRoots), test:real, e2e, e2e:real, screenshots and prepare, and lists extras. Both steps fail only once the app calls defineAppConfig. kumiko check accepts step ids as positional filters (kumiko check managed scripts). kumiko sync-managed [--write] [--adopt] writes the templates; it never overwrites a file without marker unless --adopt is passed, never touches local files and refuses symlinked paths. kumiko ports [workspace-root] lists the ports of every app below the root and exits 1 on a collision. kumiko agent lint also checks prodFeatures.
  -->
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: renderTestSetup writes the standard test scripts, bunfig.dom.toml and the helper homes
  detail: The scaffolded test setup now adds test:unit, test:integration:ci, test:dom and screenshots, writes bunfig.dom.toml (with @happy-dom/global-registrator as devDependency), e2e/_helpers/index.ts and src/__tests__/_setup.ts.
  -->
- 8ff5d19: Follow-ups from the shim removal: typed hook events, a standalone EventDef factory and stricter escapeHatch checks
  
  <!-- kumiko-changes
  feature: types
  type: breaking
  title: SaveContext.event and DeleteContext.event are required
  detail: postSave and postDelete hooks always receive the stored event, so event is no longer optional on SaveContext and DeleteContext. Hooks read the caller from event.createdBy instead of guarding for undefined.
  migration: Code that builds a SaveContext or DeleteContext by hand, usually in tests, sets event, for example with createTestStoredEvent() from @cosmicdrift/kumiko-testing/helpers. Drop optional chaining on ctx.event in hooks.
  -->
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: createTestStoredEvent builds a StoredEvent fixture
  detail: createTestStoredEvent(overrides) from @cosmicdrift/kumiko-testing/helpers returns a complete StoredEvent with stable defaults, for hook tests that construct SaveContext or DeleteContext directly.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: createEventDef builds an EventDef without a registrar
  detail: createEventDef({ feature, name, schema, version?, piiFields? }) from @cosmicdrift/kumiko-framework/engine returns the same EventDef that r.defineEvent returns, including the PII field validation, so shared event definitions can live outside a defineFeature callback.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: escapeHatch on a spread entity query handler requires SystemAdmin access
  detail: A query handler that spreads defineEntityListHandler or defineEntityDetailHandler and adds escapeHatch afterwards skipped the SystemAdmin-only access check that the factory option enforces. Registration now applies the same check and throws for any other access.
  migration: Pass escapeHatch as an option of defineEntityListHandler or defineEntityDetailHandler with access { roles: access.systemAdmin }, or write a plain r.queryHandler that does not reuse the entity convention handler when a tenant-scoped query needs a raw lookup.
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: makeSeedCreateFileRef is exported
  detail: makeSeedCreateFileRef and the SeedCreateFileRef type are exported from @cosmicdrift/kumiko-server-runtime, so app seed scripts can create file references the same way the bootstrap seeder does.
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: Runtime-isolation guard resolves imports through the TypeScript resolver
  detail: The runtime-isolation guard resolves import and re-export targets with ts.resolveModuleName, so path aliases and package exports are followed, and classifies e2e directories as test code. resolveImportTargetPath is exported for other guards.
  -->

### Patch Changes

- Updated dependencies [8ff5d19]
- Updated dependencies [79a0aa6]
- Updated dependencies [8ff5d19]
- Updated dependencies [4a6e151]
- Updated dependencies [c051152]
- Updated dependencies [8ff5d19]
- Updated dependencies [8ff5d19]
  - @cosmicdrift/kumiko-framework@0.370.0
  - @cosmicdrift/kumiko-types@0.370.0

## 0.369.0

### Patch Changes

- Updated dependencies [57c0cff]
- Updated dependencies [57c0cff]
- Updated dependencies [a4cab24]
  - @cosmicdrift/kumiko-types@0.369.0
  - @cosmicdrift/kumiko-framework@0.369.0

## 0.368.0

### Minor Changes

- fbc0759: One DB connection factory: createDbConnection({ url, ... }) on postgres-js, and the query helpers move from the bun-db subpath into the db subpath
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: createDbConnection({ url, ... }) is the only connection factory, query helpers move from /bun-db to /db
  detail: |
    postgres-js is the only DB driver. createDbConnection takes one options object, is synchronous and accepts the new options ssl and onNotice. The Bun.SQL provider, createConnection, createPgConnection and DB_PROVIDER are removed. The query helpers (selectMany, insertOne, transaction, asRawClient, ...) keep their API and are now exported from @cosmicdrift/kumiko-framework/db. The `tx` handed to the transaction() callback is typed as DbTx (the postgres-js transaction handle it always was at runtime) instead of the Bun.SQL instance type; a helper that takes `db: DbConnection` and receives that tx needs `DbRunner` or `DbTx`.
  
    The positional form createDbConnection(url, options) and the @cosmicdrift/kumiko-framework/bun-db subpath keep working as deprecated aliases and are removed in the first release after 2026-10-29.
  
    old -> new:
      createConnection(url, options) (async) -> createDbConnection({ url, ...options }) (sync)
      createPgConnection(url, options) -> createDbConnection({ url, ...options })
      createDbConnection(url, options) -> createDbConnection({ url, ...options }) (positional form is deprecated)
      @cosmicdrift/kumiko-framework/bun-db -> @cosmicdrift/kumiko-framework/db (deprecated alias until the first release after 2026-10-29)
  
    Removed without replacement: createBunDbConnection, bunDbConnectionOptionsFromEnv, the BunDbConnection, BunDbTx, BunDbRunner and BunDbConnectionOptions types, DbPoolHandle (use DbConnectionHandle), the PgListenClient re-export from /bun-db (import it from @cosmicdrift/kumiko-types/db-connection) and the DB_PROVIDER environment variable.
  migration: Run `bun kumiko-upgrade --apply`. It rewrites bun-db imports to /db, createDbConnection(url, options) and createConnection/createPgConnection calls to the object form, and reports leftovers (removed Bun.SQL exports, DB_PROVIDER) with file and line. Remove DB_PROVIDER from your env files.
  codemod: scripts/codemod/db-factory.ts
  -->
- 1404b33: Test stack and test helpers move from kumiko-framework to kumiko-testing; the old framework paths stay as deprecated re-exports
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Test stack and helpers moved to kumiko-testing, old framework paths are deprecated
  detail: |
    Everything a test needs now lives in @cosmicdrift/kumiko-testing. Its core (stack, helpers, preload, bunfig, integration-runner) depends only on kumiko-framework and kumiko-types; bundled-features and dev-server are optional peers used by the root entry and /e2e. Install kumiko-testing as a dev dependency where tests import it.
  
    The old framework paths re-export the new ones and are removed in the first release after 2026-10-29. Production symbols that tests also use stay in the framework.
  
    old -> new:
      @cosmicdrift/kumiko-framework/stack -> @cosmicdrift/kumiko-testing/stack
      TestUsers, testTenantId, testUserId, createTestUser from /stack -> @cosmicdrift/kumiko-framework/seeding
      @cosmicdrift/kumiko-framework/testing -> @cosmicdrift/kumiko-testing/helpers
      bridgeStub from /testing and /testing/handler-context -> @cosmicdrift/kumiko-framework/engine
      @cosmicdrift/kumiko-framework/testing/real-providers -> @cosmicdrift/kumiko-testing/helpers/real-providers
      @cosmicdrift/kumiko-framework/testing/e2e-generator -> @cosmicdrift/kumiko-testing/helpers/e2e-generator
  migration: Run `bun kumiko-upgrade --apply`. It rewrites imports from the old paths and splits mixed imports by target. Add @cosmicdrift/kumiko-testing to devDependencies where it is missing.
  codemod: scripts/codemod/testing-move.ts
  -->

### Patch Changes

- 7949df2: Bundled features are mounted through create*Feature() factories, the two S3 providers merge into createFileProviderS3Feature({ fromEnv }), and @app/define with kumiko codegen is removed
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Bundled feature constants become create*Feature() factories
  detail: |
    Every bundled feature that was mounted as a constant (tagsFeature, ledgerFeature, authFoundationFeature, ...) now has a create<Name>Feature() factory exported from the same subpath, and apps mount `createTagsFeature()` instead of `tagsFeature`. Factories of features without options take no arguments; the ones that already had options keep them. Two calls of a factory give interchangeable instances, so mounting the same feature from two stacks does not trip the "mounted twice as distinct instances" check.
  
    The old constants keep working as deprecated aliases and are removed in the first release after 2026-10-29.
  
    old -> new:
      tagsFeature -> createTagsFeature()
      ledgerFeature -> createLedgerFeature()
      authFoundationFeature -> createAuthFoundationFeature()
      fooBarFeature -> createFooBarFeature() (same rule for every bundled feature constant)
      typeof tagsFeature -> ReturnType<typeof createTagsFeature>
  migration: Run `bun kumiko-upgrade --apply`. It renames the imports and replaces every use with the factory call. It reports aliased imports, re-exports, namespace access, dynamic imports and files that compare a feature by identity with file and line; handle those by hand (one factory call per mount, or keep one shared instance).
  codemod: scripts/codemod/feature-factory.ts
  -->
  
  <!-- kumiko-changes
  feature: file-provider-s3
  type: breaking
  title: The S3 file providers merge into createFileProviderS3Feature({ fromEnv })
  detail: |
    createFileProviderS3Feature() mounts the per-tenant config provider as before. createFileProviderS3Feature({ fromEnv: true }) mounts the env-configured provider (feature name, provider key "s3-env" and requires unchanged). The S3 client helpers (createS3Provider, createS3ProviderFromEnv, parseS3EnvConfig, resolveForcePathStyle, S3ProviderConfig) move to the new subpath @cosmicdrift/kumiko-bundled-features/file-provider-s3/lib.
  
    The subpaths file-provider-s3-env and files-provider-s3 keep working as deprecated re-exports and are removed in the first release after 2026-10-29.
  
    old -> new:
      fileProviderS3EnvFeature from .../file-provider-s3-env -> createFileProviderS3Feature({ fromEnv: true }) from .../file-provider-s3
      fileProviderS3Feature -> createFileProviderS3Feature()
      @cosmicdrift/kumiko-bundled-features/files-provider-s3 -> @cosmicdrift/kumiko-bundled-features/file-provider-s3/lib
  migration: Run `bun kumiko-upgrade --apply`. It rewrites the imports and the env feature mount, and reports `typeof fileProviderS3EnvFeature` and re-exports of it with file and line.
  codemod: scripts/codemod/s3-imports.ts
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: breaking
  title: @app/define and kumiko codegen are removed
  detail: |
    The .kumiko/ codegen (define.ts, types.generated.d.ts, schemas.generated.ts) is gone: runCodegen, scanEvents and their types are no longer exported, the dev server no longer watches r.defineEvent calls, `kumiko codegen` is removed, `kumiko-build --check` is removed and kumiko-build no longer runs a codegen pass. The scaffolded .gitignore no longer lists .kumiko/, so the upgrade marker .kumiko/upgrade-state.json can be committed. ctx.appendEvent stays bound to the augmentable KumikoEventTypeMap; to emit an event with a payload checked against its definition use emitEvent(ctx, eventDef, { aggregateId, aggregateType, payload, headers? }) with the EventDef that r.defineEvent returns (emitEvent now also accepts headers).
  migration: Replace `@app/define` imports with direct framework imports (defineWriteHandler/defineQueryHandler/defineFeature from @cosmicdrift/kumiko-framework/engine, events via r.defineEvent and emitEvent) and drop the `file:./.kumiko` dependency plus the bunfig/tsconfig resolver entries. Known sites: publicstatus 43 files, kumiko-platform 13 (samples), solon 3, money-horse 1, phronexsis 1.
  -->
- Updated dependencies [133ef08]
- Updated dependencies [fbc0759]
- Updated dependencies [7949df2]
- Updated dependencies [39b5de4]
- Updated dependencies [39b5de4]
- Updated dependencies [478ee1f]
- Updated dependencies [1404b33]
  - @cosmicdrift/kumiko-framework@0.368.0
  - @cosmicdrift/kumiko-types@0.368.0

## 0.367.0

### Patch Changes

- Updated dependencies [f6b1803]
- Updated dependencies [f6b1803]
- Updated dependencies [f6b1803]
- Updated dependencies [f6b1803]
- Updated dependencies [f6b1803]
- Updated dependencies [f6b1803]
- Updated dependencies [f6b1803]
- Updated dependencies [f6b1803]
- Updated dependencies [04bf143]
- Updated dependencies [5f2cc2f]
  - @cosmicdrift/kumiko-bundled-features@0.367.0
  - @cosmicdrift/kumiko-types@0.367.0
  - @cosmicdrift/kumiko-framework@0.367.0
  - @cosmicdrift/kumiko-dev-server@0.367.0

## 0.366.0

### Minor Changes

- 3d58dea: Error boundaries keep a render error from blanking the whole page
  
  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: A throwing screen shows an error card instead of a blank page
  detail: createKumikoApp wraps the active screen in a boundary that keeps the shell and navigation visible, shows a card with the screen name and a reload action, and resets on route change. A second boundary around the whole app shows a minimal provider-free fallback. Both log the error with console.error. createKumikoApp takes an onError option for telemetry. kumiko-testing/e2e exports boundaryGuardedTest, a plain Playwright test that fails a spec when a boundary caught an error; the seeded test builds on it.
  -->

### Patch Changes

- Updated dependencies [09d5344]
- Updated dependencies [22b7f6e]
- Updated dependencies [22b7f6e]
- Updated dependencies [a919906]
- Updated dependencies [15d76a8]
- Updated dependencies [22b7f6e]
- Updated dependencies [22b7f6e]
- Updated dependencies [22b7f6e]
- Updated dependencies [22b7f6e]
- Updated dependencies [8a7d835]
- Updated dependencies [7053800]
- Updated dependencies [3d58dea]
- Updated dependencies [5df8e3a]
- Updated dependencies [22b7f6e]
- Updated dependencies [7053800]
  - @cosmicdrift/kumiko-bundled-features@0.366.0
  - @cosmicdrift/kumiko-framework@0.366.0
  - @cosmicdrift/kumiko-types@0.366.0
  - @cosmicdrift/kumiko-dev-server@0.366.0

## 0.365.1

### Patch Changes

- Updated dependencies [93e1a7d]
- Updated dependencies [9a8abc9]
- Updated dependencies [34530bf]
- Updated dependencies [8633239]
- Updated dependencies [34530bf]
- Updated dependencies [34530bf]
  - @cosmicdrift/kumiko-framework@0.365.1
  - @cosmicdrift/kumiko-bundled-features@0.365.1
  - @cosmicdrift/kumiko-types@0.365.1
  - @cosmicdrift/kumiko-dev-server@0.365.1

## 0.365.0

### Patch Changes

- efa6253: defineAppE2eConfig respects .env.local and .env.<NODE_ENV> as well as .env
  
  <!-- kumiko-changes
  feature: testing
  type: fix
  title: E2E webServer env no longer overrides keys from .env.local or .env.<NODE_ENV>
  detail: Keys defined in the app's .env.local or .env.<NODE_ENV> (not only .env) are now left to the server's own dotenv loading instead of being overridden by the template service defaults.
  -->
- 45abe9d: E2e helpers read links and tokens out of captured mails
  
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: extractMailLink and extractMailLinkToken in kumiko-testing/e2e
  detail: mailLinks, extractMailLink(mail, fragment) and extractMailLinkToken(mail, fragment, param) read href values from a captured HTML mail and decode HTML entities such as &#x3D; and &amp; once, so e2e specs no longer need their own mail helper.
  -->
- Updated dependencies [eef5ff1]
- Updated dependencies [84d7f1a]
- Updated dependencies [84d7f1a]
- Updated dependencies [eef5ff1]
- Updated dependencies [cd16f29]
- Updated dependencies [84d7f1a]
- Updated dependencies [72a5c9c]
- Updated dependencies [72a5c9c]
- Updated dependencies [7aa3223]
- Updated dependencies [eef5ff1]
- Updated dependencies [84d7f1a]
- Updated dependencies [84d7f1a]
- Updated dependencies [efa6253]
- Updated dependencies [84d7f1a]
- Updated dependencies [7e1b974]
- Updated dependencies [e4ecaba]
- Updated dependencies [ec7d696]
- Updated dependencies [efa6253]
- Updated dependencies [84d7f1a]
- Updated dependencies [eef5ff1]
- Updated dependencies [8a59aa4]
- Updated dependencies [9424924]
- Updated dependencies [efa6253]
- Updated dependencies [45abe9d]
- Updated dependencies [72a5c9c]
- Updated dependencies [72a5c9c]
- Updated dependencies [81169ec]
- Updated dependencies [84d7f1a]
- Updated dependencies [efa6253]
- Updated dependencies [fbc6938]
- Updated dependencies [5a1cdc1]
- Updated dependencies [efa6253]
- Updated dependencies [eef5ff1]
- Updated dependencies [80e2132]
- Updated dependencies [72a5c9c]
- Updated dependencies [82dc9a4]
- Updated dependencies [82dc9a4]
- Updated dependencies [eef5ff1]
- Updated dependencies [eef5ff1]
- Updated dependencies [82dc9a4]
- Updated dependencies [eef5ff1]
- Updated dependencies [82dc9a4]
- Updated dependencies [eef5ff1]
- Updated dependencies [eef5ff1]
- Updated dependencies [2a33c8d]
- Updated dependencies [eef5ff1]
- Updated dependencies [eef5ff1]
- Updated dependencies [efa6253]
- Updated dependencies [59bbd15]
- Updated dependencies [72a5c9c]
- Updated dependencies [efa6253]
- Updated dependencies [84d7f1a]
- Updated dependencies [efa6253]
- Updated dependencies [45abe9d]
- Updated dependencies [45abe9d]
- Updated dependencies [5e5d83b]
- Updated dependencies [72a5c9c]
- Updated dependencies [a546703]
- Updated dependencies [84d7f1a]
- Updated dependencies [72a5c9c]
- Updated dependencies [efa6253]
- Updated dependencies [5c276e6]
- Updated dependencies [21c5cbc]
- Updated dependencies [26854dd]
- Updated dependencies [fbc6938]
- Updated dependencies [efa6253]
- Updated dependencies [72a5c9c]
- Updated dependencies [efa6253]
- Updated dependencies [b6b75fa]
- Updated dependencies [b6b75fa]
- Updated dependencies [b6b75fa]
- Updated dependencies [72a5c9c]
- Updated dependencies [0f8bff5]
- Updated dependencies [84d7f1a]
- Updated dependencies [067aa7b]
- Updated dependencies [fbc6938]
- Updated dependencies [efa6253]
- Updated dependencies [efa6253]
- Updated dependencies [eef5ff1]
- Updated dependencies [84d7f1a]
- Updated dependencies [84d7f1a]
- Updated dependencies [cd16f29]
- Updated dependencies [72a5c9c]
- Updated dependencies [2a33c8d]
- Updated dependencies [eef5ff1]
- Updated dependencies [72a5c9c]
- Updated dependencies [efa6253]
- Updated dependencies [84d7f1a]
- Updated dependencies [82dc9a4]
- Updated dependencies [eef5ff1]
- Updated dependencies [82dc9a4]
- Updated dependencies [72a5c9c]
  - @cosmicdrift/kumiko-bundled-features@0.365.0
  - @cosmicdrift/kumiko-framework@0.365.0
  - @cosmicdrift/kumiko-types@0.365.0
  - @cosmicdrift/kumiko-dev-server@0.365.0

## 0.364.0

### Patch Changes

- Updated dependencies [15039ce]
- Updated dependencies [8e81d73]
- Updated dependencies [a0dcd31]
- Updated dependencies [fd5009a]
- Updated dependencies [8e81d73]
- Updated dependencies [e9b032f]
- Updated dependencies [15039ce]
- Updated dependencies [cfbffba]
- Updated dependencies [15039ce]
- Updated dependencies [8e81d73]
- Updated dependencies [6b1567e]
- Updated dependencies [2b255c2]
- Updated dependencies [15039ce]
- Updated dependencies [8e81d73]
- Updated dependencies [92a9c52]
- Updated dependencies [fd5009a]
- Updated dependencies [8be3807]
- Updated dependencies [15039ce]
- Updated dependencies [15039ce]
- Updated dependencies [8e81d73]
- Updated dependencies [c181b3f]
- Updated dependencies [8e81d73]
- Updated dependencies [fd5009a]
- Updated dependencies [8e81d73]
- Updated dependencies [8e81d73]
- Updated dependencies [8e81d73]
- Updated dependencies [15039ce]
- Updated dependencies [fd5009a]
- Updated dependencies [fd5009a]
- Updated dependencies [8e81d73]
- Updated dependencies [fd5009a]
- Updated dependencies [15039ce]
- Updated dependencies [8e81d73]
- Updated dependencies [8e81d73]
- Updated dependencies [8e81d73]
- Updated dependencies [b13c0d4]
- Updated dependencies [fd5009a]
- Updated dependencies [dfb2523]
- Updated dependencies [8fb6aa6]
- Updated dependencies [7482ee2]
- Updated dependencies [8e81d73]
- Updated dependencies [8e81d73]
- Updated dependencies [fd5009a]
- Updated dependencies [5a39305]
- Updated dependencies [8e81d73]
- Updated dependencies [8e81d73]
- Updated dependencies [fd5009a]
- Updated dependencies [7482ee2]
- Updated dependencies [f1b4367]
- Updated dependencies [fd5009a]
- Updated dependencies [15039ce]
- Updated dependencies [22f40e1]
- Updated dependencies [5a2bea5]
- Updated dependencies [7482ee2]
- Updated dependencies [7482ee2]
- Updated dependencies [7482ee2]
- Updated dependencies [7482ee2]
- Updated dependencies [7482ee2]
- Updated dependencies [7482ee2]
- Updated dependencies [7482ee2]
- Updated dependencies [7482ee2]
- Updated dependencies [7482ee2]
- Updated dependencies [7482ee2]
- Updated dependencies [7482ee2]
- Updated dependencies [8e81d73]
- Updated dependencies [baf641a]
- Updated dependencies [8e81d73]
- Updated dependencies [92a9c52]
- Updated dependencies [15039ce]
- Updated dependencies [8e81d73]
- Updated dependencies [8be3807]
- Updated dependencies [8e81d73]
- Updated dependencies [15039ce]
- Updated dependencies [68078ee]
- Updated dependencies [15039ce]
- Updated dependencies [15039ce]
- Updated dependencies [b5a6395]
- Updated dependencies [fd5009a]
- Updated dependencies [55f003d]
- Updated dependencies [8e81d73]
- Updated dependencies [fd5009a]
- Updated dependencies [8e81d73]
- Updated dependencies [8e81d73]
  - @cosmicdrift/kumiko-bundled-features@0.364.0
  - @cosmicdrift/kumiko-framework@0.364.0
  - @cosmicdrift/kumiko-types@0.364.0
  - @cosmicdrift/kumiko-dev-server@0.364.0

## 0.363.0

### Patch Changes

- 045f886: Fewer unchecked casts in bundled features, dev-server, server-runtime, testing and cli

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Fewer unchecked casts in bundled features, dev-server, server-runtime, testing and cli
  detail: Casts are replaced by shared type guards, typed query rows and direct Bun typings. Behavior stays the same, except that a tier-resolver registration without a build() factory now fails with a clear error at boot, the kumiko CLI prints the thrown value of non-Error failures instead of "undefined".
  -->

- Updated dependencies [9120f65]
- Updated dependencies [ef689d8]
- Updated dependencies [9120f65]
- Updated dependencies [045f886]
- Updated dependencies [a12e094]
- Updated dependencies [9120f65]
- Updated dependencies [b9a146d]
- Updated dependencies [9120f65]
- Updated dependencies [58452ae]
- Updated dependencies [ef689d8]
- Updated dependencies [ef689d8]
- Updated dependencies [9120f65]
- Updated dependencies [3c6b3da]
- Updated dependencies [09a4aa2]
- Updated dependencies [b022cca]
- Updated dependencies [fcd6eb4]
- Updated dependencies [2972bc2]
- Updated dependencies [ef689d8]
- Updated dependencies [4a748c3]
- Updated dependencies [0a79504]
- Updated dependencies [0a79504]
- Updated dependencies [2972bc2]
- Updated dependencies [9120f65]
- Updated dependencies [7ed530a]
- Updated dependencies [d35e9a0]
- Updated dependencies [549a6f6]
- Updated dependencies [f3fe91e]
- Updated dependencies [3c6b3da]
- Updated dependencies [2972bc2]
- Updated dependencies [3c6b3da]
- Updated dependencies [46b83b8]
- Updated dependencies [cbed66e]
- Updated dependencies [366d89f]
- Updated dependencies [a12e094]
- Updated dependencies [9120f65]
- Updated dependencies [9120f65]
  - @cosmicdrift/kumiko-bundled-features@0.363.0
  - @cosmicdrift/kumiko-framework@0.363.0
  - @cosmicdrift/kumiko-dev-server@0.363.0
  - @cosmicdrift/kumiko-types@0.363.0

## 0.362.0

### Patch Changes

- Updated dependencies [e5c2657]
- Updated dependencies [c455a6c]
- Updated dependencies [0e8fe37]
- Updated dependencies [61f7dd2]
- Updated dependencies [b6870d9]
- Updated dependencies [e5c2657]
- Updated dependencies [e5c2657]
- Updated dependencies [e5c2657]
- Updated dependencies [e5c2657]
- Updated dependencies [75d3e38]
- Updated dependencies [ef14b5a]
  - @cosmicdrift/kumiko-bundled-features@0.362.0
  - @cosmicdrift/kumiko-types@0.362.0
  - @cosmicdrift/kumiko-framework@0.362.0
  - @cosmicdrift/kumiko-dev-server@0.362.0

## 0.361.0

### Patch Changes

- Updated dependencies [33db7c0]
- Updated dependencies [a63365a]
- Updated dependencies [4bf01ba]
- Updated dependencies [a3a51aa]
- Updated dependencies [a3a51aa]
- Updated dependencies [a3a51aa]
- Updated dependencies [a3a51aa]
- Updated dependencies [a3a51aa]
- Updated dependencies [99d1037]
- Updated dependencies [a3a51aa]
- Updated dependencies [4bf01ba]
- Updated dependencies [7f32198]
- Updated dependencies [a3a51aa]
- Updated dependencies [a3a51aa]
- Updated dependencies [91fc70e]
- Updated dependencies [99d1037]
- Updated dependencies [99d1037]
- Updated dependencies [f2346e5]
  - @cosmicdrift/kumiko-bundled-features@0.361.0
  - @cosmicdrift/kumiko-dev-server@0.361.0
  - @cosmicdrift/kumiko-types@0.361.0
  - @cosmicdrift/kumiko-framework@0.361.0

## 0.360.0

### Minor Changes

- cc46b78: Session cookies written Secure and without a Domain attribute now use the `__Host-` prefix: `__Host-kumiko_auth`, `__Host-kumiko_csrf` and `__Host-kumiko_tenant`. A browser only accepts such a cookie when it is Secure, Path=/ and host-only, so a sibling subdomain can no longer set or shadow it. With `auth.cookieDomain` or without Secure the plain names stay. The new auth option `secureCookies` forces the Secure flag (default: `NODE_ENV === "production"`); buildServer resolves it once.

  The base names and the naming rule live in `@cosmicdrift/kumiko-types/session-cookies` (`AUTH_COOKIE_BASE`, `CSRF_COOKIE_BASE`, `TENANT_COOKIE_BASE`, `sessionCookieName`, `resolveSessionCookieNames`). `readCsrfToken()` reads the prefixed csrf cookie first and falls back to the plain one.

  A request that carries the auth or the csrf cookie name twice is treated as having no session cookie (anonymous with `anonymousAccess`, otherwise 401) and the response expires every cookie variant, so a shadowed or stale duplicate can no longer pin a browser to the wrong session.

  The Origin guard now also runs without `allowedOrigins` when the app's public origin is known: the new auth option `publicOrigin`, which runProdApp fills from `auth.mail.baseUrl` and then from the `APP_BASE_URL` env. It admits that origin plus the request's own host. Without such a URL runProdApp warns at boot in production and keeps running.

  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Secure host-only session cookies use the __Host- prefix
  detail: Auth, csrf and tenant cookies are named __Host-kumiko_auth, __Host-kumiko_csrf and __Host-kumiko_tenant when they are written Secure and without a Domain (the tenant cookie is always host-only). With auth.cookieDomain or without Secure the auth and csrf names stay kumiko_auth and kumiko_csrf. New auth option secureCookies forces Secure (default NODE_ENV === "production"). Login deletes the legacy unprefixed host-only cookies, logout and deleteTenantCookie delete the prefixed and the legacy names. The server reads only the resolved names, so a request that carries only the legacy kumiko_auth is anonymous. AUTH_COOKIE_NAME, CSRF_COOKIE_NAME and TENANT_COOKIE_NAME are removed from the framework and dispatcher-live; the base names and sessionCookieName() are exported from @cosmicdrift/kumiko-types/session-cookies and @cosmicdrift/kumiko-framework/api, getSessionCookies(c) returns the resolved names of a request. The testing package's CSRF_COOKIE_NAME stays and resolves to the unprefixed name (e2e servers run without Secure).
  migration: Every user logs in once after the deploy, because the old kumiko_auth cookie is no longer read. Custom clients, proxies or scripts that read or forward the cookies by literal name break: read the names through sessionCookieName() / resolveSessionCookieNames() (types package) or getSessionCookies(c) on the server, and handle both the prefixed and the plain name in browser code (readCsrfToken() already does). Replace imports of AUTH_COOKIE_NAME, CSRF_COOKIE_NAME and TENANT_COOKIE_NAME with AUTH_COOKIE_BASE, CSRF_COOKIE_BASE and TENANT_COOKIE_BASE plus sessionCookieName(); e2e helpers that imported CSRF_COOKIE_NAME from @cosmicdrift/kumiko-dispatcher-live import it from @cosmicdrift/kumiko-testing/e2e instead (known: solon e2e/_helpers/api.ts and e2e/session-ended.spec.ts, kumiko-enterprise ai-agent-live-transcription.integration.test.ts uses AUTH_COOKIE_NAME). A reverse proxy that strips or rewrites cookie names must pass the __Host- names unchanged. Staging or preview deployments over plain http need no change (Secure is off there); set auth.secureCookies (also accepted by runProdApp) explicitly when TLS terminates before the app and NODE_ENV is not "production". A standalone createAuthRoutes mount outside buildServer must also mount sessionCookiesMiddleware with the same resolved names, otherwise the readers fall back to the domain-less default.
  -->

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Duplicate session cookie names end the cookie session
  detail: When the Cookie header carries the resolved auth or csrf cookie name more than once, authMiddleware ignores the cookie transport and expires every variant (prefixed host-only, legacy host-only, the cookieDomain variant and retired domains). With anonymousAccess the request continues as anonymous, otherwise it gets 401 missing_token; a Bearer token on the same request still authenticates. A prefixed and a legacy name side by side are not a duplicate. The cookie clearing moved from the auth routes into clearSessionCookies in session-cookies.ts; ResolvedSessionCookies carries domain and retiredDomains.
  -->

  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Origin guard defaults on when the public app URL is known
  detail: New auth option publicOrigin. Without allowedOrigins, cookieDomain and unsafeSkipOriginCheck, buildServer mounts the Origin guard for cookie-authenticated state-changing /api requests and admits publicOrigin plus the request's own host (Host header). runProdApp sets publicOrigin from auth.publicOrigin, then auth.mail.baseUrl, then the APP_BASE_URL env (origin only, path dropped); with none of them in production it logs a warning that the Origin guard is off and boots anyway. allowedOrigins keeps its strict meaning, and the WebSocket check and the anonymous downgrade still use only allowedOrigins.
  migration: Cookie-authenticated POST, PUT, PATCH or DELETE requests from a page on another origin than the public app URL and than the API host itself now get 403 origin_not_allowed in runProdApp deployments that set auth.mail.baseUrl or APP_BASE_URL. A web client served from a different host than the API (for example a sibling subdomain) must list its origin in auth.allowedOrigins. Same-host setups, custom domains served by the same server and Bearer clients need no change.
  -->

### Patch Changes

- Updated dependencies [cc46b78]
- Updated dependencies [e71b639]
- Updated dependencies [b0e8bd3]
- Updated dependencies [16fe359]
  - @cosmicdrift/kumiko-framework@0.360.0
  - @cosmicdrift/kumiko-types@0.360.0
  - @cosmicdrift/kumiko-bundled-features@0.360.0
  - @cosmicdrift/kumiko-dev-server@0.360.0

## 0.359.0

### Patch Changes

- Updated dependencies [dacda2f]
  - @cosmicdrift/kumiko-framework@0.359.0
  - @cosmicdrift/kumiko-bundled-features@0.359.0
  - @cosmicdrift/kumiko-dev-server@0.359.0

## 0.358.0

### Patch Changes

- Updated dependencies [bea04fb]
- Updated dependencies [5037fe8]
- Updated dependencies [b182c6c]
- Updated dependencies [0f10302]
- Updated dependencies [067bc4c]
- Updated dependencies [eec3b6b]
- Updated dependencies [e028f23]
  - @cosmicdrift/kumiko-bundled-features@0.358.0
  - @cosmicdrift/kumiko-framework@0.358.0
  - @cosmicdrift/kumiko-dev-server@0.358.0

## 0.357.0

### Minor Changes

- 71b4f59: defineAppE2eConfig accepts permissions, launchOptions, a custom server command and Bun preloads

  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: defineAppE2eConfig accepts permissions, launchOptions, a custom server command and Bun preloads
  detail: |
    Apps that need browser permissions (camera, microphone), Chromium launch flags such as fake media devices, or a preloaded module for the e2e server no longer have to hand-roll their Playwright config. permissions and launchOptions land in the shared use block. preload (one path or a list) is prefixed to serverEntry as bun run --preload flags; serverCommand replaces the whole server start command and cannot be combined with serverEntry or preload.
  -->

### Patch Changes

- Updated dependencies [03b6438]
- Updated dependencies [774c60c]
- Updated dependencies [1ed997b]
- Updated dependencies [06e8ad8]
- Updated dependencies [d7872bd]
- Updated dependencies [eb71a72]
- Updated dependencies [91501d3]
  - @cosmicdrift/kumiko-bundled-features@0.357.0
  - @cosmicdrift/kumiko-framework@0.357.0
  - @cosmicdrift/kumiko-dev-server@0.357.0

## 0.356.0

### Patch Changes

- Updated dependencies [4e110c4]
- Updated dependencies [4c06248]
- Updated dependencies [77c6851]
  - @cosmicdrift/kumiko-framework@0.356.0
  - @cosmicdrift/kumiko-bundled-features@0.356.0
  - @cosmicdrift/kumiko-dev-server@0.356.0

## 0.355.0

### Patch Changes

- Updated dependencies [17496fd]
- Updated dependencies [326bfb5]
- Updated dependencies [c40ac62]
- Updated dependencies [32d725c]
- Updated dependencies [44650be]
  - @cosmicdrift/kumiko-framework@0.355.0
  - @cosmicdrift/kumiko-bundled-features@0.355.0
  - @cosmicdrift/kumiko-dev-server@0.355.0

## 0.354.1

### Patch Changes

- Updated dependencies [a5f13a7]
- Updated dependencies [a7b381b]
  - @cosmicdrift/kumiko-framework@0.354.1
  - @cosmicdrift/kumiko-bundled-features@0.354.1
  - @cosmicdrift/kumiko-dev-server@0.354.1

## 0.354.0

### Minor Changes

- 4d058fb: Review batch H1: framework parts of consumer-app findings.

  - `auth-email-password` exports `issueSignupActivation` (invalidate, mint, store and mail an activation link; the signup-request handler now runs on it), `SIGNUP_ACTIVATION_NOTIFICATION_TYPE`, `storeSignupToken`, `invalidateExistingSignupToken`, `normalizeEmail` and `SIGNUP_TOKEN_KEY_PREFIXES`.
  - `auth-mfa` declares the master-key env slots (`KUMIKO_SECRETS_MASTER_KEY_V1`, `_CURRENT_VERSION`, the `_CIPHERTEXT` twin) as a shared fragment with `secrets`, so a rotated `V<n>` slot is unpacked even without `secrets` mounted.
  - `user-data-rights` exports `TENANT_MODEL_CONFIG_KEY`; `createTemplateResolverApi` takes a `DbRunner`.
  - The user menu's logout item carries `data-testid="user-menu-logout"`.
  - renderer-web: a `Field` description is linked to its text input via `aria-describedby`; the facet filter dropdown is capped to the available viewport height and scrolls; `createBrowserLocaleResolver` takes `normalizeLocale` and the default storage key is exported as `BROWSER_LOCALE_STORAGE_KEY`.
  - testing: `loginViaApi(request, credentials, { bucketKey })`, `CLIENT_IP_HEADER` from `@cosmicdrift/kumiko-testing/e2e`, and a Playwright-free `@cosmicdrift/kumiko-testing/e2e/constants` subpath (`KUMIKO_SECRETS_MASTER_KEY_V1`).

  <!-- kumiko-changes
  feature: auth-mfa
  type: breaking
  title: auth-mfa declares the master-key env slots, so composeEnvSchema requires KUMIKO_SECRETS_MASTER_KEY_V1 when auth-mfa is mounted
  migration: Apps that bring their own masterKey provider instead of the env KEK add "auth-mfa" to composeEnvSchema's optionalFeatures, like they already do for "secrets". Required wins as soon as auth-mfa is not in optionalFeatures, even when `secrets` is listed there.
  -->

### Patch Changes

- 15e6930: Export trackInFlightRequests(page) so captureScreenshot counts requests from the initial load; the first untracked call waits for network idle, and a pushState during a delayed navigation no longer drops in-flight requests

  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: trackInFlightRequests(page) export for captureScreenshot
  -->

- Updated dependencies [8f1ab07]
- Updated dependencies [a734025]
- Updated dependencies [8f1ab07]
- Updated dependencies [36a08aa]
- Updated dependencies [81153cb]
- Updated dependencies [fde53b0]
- Updated dependencies [03c000a]
- Updated dependencies [03c000a]
- Updated dependencies [03c000a]
- Updated dependencies [03c000a]
- Updated dependencies [03c000a]
- Updated dependencies [a734025]
- Updated dependencies [94eb2fc]
- Updated dependencies [f060e44]
- Updated dependencies [fde53b0]
- Updated dependencies [8307320]
- Updated dependencies [03c000a]
- Updated dependencies [03c000a]
- Updated dependencies [f060e44]
- Updated dependencies [f1a576b]
- Updated dependencies [a2bafb2]
- Updated dependencies [6265371]
- Updated dependencies [c10805f]
- Updated dependencies [fc80bb4]
- Updated dependencies [fde53b0]
- Updated dependencies [edcb2d0]
- Updated dependencies [2873c76]
- Updated dependencies [357f33d]
- Updated dependencies [8307320]
- Updated dependencies [a62e62c]
- Updated dependencies [4d058fb]
- Updated dependencies [beab610]
- Updated dependencies [6bd7df1]
- Updated dependencies [a6d5c20]
- Updated dependencies [b15e90d]
- Updated dependencies [67d8d41]
- Updated dependencies [cc7e2ce]
- Updated dependencies [8d5fa1a]
- Updated dependencies [4803d4c]
- Updated dependencies [a62e62c]
- Updated dependencies [2b0566a]
- Updated dependencies [fde53b0]
- Updated dependencies [fde53b0]
- Updated dependencies [f1a576b]
- Updated dependencies [13f6b6f]
  - @cosmicdrift/kumiko-bundled-features@0.354.0
  - @cosmicdrift/kumiko-framework@0.354.0
  - @cosmicdrift/kumiko-dev-server@0.354.0

## 0.353.0

### Patch Changes

- 1d1ff03: E2E webServer infra defaults no longer override keys defined in the app's `.env`; precedence is shell environment, then `.env`, then the template default

  <!-- kumiko-changes
  feature: testing
  type: fix
  title: E2E webServer infra defaults no longer override keys defined in the app's .env
  -->

- d32c9b3: Stricter boot checks and role projection for screens and handlers

  Inline handler registration without `options.access` now throws immediately, a section with `fields: []` and `groups: []` fails boot, and unknown tones in `header.statusTones` or select `optionTones` fail boot instead of dropping the badge colour. The renderer falls back to the value heuristic for an unknown tone, and `statusToneForOptionTone` now returns `undefined` for it. `secretMint` confirm-step actions are stripped for roles that cannot see the target screen.

  Entity convention `create` handlers keep tenant-filtered lookups even when the handler declares `escapeHatch`/`crossTenant`. Duplicate `waitForEvent` steps on the same `awaits` event are rejected when the workflow pipeline is built. An empty `PROMETHEUS_METRICS_TOKEN` counts as unset instead of failing boot.

  `GET /api/sse` now closes itself when the JWT it was opened with expires. File uploads must attach to a registered file field (a non-file field answers 400 `unresolvable_field`), and a `.docx` upload must be a ZIP containing `word/` entries. Signature extra routes outside `/api` get the request-body cap (`maxRequestBytes`) before their body is read. `EXT_USER_DATA` registrations with neither an export nor a delete hook fail boot. The dashboard updated-at stamp follows live refetches and retries.

  Text fields accept `minLength` (enforced by the generated write schema), `enumOption` renders array values per entry, list columns can opt out of sorting with `sortable: false`, and `BUILT_IN_MEMBERSHIP_ROLES` exposes the ranked membership roles. The PAT list translates its scopes column, MFA code fields enforce their minimum length, plan checkout no longer repeats the billing-enabled and active-subscription gates.

  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Unknown status tones fail boot and secretMint confirm actions respect role gating
  -->

  `jobs:query:list` (job-runs screen) now pages with a `cursor` and returns `nextCursor` while older runs exist. Ledger `create-transaction` requires `subjectType` and `subjectId` together and rejects empty strings (also on schedule fields). The form-draft sweep re-check is tenant-scoped. A workflow run resumed without a stored definition fingerprint logs a warning.

  `EventDef.piiFields` is now required in the type, screen definitions accept only `agent: { expose }` (`AgentScreenHints`), and `FormController.validate(scope)` rejects field names that the form values do not have. The dedupe doc and the security-baseline recipe note that late-bound state (sessions auto-revoke) binds on the kept instance.

  A text or longText field with `multiline.rows` that is not a positive integer now fails the app-schema build with the entity or screen and field name instead of silently rendering four rows. List columns of type multiSelect render one pill per value like select columns. `config:query:values` accepts an optional `keys` list, and the tenant-currency lookup of money fields asks for its one key only.

  `createKumikoApp` accepts `schemaUrl` for the schema fetch when the API lives on another origin than the SPA (a cross-origin URL is fetched with `credentials: "include"`). List select cells and a danger `Dialog` now follow the registered primitives: select pills use the registered `StatusBadge`, and a danger dialog focuses Cancel by default. Form drafts no longer store fields marked `sensitive: true`.

  German and Spanish translations for `jobs.errors.invalidCursor` were missing.

  The release workflow waits for npm `latest` only on the packages the changesets run actually published and skips packages published under another dist-tag. `check:dist` compiles the installed `styles.css` and fails when classes from renderer-web or the renderer's compiled dist are missing.

- Updated dependencies [4d6ce00]
- Updated dependencies [e1862ae]
- Updated dependencies [e1862ae]
- Updated dependencies [3932e47]
- Updated dependencies [f05c4e7]
- Updated dependencies [8310091]
- Updated dependencies [4ec1c59]
- Updated dependencies [4ec1c59]
- Updated dependencies [0609d09]
- Updated dependencies [649b512]
- Updated dependencies [d32c9b3]
- Updated dependencies [a9ab2be]
- Updated dependencies [b5466a7]
  - @cosmicdrift/kumiko-bundled-features@0.353.0
  - @cosmicdrift/kumiko-framework@0.353.0
  - @cosmicdrift/kumiko-dev-server@0.353.0

## 0.352.0

### Patch Changes

- Updated dependencies [9fb0657]
- Updated dependencies [c0be608]
- Updated dependencies [9fb0657]
- Updated dependencies [b905d4b]
- Updated dependencies [9fb0657]
- Updated dependencies [fd0a878]
- Updated dependencies [9fb0657]
- Updated dependencies [9fb0657]
- Updated dependencies [9fb0657]
- Updated dependencies [9fb0657]
  - @cosmicdrift/kumiko-framework@0.352.0
  - @cosmicdrift/kumiko-bundled-features@0.352.0
  - @cosmicdrift/kumiko-dev-server@0.352.0

## 0.351.0

### Minor Changes

- 44be746: The e2e seed route returns the plain-text part of captured mails

  `CapturedMail` in the seed contract has an optional `text`, filled from the mail's text part, so e2e flows can assert on it.

  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: CapturedMail.text in the e2e seed route carries the mail's plain-text part
  -->

### Patch Changes

- 44be746: `--help` prints usage on every bin

  `kumiko-init-deploy --help` used to write the deploy files, and `kumiko-testing integration --help` crashed while parsing its arguments. Both now print their usage and exit 0, as do `kumiko-build`, `kumiko-dev`, `kumiko-schema-check` and `create-kumiko-app`.

  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: --help prints usage instead of running the command (init-deploy, build, dev, schema-check, kumiko-testing integration)
  -->

- Updated dependencies [44be746]
- Updated dependencies [44be746]
- Updated dependencies [44be746]
- Updated dependencies [44be746]
  - @cosmicdrift/kumiko-dev-server@0.351.0
  - @cosmicdrift/kumiko-framework@0.351.0
  - @cosmicdrift/kumiko-bundled-features@0.351.0

## 0.350.0

### Patch Changes

- Updated dependencies [80ca7d3]
  - @cosmicdrift/kumiko-bundled-features@0.350.0
  - @cosmicdrift/kumiko-dev-server@0.350.0
  - @cosmicdrift/kumiko-framework@0.350.0

## 0.349.0

### Patch Changes

- Updated dependencies [6e850b8]
- Updated dependencies [6e850b8]
- Updated dependencies [6e850b8]
- Updated dependencies [6e850b8]
  - @cosmicdrift/kumiko-framework@0.349.0
  - @cosmicdrift/kumiko-dev-server@0.349.0
  - @cosmicdrift/kumiko-bundled-features@0.349.0

## 0.348.1

### Patch Changes

- Updated dependencies [f047a97]
  - @cosmicdrift/kumiko-bundled-features@0.348.1
  - @cosmicdrift/kumiko-dev-server@0.348.1
  - @cosmicdrift/kumiko-framework@0.348.1

## 0.348.0

### Minor Changes

- d7fd7e0: runSeedWritesAt: regular writes with a caller-set event time for E2E and demo seeds

  `runSeedWritesAt(createdAt, fn)` from `@cosmicdrift/kumiko-framework/event-store` runs `fn` so that every event appended inside it is stored with `createdAt` instead of the database `now()`. The writes still go through the normal path (handler, validation, event append, projections), so projections that read the event time, such as entity `insertedAt`/`modifiedAt`, see the back-dated value. The helper only works with `KUMIKO_TEST_SEED=1` and `NODE_ENV` other than `production`; otherwise it throws `SeedModeDisabledError` before `fn` runs. `buildServer` now refuses to boot when `KUMIKO_TEST_SEED=1` is set together with `NODE_ENV=production`. Nothing from a request (payload, headers, seed-route body) can set the time; call the helper from an in-process seeder such as an `extraSeeders` entry or a `runDevApp` seed function. Events keep their global id order, so back-dated events are still delivered to consumers; only `created_at` order differs. A seed write dated before its stream predecessor is rejected, because `loadAggregateAsOf` and projection rebuilds order by `created_at`. Events written by async consumers or jobs in reaction to a seeded event are not back-dated; the seeder has to write those itself inside the scope. Await everything inside `fn`.

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: runSeedWritesAt runs regular writes with a caller-set event time, only in seed mode
  migration: |
    Seeders that need history (for example 90 days of status changes) wrap their dispatcher or ctx.write calls in `runSeedWritesAt(createdAt, async () => { ... })` instead of writing events or projection rows directly. Boot the server with `KUMIKO_TEST_SEED=1` and a non-production `NODE_ENV`; a boot with both the flag and `NODE_ENV=production` now fails. Within one aggregate stream, write the events in ascending time.
  -->

### Patch Changes

- Updated dependencies [400490e]
- Updated dependencies [400490e]
- Updated dependencies [d7fd7e0]
  - @cosmicdrift/kumiko-bundled-features@0.348.0
  - @cosmicdrift/kumiko-framework@0.348.0
  - @cosmicdrift/kumiko-dev-server@0.348.0

## 0.347.0

### Patch Changes

- Updated dependencies [a35ad24]
- Updated dependencies [69c182c]
- Updated dependencies [a35ad24]
- Updated dependencies [a35ad24]
- Updated dependencies [a35ad24]
- Updated dependencies [a35ad24]
- Updated dependencies [a35ad24]
- Updated dependencies [69c182c]
- Updated dependencies [69c182c]
  - @cosmicdrift/kumiko-bundled-features@0.347.0
  - @cosmicdrift/kumiko-dev-server@0.347.0
  - @cosmicdrift/kumiko-framework@0.347.0

## 0.346.0

### Patch Changes

- Updated dependencies [7bade44]
- Updated dependencies [c4a4bba]
- Updated dependencies [d83aa55]
- Updated dependencies [695d47c]
- Updated dependencies [0207a6e]
- Updated dependencies [6b8dde4]
  - @cosmicdrift/kumiko-bundled-features@0.346.0
  - @cosmicdrift/kumiko-framework@0.346.0
  - @cosmicdrift/kumiko-dev-server@0.346.0

## 0.345.0

### Minor Changes

- 07495cf: The e2e kit now works against apps that enforce MFA. `seedTenant({ mfa: "totp" })` enrolls the seeded admin with a confirmed TOTP factor through the real auth-mfa endpoints and returns the base32 secret as `admin.mfaTotpSecret`. `loginViaApi` and `loginViaUi` answer the MFA challenge with that secret when the credentials carry `mfaTotpSecret`; without it they behave as before for accounts that need no MFA. `seedTenant()` also enrolls the admin when the app policy demands MFA (the login answers with a required setup), without the option; the option forces enrollment when no policy does. `enrollTotpViaApi(request, credentials)` is exported for enrolling other users, and `addUser(roles, { mfa: "totp" })` enrolls a seeded user (returned as `mfaTotpSecret`) on a separate request context, so the admin session stays logged in. `loginViaApi` now throws when the account answers with an MFA challenge or a required MFA setup but the credentials carry no `mfaTotpSecret`, instead of returning without a session. It also throws when the credentials carry a secret but the server answers with a required MFA setup, since the account then has no enrolled factor. Repeated logins in one 30 s window use the next valid TOTP step, because the server burns an accepted code.

  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: e2e kit seeds an MFA factor and answers the MFA challenge on login
  -->

### Patch Changes

- Updated dependencies [cef5fa0]
- Updated dependencies [c325eb2]
- Updated dependencies [07495cf]
- Updated dependencies [c325eb2]
- Updated dependencies [07495cf]
- Updated dependencies [07495cf]
- Updated dependencies [07495cf]
- Updated dependencies [c325eb2]
- Updated dependencies [c325eb2]
- Updated dependencies [db68d67]
  - @cosmicdrift/kumiko-framework@0.345.0
  - @cosmicdrift/kumiko-bundled-features@0.345.0
  - @cosmicdrift/kumiko-dev-server@0.345.0

## 0.344.0

### Patch Changes

- Updated dependencies [2a07102]
- Updated dependencies [2a07102]
- Updated dependencies [2a07102]
  - @cosmicdrift/kumiko-bundled-features@0.344.0
  - @cosmicdrift/kumiko-dev-server@0.344.0
  - @cosmicdrift/kumiko-framework@0.344.0

## 0.343.0

### Patch Changes

- Updated dependencies [23b0bec]
- Updated dependencies [446b714]
- Updated dependencies [446b714]
- Updated dependencies [75cb7c0]
- Updated dependencies [cf6d31b]
- Updated dependencies [cf6d31b]
- Updated dependencies [75cb7c0]
- Updated dependencies [cf6d31b]
- Updated dependencies [446b714]
- Updated dependencies [446b714]
- Updated dependencies [446b714]
- Updated dependencies [446b714]
- Updated dependencies [d32e123]
- Updated dependencies [6adca33]
- Updated dependencies [cf6d31b]
- Updated dependencies [cf6d31b]
- Updated dependencies [446b714]
  - @cosmicdrift/kumiko-framework@0.343.0
  - @cosmicdrift/kumiko-bundled-features@0.343.0
  - @cosmicdrift/kumiko-dev-server@0.343.0

## 0.342.0

### Minor Changes

- e7f2d36: channel-email: fromName sets the display name of the From header

  `EmailMessage` gets an optional `fromName`, and the email channel passes `data.fromName` through like `replyTo`. The SMTP transport combines it with the address of `message.from` or the transport default, so `from: "App <noreply@x>"` plus `fromName: "Tenant via veridom"` sends from `noreply@x` under the new name. Control characters in the name are replaced by spaces before sending, and an empty name behaves like no name. The PII ciphertext guard refuses a ciphertext `fromName`.

  <!-- kumiko-changes
  feature: channel-email
  type: improvement
  title: EmailMessage.fromName sets the From display name
  -->

### Patch Changes

- Updated dependencies [e7f2d36]
- Updated dependencies [5733150]
- Updated dependencies [e7f2d36]
- Updated dependencies [e7f2d36]
- Updated dependencies [0978e85]
- Updated dependencies [e7f2d36]
- Updated dependencies [0978e85]
- Updated dependencies [0978e85]
- Updated dependencies [bb89ab6]
  - @cosmicdrift/kumiko-bundled-features@0.342.0
  - @cosmicdrift/kumiko-dev-server@0.342.0
  - @cosmicdrift/kumiko-framework@0.342.0

## 0.341.0

### Patch Changes

- Updated dependencies [9bc1069]
- Updated dependencies [e7dbdb6]
- Updated dependencies [37c0974]
- Updated dependencies [e7dbdb6]
- Updated dependencies [610201f]
- Updated dependencies [c5a7dc2]
- Updated dependencies [82309a5]
- Updated dependencies [9bc1069]
- Updated dependencies [465e14c]
- Updated dependencies [1feae69]
- Updated dependencies [c2c7862]
- Updated dependencies [1feae69]
- Updated dependencies [1feae69]
- Updated dependencies [610201f]
- Updated dependencies [37c0974]
- Updated dependencies [e7dbdb6]
- Updated dependencies [1feae69]
- Updated dependencies [dba5100]
- Updated dependencies [c5e6814]
- Updated dependencies [8443f22]
- Updated dependencies [1f0a63b]
- Updated dependencies [0600763]
- Updated dependencies [e0c2320]
- Updated dependencies [4b01c83]
- Updated dependencies [37c0974]
  - @cosmicdrift/kumiko-bundled-features@0.341.0
  - @cosmicdrift/kumiko-framework@0.341.0
  - @cosmicdrift/kumiko-dev-server@0.341.0

## 0.340.0

### Patch Changes

- Updated dependencies [483bb16]
- Updated dependencies [483bb16]
- Updated dependencies [b71234a]
  - @cosmicdrift/kumiko-framework@0.340.0
  - @cosmicdrift/kumiko-bundled-features@0.340.0
  - @cosmicdrift/kumiko-dev-server@0.340.0

## 0.339.0

### Patch Changes

- dc3a61e: The generated `bunfig.integration.toml` now ignores `**/*.test.tsx`. Calling `bun test --config=bunfig.integration.toml <dir>` directly no longer picks up DOM tests, which failed there without the DOM preload. The runner and `test:dom` collect the same tests as before.

  <!-- kumiko-changes
  feature: testing
  type: fix
  title: Generated integration bunfig ignores *.test.tsx
  migration: |
    Regenerate with `kumiko-testing bunfig` after the bump to pick up the new ignore pattern.
  -->

- Updated dependencies [8b3228a]
- Updated dependencies [d4872a8]
- Updated dependencies [0e065d2]
- Updated dependencies [80ecf93]
- Updated dependencies [5b6e5f7]
- Updated dependencies [4495f98]
- Updated dependencies [c1e6186]
- Updated dependencies [58dd1cb]
- Updated dependencies [fcbf184]
- Updated dependencies [e3adda3]
- Updated dependencies [1954386]
- Updated dependencies [b040ca7]
- Updated dependencies [252f749]
  - @cosmicdrift/kumiko-bundled-features@0.339.0
  - @cosmicdrift/kumiko-framework@0.339.0
  - @cosmicdrift/kumiko-dev-server@0.339.0

## 0.338.0

### Patch Changes

- Updated dependencies [e5c62d2]
- Updated dependencies [e5c62d2]
- Updated dependencies [e234ce6]
- Updated dependencies [9fa543d]
- Updated dependencies [6016fa6]
- Updated dependencies [fcaebd3]
- Updated dependencies [81bafe8]
- Updated dependencies [39b8cd4]
- Updated dependencies [6c1c880]
- Updated dependencies [6c1c880]
- Updated dependencies [421334d]
- Updated dependencies [c710f1e]
- Updated dependencies [1522b9e]
- Updated dependencies [3613e5a]
- Updated dependencies [ca99e95]
- Updated dependencies [916c6c0]
- Updated dependencies [c8ca453]
- Updated dependencies [3451156]
- Updated dependencies [4a13a0e]
- Updated dependencies [7042edb]
- Updated dependencies [57467b5]
- Updated dependencies [a71189f]
- Updated dependencies [43dfcf4]
- Updated dependencies [e8e5e2f]
- Updated dependencies [bac056f]
- Updated dependencies [f4f3d4a]
- Updated dependencies [b036209]
- Updated dependencies [87938e0]
- Updated dependencies [51b4867]
- Updated dependencies [4c168d6]
- Updated dependencies [d1bba78]
  - @cosmicdrift/kumiko-bundled-features@0.338.0
  - @cosmicdrift/kumiko-framework@0.338.0
  - @cosmicdrift/kumiko-dev-server@0.338.0

## 0.337.1

### Patch Changes

- Updated dependencies [b1b01b8]
- Updated dependencies [9074b71]
- Updated dependencies [6c1c1d4]
  - @cosmicdrift/kumiko-framework@0.337.1
  - @cosmicdrift/kumiko-dev-server@0.337.1
  - @cosmicdrift/kumiko-bundled-features@0.337.1

## 0.337.0

### Patch Changes

- 7bd2624: `kumiko-testing bunfig` now reports dotted and quoted keys as unknown and keeps `[[array-of-tables]]` blocks instead of folding them into `[test]`, and drops the superseded `./test-setup/dom.preload.ts` only when the DOM preload is generated. The schema-env-defaults preload treats empty values like unset ones for every key. `kumiko-testing integration <dir>` skips `node_modules`, `dist` and `e2e` while expanding a directory. `seedTenant` returns `unsubscribeSse` to detach the tenant's SSE client from `events.sse`. A real-provider scenario `waitFor` now times out after `E2E_TIMEOUT_MS.realWait` (180 s), before the 240 s test timeout.

  <!-- kumiko-changes
  feature: testing
  type: fix
  title: bunfig merge reports dotted/quoted keys and keeps array tables, empty schema env defaults are replaced, integration dir expansion prunes node_modules, seedTenant gains unsubscribeSse
  -->

- Updated dependencies [c68ebb6]
- Updated dependencies [3ad5398]
- Updated dependencies [3ad5398]
- Updated dependencies [3ad5398]
- Updated dependencies [3ad5398]
- Updated dependencies [a7fcca9]
- Updated dependencies [469df86]
- Updated dependencies [8b6daed]
- Updated dependencies [c2da99c]
- Updated dependencies [7949847]
- Updated dependencies [a5023de]
- Updated dependencies [edc2b80]
- Updated dependencies [b402850]
- Updated dependencies [7735806]
- Updated dependencies [615109d]
- Updated dependencies [8a4feff]
- Updated dependencies [d25d363]
- Updated dependencies [acde687]
- Updated dependencies [e889f3f]
  - @cosmicdrift/kumiko-framework@0.337.0
  - @cosmicdrift/kumiko-bundled-features@0.337.0
  - @cosmicdrift/kumiko-dev-server@0.337.0

## 0.336.1

### Patch Changes

- c4a1155: The DOM preload's bounded print of nodes now covers SVG elements too. Before, printing an `<svg>` in a failed assertion dumped the whole happy-dom object graph (about 10 MB).

  <!-- kumiko-changes
  feature: testing
  type: fix
  title: DOM preload bounds the printed output of SVG elements as well
  -->

- c4a1155: The scaffolded `test:real` script now filters on `.real.test.ts` instead of `real.test.ts`, so files such as `unreal.test.ts` no longer run under the real-provider environment.

  <!-- kumiko-changes
  feature: testing
  type: fix
  title: Scaffolded test:real only matches *.real.test.ts files
  -->

- Updated dependencies [ad3999e]
- Updated dependencies [0dd3b1e]
- Updated dependencies [4554270]
  - @cosmicdrift/kumiko-framework@0.336.1
  - @cosmicdrift/kumiko-bundled-features@0.336.1
  - @cosmicdrift/kumiko-dev-server@0.336.1

## 0.336.0

### Patch Changes

- Updated dependencies [e91de78]
- Updated dependencies [e19453a]
- Updated dependencies [d850929]
- Updated dependencies [c2e04a4]
- Updated dependencies [63f7b52]
- Updated dependencies [83378b1]
- Updated dependencies [c95f017]
- Updated dependencies [58154f0]
- Updated dependencies [b83c348]
- Updated dependencies [4618e1d]
  - @cosmicdrift/kumiko-framework@0.336.0
  - @cosmicdrift/kumiko-bundled-features@0.336.0
  - @cosmicdrift/kumiko-dev-server@0.336.0

## 0.335.0

### Patch Changes

- 173a581: Screenshot runner fixes: a desktop project whose viewports are all covered by device projects is now skipped with a reason instead of running empty. Locales that already carry a region (`pt-BR`, `en-GB`) keep their tag instead of becoming `pt-BR-BR`. `captureScreenshot` with `presentIdentities` restores the original DOM text and field values after the capture, so later assertions and form submits in the same spec see real data.

  <!-- kumiko-changes
  feature: testing
  type: fix
  title: Screenshot runner skips empty desktop passes, keeps regional locale tags and restores presented identities
  -->

- 1e25ae5: `kumiko-testing bunfig` drops ignore patterns the template owns but omits for the variant (such as `**/*.test.tsx` in a DOM bunfig) instead of keeping them as app extras, which silently skipped the whole suite. `@testing-library/dom` is declared as an optional peer dependency, since `@testing-library/react` needs it for `preload/dom`; apps using `--dom` install it alongside `@testing-library/react`.

  <!-- kumiko-changes
  feature: testing
  type: fix
  title: bunfig merge drops stale template-owned ignore patterns; @testing-library/dom declared as optional peer
  -->

- a8c0abd: `captureScreenshot(..., { fit: "content" })` ignores scroll containers whose overflow does not shrink when the viewport grows (textareas, fixed-height panes) instead of failing to converge. `kumiko-testing integration` no longer walks `node_modules` while discovering test files, and the seeded-tenant `apiAs` retries a failed login on the next call instead of replaying the cached error. The privacy-center and profile `cancel-deletion` actions declare the `x` icon instead of resolving to the destructive trash icon.

  <!-- kumiko-changes
  feature: testing
  type: fix
  title: captureScreenshot fit content ignores non-shrinking scroll containers, integration discovery skips node_modules, apiAs retries a failed login
  -->

  <!-- kumiko-changes
  feature: user-data-rights
  type: fix
  title: cancel-deletion actions declare the x icon instead of resolving to the destructive trash icon
  -->

- Updated dependencies [ff1dea2]
- Updated dependencies [d973444]
- Updated dependencies [a4fa088]
- Updated dependencies [ed072dc]
- Updated dependencies [ddb0101]
- Updated dependencies [eb04da6]
- Updated dependencies [44c5898]
- Updated dependencies [07ddc7e]
- Updated dependencies [2477f3b]
- Updated dependencies [c97a39a]
- Updated dependencies [bf12ac5]
- Updated dependencies [6d4068f]
- Updated dependencies [736dade]
- Updated dependencies [561cec5]
- Updated dependencies [2477f3b]
- Updated dependencies [1e9cc86]
- Updated dependencies [099f406]
- Updated dependencies [0ae79d4]
- Updated dependencies [6fee777]
- Updated dependencies [1da9e2c]
- Updated dependencies [57f0e78]
- Updated dependencies [9061d9e]
- Updated dependencies [f63b179]
- Updated dependencies [57f0e78]
- Updated dependencies [099f406]
- Updated dependencies [a86aa83]
- Updated dependencies [692718f]
- Updated dependencies [f86bcd2]
- Updated dependencies [a8f5305]
- Updated dependencies [0705037]
- Updated dependencies [4805c38]
- Updated dependencies [4f6e8d7]
- Updated dependencies [099f406]
- Updated dependencies [70aa253]
- Updated dependencies [837245e]
- Updated dependencies [5b6f9da]
- Updated dependencies [4805c38]
- Updated dependencies [9222a01]
- Updated dependencies [4805c38]
- Updated dependencies [c791abd]
- Updated dependencies [782fdea]
- Updated dependencies [0191e3e]
- Updated dependencies [b18daf9]
- Updated dependencies [c791abd]
- Updated dependencies [04d0ae3]
- Updated dependencies [4b2c300]
- Updated dependencies [ff29a06]
- Updated dependencies [dae5a21]
- Updated dependencies [67703a0]
- Updated dependencies [e810c7d]
- Updated dependencies [567a4bd]
- Updated dependencies [e0e09b0]
- Updated dependencies [f5ff653]
- Updated dependencies [5bca19c]
- Updated dependencies [85dead2]
- Updated dependencies [9acf185]
- Updated dependencies [d7d5bd7]
- Updated dependencies [6990b9b]
- Updated dependencies [57f0e78]
- Updated dependencies [4b2c300]
- Updated dependencies [5e9cc10]
- Updated dependencies [4b2c300]
- Updated dependencies [a86aa83]
- Updated dependencies [a39d8a6]
- Updated dependencies [9061d9e]
- Updated dependencies [e550021]
- Updated dependencies [6fee777]
- Updated dependencies [a8c0abd]
- Updated dependencies [8a49831]
- Updated dependencies [4e617da]
- Updated dependencies [3d37d50]
- Updated dependencies [f65697d]
- Updated dependencies [7cdc623]
  - @cosmicdrift/kumiko-framework@0.335.0
  - @cosmicdrift/kumiko-bundled-features@0.335.0
  - @cosmicdrift/kumiko-dev-server@0.335.0

## 0.334.0

### Patch Changes

- Updated dependencies [6633f59]
- Updated dependencies [6633f59]
- Updated dependencies [bc0172a]
  - @cosmicdrift/kumiko-framework@0.334.0
  - @cosmicdrift/kumiko-bundled-features@0.334.0
  - @cosmicdrift/kumiko-dev-server@0.334.0

## 0.333.0

### Minor Changes

- 90420cb: Additive screen options for list, drawer, form and wizard screens

  entityList: `facets` (per-field `display: "chips"`, `showCounts`, `hideEmpty`, `extraOptions`, or `false` to hide), `defaultFilters` (initial value only, the URL wins, "no filter" stays chosen) and `rowActionMode`. Row actions get `display: "button" | "link" | "icon"`; with `display` set an action stays inline next to the kebab. Drawer actions get `title` / `subtitle` (i18n keys, `{param}` filled from the row prefill). Edit fields get `submit: false` (kept out of the payload), actionForm gets `footerActions` (patch values, then submit), relatedList gets `groupBy` / `rowTone` / `rowActionMode`. Wizard sections get `subtitle`, `layout.wizard.aside.upNext` adds an "up next" box, entityEdit gets `titleTemplate`. `Button` gets a `pressed` style, the DataTable contract `rowGrouping` / `rowTone`, `StepBar` `subtitles` / `upNext`, `Drawer` `subtitle`.

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: New optional screen options for facet chips, default filters, row action display, drawer titles, footer actions, grouped related lists and wizard side info
  migration: No code change needed.
  -->

  - Screenshot runner: `SCREENSHOT_DESKTOP_WIDTH` overrides the desktop viewport width (default 1920).

### Patch Changes

- Updated dependencies [2d7f76f]
- Updated dependencies [90420cb]
  - @cosmicdrift/kumiko-framework@0.333.0
  - @cosmicdrift/kumiko-bundled-features@0.333.0
  - @cosmicdrift/kumiko-dev-server@0.333.0

## 0.332.0

### Patch Changes

- Updated dependencies [991ed87]
- Updated dependencies [dcf135e]
- Updated dependencies [3917e63]
- Updated dependencies [b81f794]
- Updated dependencies [541d24b]
- Updated dependencies [e82b023]
- Updated dependencies [dcf135e]
- Updated dependencies [dcf135e]
- Updated dependencies [dcf135e]
- Updated dependencies [dcf135e]
- Updated dependencies [dcf135e]
  - @cosmicdrift/kumiko-framework@0.332.0
  - @cosmicdrift/kumiko-bundled-features@0.332.0
  - @cosmicdrift/kumiko-dev-server@0.332.0

## 0.331.0

### Patch Changes

- Updated dependencies [16797a4]
- Updated dependencies [6b95958]
- Updated dependencies [e6b971c]
- Updated dependencies [3ea4ffc]
- Updated dependencies [e4ea9f0]
  - @cosmicdrift/kumiko-framework@0.331.0
  - @cosmicdrift/kumiko-bundled-features@0.331.0
  - @cosmicdrift/kumiko-dev-server@0.331.0

## 0.330.2

### Patch Changes

- Updated dependencies [32a6102]
  - @cosmicdrift/kumiko-framework@0.330.2
  - @cosmicdrift/kumiko-bundled-features@0.330.2
  - @cosmicdrift/kumiko-dev-server@0.330.2

## 0.330.1

### Patch Changes

- Updated dependencies [63a63d6]
- Updated dependencies [39c2fbd]
- Updated dependencies [03ad4bc]
  - @cosmicdrift/kumiko-framework@0.330.1
  - @cosmicdrift/kumiko-bundled-features@0.330.1
  - @cosmicdrift/kumiko-dev-server@0.330.1

## 0.330.0

### Patch Changes

- Updated dependencies [7a886f1]
- Updated dependencies [dc5981b]
- Updated dependencies [89e32ce]
- Updated dependencies [7a886f1]
- Updated dependencies [89e32ce]
- Updated dependencies [89e32ce]
- Updated dependencies [7a886f1]
- Updated dependencies [f19fb5c]
- Updated dependencies [1e18129]
- Updated dependencies [1e18129]
- Updated dependencies [48f36df]
- Updated dependencies [89e32ce]
  - @cosmicdrift/kumiko-bundled-features@0.330.0
  - @cosmicdrift/kumiko-framework@0.330.0
  - @cosmicdrift/kumiko-dev-server@0.330.0

## 0.329.0

### Patch Changes

- 9bbdb64: `kumiko-testing integration <dir>` runs only `*.integration.test.ts` files

  A directory argument used to reach `bun test` as a path filter, which also picked up `*.test.tsx` files. It now expands to the integration test files below it.

  <!-- kumiko-changes
  feature: testing
  type: fix
  title: kumiko-testing integration with a directory runs only *.integration.test.ts files
  -->

- Updated dependencies [80ccc38]
- Updated dependencies [9bbdb64]
  - @cosmicdrift/kumiko-bundled-features@0.329.0
  - @cosmicdrift/kumiko-framework@0.329.0
  - @cosmicdrift/kumiko-dev-server@0.329.0

## 0.328.1

### Patch Changes

- Updated dependencies [863e8e4]
- Updated dependencies [86451dd]
  - @cosmicdrift/kumiko-framework@0.328.1
  - @cosmicdrift/kumiko-bundled-features@0.328.1
  - @cosmicdrift/kumiko-dev-server@0.328.1

## 0.328.0

### Patch Changes

- Updated dependencies [424f49a]
- Updated dependencies [eae8d2b]
- Updated dependencies [9cc1787]
- Updated dependencies [2a4350b]
- Updated dependencies [c3fbe54]
- Updated dependencies [822928f]
  - @cosmicdrift/kumiko-framework@0.328.0
  - @cosmicdrift/kumiko-bundled-features@0.328.0
  - @cosmicdrift/kumiko-dev-server@0.328.0

## 0.327.0

### Patch Changes

- Updated dependencies [7341d07]
- Updated dependencies [268c3bd]
- Updated dependencies [532a197]
- Updated dependencies [eef5a2f]
- Updated dependencies [da6e569]
  - @cosmicdrift/kumiko-framework@0.327.0
  - @cosmicdrift/kumiko-dev-server@0.327.0
  - @cosmicdrift/kumiko-bundled-features@0.327.0

## 0.326.1

### Patch Changes

- Updated dependencies [a5e987e]
  - @cosmicdrift/kumiko-bundled-features@0.326.1
  - @cosmicdrift/kumiko-dev-server@0.326.1
  - @cosmicdrift/kumiko-framework@0.326.1

## 0.326.0

### Patch Changes

- Updated dependencies [6af6be2]
  - @cosmicdrift/kumiko-framework@0.326.0
  - @cosmicdrift/kumiko-bundled-features@0.326.0
  - @cosmicdrift/kumiko-dev-server@0.326.0

## 0.325.2

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.325.2
- @cosmicdrift/kumiko-dev-server@0.325.2
- @cosmicdrift/kumiko-framework@0.325.2

## 0.325.1

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.325.1
- @cosmicdrift/kumiko-dev-server@0.325.1
- @cosmicdrift/kumiko-framework@0.325.1

## 0.325.0

### Patch Changes

- Updated dependencies [100732a]
  - @cosmicdrift/kumiko-framework@0.325.0
  - @cosmicdrift/kumiko-bundled-features@0.325.0
  - @cosmicdrift/kumiko-dev-server@0.325.0

## 0.324.0

### Patch Changes

- Updated dependencies [efa4114]
- Updated dependencies [3c0095d]
  - @cosmicdrift/kumiko-framework@0.324.0
  - @cosmicdrift/kumiko-bundled-features@0.324.0
  - @cosmicdrift/kumiko-dev-server@0.324.0

## 0.323.0

### Patch Changes

- Updated dependencies [d7bba26]
- Updated dependencies [d7bba26]
- Updated dependencies [c01b9be]
- Updated dependencies [5c7e422]
- Updated dependencies [d7bba26]
- Updated dependencies [60e1a1f]
- Updated dependencies [d7bba26]
- Updated dependencies [72727cd]
- Updated dependencies [1343b18]
  - @cosmicdrift/kumiko-bundled-features@0.323.0
  - @cosmicdrift/kumiko-dev-server@0.323.0
  - @cosmicdrift/kumiko-framework@0.323.0

## 0.322.0

### Patch Changes

- Updated dependencies [d0c631a]
- Updated dependencies [9e7bedc]
  - @cosmicdrift/kumiko-framework@0.322.0
  - @cosmicdrift/kumiko-bundled-features@0.322.0
  - @cosmicdrift/kumiko-dev-server@0.322.0

## 0.321.0

### Minor Changes

- 959b3fb: `billing-plans-panel` now surfaces a `past_due` subscription with its own warning banner, instead of looking the same as an active one. `switch-plan` now rejects switching a subscription that already has a scheduled cancellation (`cancelAt` set) with a `409 cancellationScheduled` conflict — the tenant must reactivate first; the billing-plans query and panel reflect this by marking every switch target `unavailable` and pointing at reactivation. A new `retrieveSubscription` provider-plugin method (implemented for Stripe) plus a `sync-subscription` write-handler and `sync-subscriptions` job backfill drift — like a `cancel_at` set on the provider's own dashboard — that never arrived as a webhook, appending it as a real `subscription.updated` event. `isBillingEnabled` no longer throws for an unregistered provider name, returning `false` instead. `kumiko-testing integration` now accepts positional test-file args, `kumiko-upgrade`/`kumiko-schema` gained a `--help`, and `pre-push.sh` now refuses to push a repo with a stale `.kumiko/upgrade-state.json`.

  <!-- kumiko-changes
  feature: billing-foundation
  type: breaking
  title: switch-plan rejects a subscription with a scheduled cancellation
  detail: |
    `billing-foundation:write:switch-plan` now throws a `409 ConflictError`
    (`billing-foundation.errors.cancellationScheduled`) when the tenant's
    subscription already has `cancelAt` set — switching plans mid-cancellation
    previously silently proceeded and could leave the new plan itself
    scheduled to cancel. `billing-foundation:query:billing-plans` now resolves every
    non-current plan's `action` to `unavailable` (instead of `switch`) while a
    cancellation is scheduled, and the billing-plans panel shows a
    `switchRequiresReactivation` message alongside the existing
    `cancelScheduled` banner.
  migration: |
    A tenant that switches plans while their subscription is scheduled to
    cancel now gets a 409 instead of a successful switch. Callers driving
    `switch-plan` directly (not through the bundled panel) must reactivate the
    subscription first (`create-portal-session` / the provider's own
    reactivation flow) before retrying the switch.
  -->

  <!-- kumiko-changes
  feature: billing-foundation
  type: improvement
  title: past_due banner on the billing-plans panel; sync-subscription backfill for provider-side drift
  detail: |
    `billing-plans-panel` renders a `past_due`-status warning banner
    (`billing-foundation.plans.pastDue`) alongside the existing
    payment-pending/cancel-scheduled ones. `SubscriptionProviderPlugin` gained
    an optional `retrieveSubscription(ctx, providerSubscriptionId)` method
    returning a `ProviderSubscriptionSnapshot`; the new
    `billing-foundation:write:sync-subscription` handler (`agent.expose:
    false`, `SYSTEM_ROLE`/`SystemAdmin`-only — the `sync-subscriptions` job's
    own systemUser only carries `SYSTEM_ROLE`) compares the live snapshot
    against `read_subscriptions` and appends a `subscription.updated` (or
    `subscription.canceled`, when the snapshot's own status is terminal)
    event with a deterministic `sync:<sha256>` providerEventId when it has
    drifted, a no-op otherwise. The `sync-subscriptions` job (manual-trigger +
    runOnBoot, perTenant) dispatches it and is registered unconditionally.
    `isBillingEnabled(ctx, providerName)` returns `false` instead of throwing
    when `providerName` isn't registered.
  migration: |
    No action needed — every part is additive. Apps on `subscription-stripe`
    automatically get `retrieveSubscription` wired; a custom provider plugin
    without one makes `sync-subscription` report
    `{ synced: false, reason: "provider_cannot_retrieve" }` instead of syncing.
    On the next deploy, `sync-subscriptions`' `runOnBoot` fires once per Redis
    dataset (not once per replica) with one provider API call per tenant that
    has a live subscription. If that run is interrupted (deploy killed
    mid-fan-out, Redis restart), it is not re-run automatically on the next
    boot — trigger it manually via `billing-foundation:job:sync-subscriptions`
    (`jobs:write:trigger`) to catch up.
  -->

  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: kumiko-testing integration accepts positional test-file args
  detail: |
    `kumiko-testing integration` now runs only the given files/globs when
    positional args are passed, instead of always discovering every
    `*.integration.test.ts` file.
  migration: No action needed — omitting positional args keeps the previous full-discovery behavior.
  -->

  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: kumiko-upgrade gained --help/-h
  detail: Prints usage and exits 0 without running the upgrade report.
  migration: No action needed.
  -->

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: kumiko-schema gained --help/-h/help
  detail: Prints usage listing the available subcommands and exits 0.
  migration: No action needed.
  -->

  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: pre-push.sh refuses to push a stale .kumiko/upgrade-state.json
  detail: |
    When `.kumiko/upgrade-state.json` exists at the repo root, `pre-push.sh`
    now runs the upgrade-state guard before its main check and refuses the
    push if the guard fails, resolving `guard-upgrade-state.ts` next to the
    hook's real (symlink-resolved) script location.
  migration: |
    A repo that has adopted `.kumiko/upgrade-state.json` and is currently
    stale now has its push blocked until the upgrade state is reconciled. A
    repo without that marker file is unaffected.
  -->

### Patch Changes

- fa27809: E2e logins started 429ing after the client-IP resolver landed (kumiko-framework#3323): every Playwright client is on `::1`, so the default `trustedProxyHops` (0, socket-only) collapsed every seeded user's login into one shared rate-limit bucket instead of one per user

  `defineAppE2eConfig`'s `webServer` now sets `KUMIKO_TRUSTED_PROXY_HOPS=1` (template-owned, added to `RESERVED_ENV_KEYS`), and `loginViaApi` sends a deterministic per-email `X-Forwarded-For` so each seeded user gets their own bucket, the same way a real client behind one trusted reverse-proxy hop would.

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: parseTrustedProxyHopsEnv/TRUSTED_PROXY_HOPS_ENV factored out of runProdApp for runDevApp and consumer tooling to share
  detail: |
    `packages/framework/src/api/client-ip.ts` gained
    `parseTrustedProxyHopsEnv(raw, context)` and the
    `TRUSTED_PROXY_HOPS_ENV = "KUMIKO_TRUSTED_PROXY_HOPS"` constant (both
    exported via the `api` barrel), moved out of `runProdApp`'s inline
    parsing. Same validation and error message as before.
  migration: |
    No action needed; runProdApp's behavior and error message are unchanged.
  -->

  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: runDevApp now also honors KUMIKO_TRUSTED_PROXY_HOPS as an env fallback, symmetric to runProdApp
  detail: |
    Precedence: `options.trustedProxyHops ?? effectiveAuth?.trustedProxyHops
    ?? parseTrustedProxyHopsEnv(envSource[TRUSTED_PROXY_HOPS_ENV], "runDevApp")`.
  migration: |
    No action needed for the default (unproxied) dev setup.
  -->

  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: runProdApp's KUMIKO_TRUSTED_PROXY_HOPS parsing now shares framework's parseTrustedProxyHopsEnv
  detail: |
    The inline digits-only + non-negative-integer validation moved out of
    `run-prod-app.ts` into `parseTrustedProxyHopsEnv`
    (`@cosmicdrift/kumiko-framework/api`); same validation and error message
    as before, no behavioral change.
  migration: |
    No action needed.
  -->

  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: defineAppE2eConfig reserves KUMIKO_TRUSTED_PROXY_HOPS; loginViaApi sends a synthetic per-user X-Forwarded-For
  detail: |
    `defineAppE2eConfig`'s `webServer.env` now sets
    `KUMIKO_TRUSTED_PROXY_HOPS=1` and rejects that key in a consumer's own
    `env` (template-owned, added to `RESERVED_ENV_KEYS`). `loginViaApi` sends
    `x-forwarded-for: syntheticClientIpFor(credentials.email)`, a new
    exported helper deriving a deterministic private-range IP from
    `sha256(email)`, so each seeded user's login lands in its own
    rate-limit bucket instead of every ::1 client sharing one.
    `loginViaUi` is unchanged.
  migration: |
    Consumers using `defineAppE2eConfig` + `loginViaApi` (incl. the
    `seedTenant` fixture) need no changes — each seeded user now logs in
    from its own bucket. Browser logins (`loginViaUi`, raw `fetch` to
    `/api/auth/login` from a page) still share the `::1` bucket. A consumer
    with its own e2e login helper (bypassing `loginViaApi`) should send
    `x-forwarded-for: syntheticClientIpFor(email)` (exported from
    `@cosmicdrift/kumiko-testing`) themselves, and must not set
    `KUMIKO_TRUSTED_PROXY_HOPS` in `defineAppE2eConfig`'s `env` — it's now
    reserved.
  -->

- de9ee46: Browser requests in e2e shared one `per: "ip"` rate-limit bucket

  Every Playwright client connects from `::1`. Since the client-IP resolver counts requests without `X-Forwarded-For` instead of skipping them, all browser pages of a parallel e2e run shared one `ip`/`ip+handler` bucket and hit load-dependent 429s on `/api/query`. The kumiko-testing `test` fixture now routes the browser context's same-origin `/api/**` requests through a synthetic `X-Forwarded-For` per test (run token + test id + repeat and retry index), so every test gets its own client IP, including browser logins. The per-user API contexts of `seedTenant` send their user's IP. The e2e webServer trusts exactly one hop (`defineAppE2eConfig`), and production is unchanged.

  <!-- kumiko-changes
  feature: testing
  type: fix
  title: e2e test fixture gives every test its own synthetic client IP
  detail: |
    `test` from `@cosmicdrift/kumiko-testing/e2e` overrides the `context`
    fixture with a `context.route("**/api/**")` that adds
    `x-forwarded-for: syntheticClientIpFor(perTestClientIpKey(testInfo))` to
    same-origin requests; an explicit `x-forwarded-for` wins. Cross-origin
    requests stay untouched because an extra header would force a CORS
    preflight. Routing disables the HTTP cache of the test's context.
    `seedTenant`'s per-user API contexts send
    `syntheticClientIpFor(user.email)`. The built-in `request` fixture is not
    covered.
  migration: |
    Specs that import `test` from `@cosmicdrift/kumiko-testing/e2e` need no
    change. Specs importing `test` straight from `@playwright/test` keep
    sharing the `::1` bucket; switch their import to kumiko-testing.
  -->

- Updated dependencies [959b3fb]
- Updated dependencies [c8c629f]
- Updated dependencies [fa27809]
- Updated dependencies [fa27809]
- Updated dependencies [8246f13]
- Updated dependencies [b74db24]
- Updated dependencies [5616ad9]
- Updated dependencies [fa27809]
  - @cosmicdrift/kumiko-bundled-features@0.321.0
  - @cosmicdrift/kumiko-dev-server@0.321.0
  - @cosmicdrift/kumiko-framework@0.321.0

## 0.320.0

### Minor Changes

- 9907bc6: `requireRealProviders()` is importable from `@cosmicdrift/kumiko-testing/e2e`, and `seedTenant()` tenants receive SSE events on `stack.events.sse`

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Real-provider helpers under the import-free subpath testing/real-providers
  detail: |
    `@cosmicdrift/kumiko-framework/testing/real-providers` exports `requireRealProviders`, `isRealProviderRun` and `REAL_PROVIDERS_ENV` without pulling in the `./testing` barrel and its Bun-only dependencies, so code that loads under Node can use them.
  -->

  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: requireRealProviders from kumiko-testing/e2e, SSE events for seedTenant tenants
  detail: |
    `@cosmicdrift/kumiko-testing/e2e` re-exports `requireRealProviders`, `isRealProviderRun` and `REAL_PROVIDERS_ENV` from the framework's `testing/real-providers` subpath instead of keeping its own copy. Playwright specs and configs, which load under Node, no longer have to avoid the framework's `./testing` barrel.

    `seedTenant(stack, …)` subscribes `stack.events.sse` to the seeded tenant's SSE channel. Before, `setupTestStack` only listened on test tenant 1, so writes in a seeded tenant never showed up on `events.sse` and tests had to call `stack.sseBroker.addClient(tenantChannel(id), …)` themselves; that manual call can go. Events from `persist: true` seeding (tenant, user, membership) now also land on `events.sse` after the next drain.
  -->

- ef64fa9: `SCHEMA_ENV_DEFAULTS` (`JWT_SECRET`, `KUMIKO_SECRETS_MASTER_KEY_V1`, `KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION`) is now preloaded by every `kumiko-testing bunfig` variant — unit and DOM via the new `preload/schema-env-defaults`, integration via `preload/env`, real via `preload/real` — each filled with `??=` so an app's own value wins — except a `JWT_SECRET` shorter than 32 characters, which is replaced like the app-local preloads did. Previously only integration and real got a `JWT_SECRET` default (from `SERVICE_ENV_DEFAULTS`, which no longer carries it — `SCHEMA_ENV_DEFAULTS` is now its single source), and no variant defaulted the secrets master key, forcing every app with the secrets/field-encryption/auth-mfa features to hand-roll its own test preload for these framework-schema keys. Unit and DOM still get no service-endpoint defaults (`DATABASE_URL`, `REDIS_URL`, …) — an accidental infra call in a unit test still fails instead of silently connecting. Regenerate with `kumiko-testing bunfig` to pick up the new preload entry.

  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: Schema-required test env keys (JWT_SECRET, secrets master key) now default in every bunfig variant
  detail: |
    Apps with the secrets, field-encryption or auth-mfa features previously had
    to hand-roll a `test-setup/env.preload.ts` to satisfy the env schema's
    `JWT_SECRET` and `KUMIKO_SECRETS_MASTER_KEY_*` in unit and DOM tests, since
    only `SERVICE_ENV_DEFAULTS` (integration/real only) carried a `JWT_SECRET`
    default and no map carried the master key. The new `SCHEMA_ENV_DEFAULTS`
    map lives next to `SERVICE_ENV_DEFAULTS` and is preloaded in all four bunfig
    variants (unit, DOM, integration, real) via a new `preload/schema-env-defaults`
    module, filled with `??=` so an app's own value is kept; only a
    `JWT_SECRET` shorter than 32 characters is replaced.
    `SERVICE_ENV_DEFAULTS` no longer duplicates `JWT_SECRET` — it has one home
    now. Unit and DOM still carry no service-endpoint defaults.
  -->

### Patch Changes

- Updated dependencies [c61cc7a]
- Updated dependencies [0ab9874]
- Updated dependencies [c61cc7a]
- Updated dependencies [e7cd1cb]
- Updated dependencies [c61cc7a]
- Updated dependencies [c61cc7a]
- Updated dependencies [519261d]
- Updated dependencies [c61cc7a]
- Updated dependencies [c61cc7a]
- Updated dependencies [c61cc7a]
- Updated dependencies [c61cc7a]
- Updated dependencies [3a99ac1]
- Updated dependencies [fe36eeb]
- Updated dependencies [02cc7b3]
- Updated dependencies [c498565]
- Updated dependencies [9c6173d]
- Updated dependencies [9907bc6]
- Updated dependencies [c61cc7a]
- Updated dependencies [c61cc7a]
- Updated dependencies [c61cc7a]
  - @cosmicdrift/kumiko-bundled-features@0.320.0
  - @cosmicdrift/kumiko-framework@0.320.0
  - @cosmicdrift/kumiko-dev-server@0.320.0

## 0.319.0

### Patch Changes

- Updated dependencies [53c5206]
- Updated dependencies [53c5206]
- Updated dependencies [53c5206]
- Updated dependencies [53c5206]
- Updated dependencies [53c5206]
- Updated dependencies [53c5206]
  - @cosmicdrift/kumiko-bundled-features@0.319.0
  - @cosmicdrift/kumiko-dev-server@0.319.0
  - @cosmicdrift/kumiko-framework@0.319.0

## 0.318.0

### Minor Changes

- 1d97d7a: Export `buildIntegrationTestArgs`/`selectIntegrationFiles` from a new `@cosmicdrift/kumiko-testing/integration-runner` subpath

  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: integration-runner exports a dedicated subpath
  detail: |
    `buildIntegrationTestArgs` and `selectIntegrationFiles` previously reached
    consumers only through `kumiko-testing`'s own CLI (`kumiko-testing
    integration --parallel N`), with no package subpath a caller outside the
    CLI could import them from. kumiko-framework's own
    `scripts/run-integration-tests.ts` needed exactly that: the same
    `--parallel N --no-isolate` invocation the app template already runs,
    reused instead of reimplemented, while still discovering its own file
    list and running a separate bulk/perf mode split the CLI doesn't have.
    The new `./integration-runner` export makes that reuse
    possible without duplicating the arg-building logic; no existing export
    changed.
  -->

### Patch Changes

- Updated dependencies [4c5152f]
- Updated dependencies [4c5152f]
- Updated dependencies [4c5152f]
- Updated dependencies [5d3b3e8]
- Updated dependencies [5d3b3e8]
- Updated dependencies [4fac08d]
- Updated dependencies [4c5152f]
- Updated dependencies [4c5152f]
- Updated dependencies [4c5152f]
- Updated dependencies [4c5152f]
  - @cosmicdrift/kumiko-bundled-features@0.318.0
  - @cosmicdrift/kumiko-framework@0.318.0
  - @cosmicdrift/kumiko-dev-server@0.318.0

## 0.317.0

### Minor Changes

- 061ee8f: kumiko-testing bunfig --dom now preloads a package-owned DOM preload instead of requiring an app-local ./test-setup/dom.preload.ts

  <!-- kumiko-changes
  feature: testing
  type: breaking
  title: bunfig --dom preloads the package's own DOM setup instead of an app-local file
  detail: |
    The package now exports `./preload/dom`, the happy-dom GlobalRegistrator
    setup (IS_REACT_ACT_ENVIRONMENT, Bun's native fetch/Request/Response
    preserved over happy-dom's broken cookie header, testing-library/react
    cleanup, Radix pointer-capture/scrollIntoView stubs, the inspect-size
    limit for waitFor) that each app using --dom previously copied into its
    own ./test-setup/dom.preload.ts. `kumiko-testing bunfig --dom` now generates
    bunfig.dom.toml with @cosmicdrift/kumiko-testing/preload/dom instead of
    the app-local path. @happy-dom/global-registrator and
    @testing-library/react are optional peer dependencies, same as
    @playwright/test for ./e2e. This reverses kumiko-framework#3128, which
    kept the file as an app-local copy because at the time it was
    workspace-internal, not a published contract. In practice the copies
    never diverged on purpose, only by drift: publicstatus, phronexsis and
    kumiko-enterprise carried older, partial copies of the framework's own
    test-setup/dom.preload.ts (missing the inspect-size fix for #3082), and
    only offlot-app matched the framework's code (comments reworded, no
    functional diff). The framework's own copy is now deleted; the
    framework runs the same package preload it ships.
  migration: |
    In every bunfig file that lists "./test-setup/dom.preload.ts"
    (publicstatus, phronexsis, offlot-app and kumiko-enterprise each have
    exactly one, their bunfig.dom.toml), replace that line with
    "@cosmicdrift/kumiko-testing/preload/dom", then delete the now-
    unreferenced ./test-setup/dom.preload.ts. Ensure
    @happy-dom/global-registrator and @testing-library/react are in the
    app's devDependencies (all four already have both). Running
    `kumiko-testing bunfig --dom` instead also works: mergeBunfig now keeps
    an app-local extra preload (publicstatus's
    env.preload.ts/codegen.preload.ts) across the regen instead of dropping
    it, and treats an existing "./test-setup/dom.preload.ts" entry as
    superseded rather than an extra, so it doesn't end up preloaded twice
    alongside the new package path. The generated preload array's own
    entries stay first; a carried-over extra lands after them, which can
    move it relative to entries that used to sit between the template's
    preloads and the app's own (publicstatus: dom.preload.ts used to run
    last, after env/codegen; the package preload now runs before them).
  -->

### Patch Changes

- fd40653: `kumiko-testing bunfig` no longer drops entries an app appended to its own preload/pathIgnorePatterns arrays on disk

  <!-- kumiko-changes
  feature: testing
  type: fix
  title: mergeBunfig keeps app-local array extras instead of overwriting them
  detail: |
    mergeBunfig only checked whether a key such as `preload` existed on both
    sides of the merge, not whether its array value matched. Regenerating a
    bunfig therefore silently replaced an app's `[test].preload`,
    `pathIgnorePatterns` or `coveragePathIgnorePatterns` array with the
    generated one, dropping any entry the app had appended by hand (measured
    against publicstatus's real bunfig.toml, which carries exactly this case
    for env.preload.ts/codegen.preload.ts and says so in a comment).
    mergeBunfig now diffs the parsed array for each of these three keys and
    appends entries only present on disk after the generated ones, so
    `kumiko-testing bunfig` is safe to rerun on an app that extended one of
    them. A `./test-setup/dom.preload.ts` entry left over from before the
    DOM preload became a package export (see the DOM-preload-package
    changeset in this same release) is not carried forward as an extra,
    since keeping it would preload the same DOM setup twice.
    A package preload an app deliberately adds from another variant (say
    `preload/env` in its unit bunfig) is kept; an unrecognized or superseded
    package preload path is dropped instead of kept as an extra, so a rename
    inside the package doesn't leave both the old and new path preloaded. A
    preload written as a single string rather than an array is read the same
    as a one-item array.
    Two known limits: a comment attached to an extra in the source bunfig is
    not preserved, only the value; and the template can no longer remove a
    `pathIgnorePatterns`/`coveragePathIgnorePatterns` entry from a consumer,
    since either key has no equivalent to preload's exclusion list, so a
    pattern it stops emitting stays in every consumer's bunfig until removed
    by hand. Unlike an unknown key, which blocks the merge, a stale array
    entry is kept silently rather than failing loudly.
  -->

- Updated dependencies [94ce380]
- Updated dependencies [fd40653]
- Updated dependencies [b13c820]
- Updated dependencies [94ce380]
  - @cosmicdrift/kumiko-bundled-features@0.317.0
  - @cosmicdrift/kumiko-framework@0.317.0
  - @cosmicdrift/kumiko-dev-server@0.317.0

## 0.316.0

### Minor Changes

- aa32979: tenant.addUser accepts a displayName/email identity; seedTenant's auto-login is documented on the fixture type

  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: tenant.addUser accepts an optional displayName/email identity
  detail: |
    seedTenant()'s admin already accepted `admin: { displayName, email }`, but
    `tenant.addUser(roles)` (the seed-user route and the in-process seedTenant
    alike) had no such parameter and always fell back to `Seed <hash>` /
    `user-<uuid>@example.test`, which then leaked into screenshots and docs
    (solon, money-horse). `addUser(roles, { displayName, email })` now threads
    an optional identity through to the created user row, the same
    `SeedAdminIdentity` shape the admin already uses. Also: the seedTenant
    fixture logging the shared Playwright `context` in as the tenant admin was
    previously documented only in a code comment in auth-kit.ts — it is now on
    the `SeedTenantFixture` type's own JSDoc.
  -->

### Patch Changes

- 146324f: kumiko-testing integration --parallel now also passes --no-isolate, so parallel integration workers no longer grow until they are OOM-killed

  <!-- kumiko-changes
  feature: testing
  type: fix
  title: Parallel integration runs no longer OOM-kill their workers
  detail: |
    bun 1.4.0's --parallel implies --isolate, which leaks native memory per
    test file while the JS heap stays flat: about 4 MB per file for a bare
    setupTestStack, about 40 MB with bundled-features. In publicstatus
    (--parallel 4) each worker grew from ~290 to ~1000 MiB and the run died
    with exit 137 on the 3 GiB CI runner. With --no-isolate the same run
    peaks at 380 MiB and finishes in 28.9 s instead of 49.9 s, with no new
    failures. Without --parallel bun never isolated files, so the tests
    already isolate through data (seedTenant per flow, queue prefix per
    stack), not through processes.
  -->

- aa32979: defineAppE2eConfig fails fast with a clear message when a dedicated screenshots config runs without SCREENSHOT_DIR

  <!-- kumiko-changes
  feature: testing
  type: fix
  title: A dedicated screenshots Playwright config without SCREENSHOT_DIR now fails with a clear message
  detail: |
    A dedicated screenshots config (testDir: "./e2e/screenshots", used by
    phronexsis and publicstatus) had its entire testDir excluded by
    screenshotSpecsIgnore()'s "**/screenshots/**" pattern whenever
    SCREENSHOT_DIR was unset, so Playwright reported the generic "No tests
    found" with no mention of the missing env var — even though
    requireScreenshotDir() already existed with a clear message, just never
    called on this path. defineAppE2eConfig now calls it up front for any
    testDir ending in "screenshots" outside a screenshot run.
  -->

- Updated dependencies [aa32979]
  - @cosmicdrift/kumiko-framework@0.316.0
  - @cosmicdrift/kumiko-bundled-features@0.316.0
  - @cosmicdrift/kumiko-dev-server@0.316.0

## 0.315.0

### Patch Changes

- Updated dependencies [55b8505]
- Updated dependencies [4cc60bf]
- Updated dependencies [9635e86]
- Updated dependencies [0f2643d]
  - @cosmicdrift/kumiko-bundled-features@0.315.0
  - @cosmicdrift/kumiko-framework@0.315.0
  - @cosmicdrift/kumiko-dev-server@0.315.0

## 0.314.0

### Minor Changes

- 3434a94: Screenshot runner replaces generated seed identities with presentable values

  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: Screenshot runner replaces generated seed identities with presentable values
  detail: |
    Seeded identities are unique per run (admin-<tenantId>@…), so screenshots
    showed a different address on every run. A scenario flow now calls
    `presentIdentities([{ from: tenant.admin.email, to: "anna@example.com" }])`
    from its fixtures, and runScreenshots/runMatrix replace `from` with `to` in
    the page's text nodes and input/textarea values right before every capture,
    again after each theme and viewport change. captureScreenshot takes the same
    list as `opts.presentIdentities`. Only the rendered page changes: the seeded
    data, the seed routes and the app UI stay untouched. Code that builds a
    `ScenarioFixtures` object itself (instead of receiving it in a flow) now has
    to pass `presentIdentities` too.
  -->

- 3434a94: Seed routes: SystemAdmin is seedable, and apps can register their own seeders

  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: Seed routes seed a SystemAdmin and run app-owned seeders
  detail: |
    SystemAdmin is now one of the built-in seedable roles. This reverses the
    earlier "SystemAdmin is never seedable" rule: the seed gate
    (KUMIKO_TEST_SEED=1, never under NODE_ENV=production, per-run token) is now
    the only boundary around the seed routes. `tenant.addUser(["SystemAdmin"])`
    (seed-user route and in-process seedTenant alike) stores SystemAdmin as a
    global user role, never as a membership role; without a tenant role the user
    joins the tenant as Member so the login has a membership.
    `createE2eSeedRoutes({ extraRoles: ["SystemAdmin"] })` no longer throws.
    `createE2eSeedRoutes({ extraSeeders: { name: (ctx, tenantId, body) => … } })`
    mounts POST /__test/seed behind the same gate; the flow calls
    `tenant.seed(name, body)` on the seedTenant fixture. Only tenants seeded by
    that server's seed-tenant route are accepted (403 otherwise), unknown names
    are a 404, `body` arrives as `unknown` and a ZodError from the seeder becomes
    a 400. `ctx.write`/`ctx.query` run as the tenant's system user (SystemAdmin)
    and are bound to that tenant, so the target handler must admit SystemAdmin;
    there is no raw DB access.
  -->

- 483666f: seed-user only reaches a tenant this server's seed-tenant route created

  <!-- kumiko-changes
  feature: testing
  type: breaking
  title: seed-user only reaches a tenant this server's seed-tenant route created
  detail: |
    seed-user looked the tenant up via tenant:query:me and only rejected a tenant
    id that did not exist at all, so a tenant seeded by another server or
    in-process without this route's seed-tenant still got a user added. seed-user
    now checks the same seededTenantIds set as /__test/seed and rejects any other
    tenant with the same 403.
  migration: Create the tenant via `seedTenant()` (the seed-tenant route) before adding users with `tenant.addUser`.
  -->

### Patch Changes

- 3434a94: captureScreenshot, runScreenshots and runMatrix settle after a reload or cross-document navigation

  <!-- kumiko-changes
  feature: testing
  type: fix
  title: captureScreenshot, runScreenshots and runMatrix settle after a reload or cross-document navigation
  detail: |
    Chromium drops the old document's fetch/XHR requests on a reload, goto or
    location change without firing requestfinished or requestfailed. The
    in-flight tracker kept those requests forever, so a flow that reloaded
    while a data request was still open failed with "page never settled".
    The tracker now clears its in-flight set when the main frame commits a new
    document (a main-frame navigation request followed by framenavigated).
    A same-document navigation (pushState) still waits for its requests, and
    a navigation that never commits (204, download) keeps them too.
  -->

- Updated dependencies [483666f]
- Updated dependencies [22d89ec]
- Updated dependencies [483666f]
- Updated dependencies [c3df63c]
- Updated dependencies [3434a94]
- Updated dependencies [3434a94]
  - @cosmicdrift/kumiko-framework@0.314.0
  - @cosmicdrift/kumiko-bundled-features@0.314.0
  - @cosmicdrift/kumiko-dev-server@0.314.0

## 0.313.0

### Patch Changes

- Updated dependencies [773c52f]
- Updated dependencies [a14fd1f]
- Updated dependencies [4aa0c98]
- Updated dependencies [42c5298]
- Updated dependencies [16c81b9]
- Updated dependencies [f0c1ef1]
- Updated dependencies [93d7b77]
- Updated dependencies [4dea3ec]
- Updated dependencies [09a9148]
- Updated dependencies [b99240c]
- Updated dependencies [e7dc624]
  - @cosmicdrift/kumiko-bundled-features@0.313.0
  - @cosmicdrift/kumiko-framework@0.313.0
  - @cosmicdrift/kumiko-dev-server@0.313.0

## 0.312.0

### Patch Changes

- Updated dependencies [f662b79]
- Updated dependencies [b2d00cf]
- Updated dependencies [1799c20]
- Updated dependencies [f662b79]
- Updated dependencies [f662b79]
- Updated dependencies [f662b79]
  - @cosmicdrift/kumiko-bundled-features@0.312.0
  - @cosmicdrift/kumiko-framework@0.312.0
  - @cosmicdrift/kumiko-dev-server@0.312.0

## 0.311.0

### Minor Changes

- c448d50: Screenshot runs render at deviceScaleFactor 2 (fw#3118)

  <!-- kumiko-changes
  feature: testing
  type: breaking
  title: defineAppE2eConfig's chromium project renders screenshot runs at deviceScaleFactor 2
  detail: |
    With SCREENSHOT_DIR set, the chromium project renders at 2x so runMatrix and
    captureScreenshot images stay sharp on HiDPI displays (desktop files are
    3840×2160). Plain e2e runs stay at 1x. Device projects keep their own scale.
  migration: |
    Drop app-level deviceScaleFactor overrides (test.use or project use).
    Committed screenshots taken in the chromium project regenerate at 2x.
  -->

### Patch Changes

- @cosmicdrift/kumiko-framework@0.311.0
- @cosmicdrift/kumiko-bundled-features@0.311.0
- @cosmicdrift/kumiko-dev-server@0.311.0

## 0.310.0

### Minor Changes

- da6c84f: E2E default viewport is 1920×1080 (fw#3118)

  <!-- kumiko-changes
  feature: testing
  type: breaking
  title: defineAppE2eConfig's chromium project runs at 1920×1080 instead of Desktop Chrome's 1280×720
  detail: |
    The template took Playwright's "Desktop Chrome" device unchanged, so every
    e2e run and every inline captureScreenshot rendered at 1280×720 while
    runMatrix's desktop screenshots used 1920×1080. Both now share
    DESKTOP_VIEWPORT (1920×1080). A root `use.viewport` override in an app's
    playwright config never reached the chromium project anyway (project `use`
    wins), so solon's 1920 override was silently ineffective.
  migration: |
    Drop app-level desktop viewport overrides. Specs asserting a layout that
    only exists below 1920px (collapsed sidebar, stacked panes) set their own
    viewport via test.use({ viewport }). Committed inline screenshots taken
    in the chromium project regenerate at 1920 width.
  -->

### Patch Changes

- 70fd8d6: `captureScreenshot(page, name, { fit })` (fw#3118)

  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: captureScreenshot accepts fit viewport, fullPage or content
  detail: |
    `fit: "viewport"` (default) keeps the previous behaviour. `fit: "fullPage"`
    captures the whole document, so offlot's inline mid-flow shots
    (channel-request, channel-prompts, vehicle-channel-texts) can move to
    captureScreenshot. `fit: "content"` grows the viewport until neither the
    document nor a visible overflow-auto/scroll container (WorkspaceShell's
    inner scroll area) overflows, captures, and restores the viewport; it
    throws instead of writing a cropped image when growth does not converge
    within 4 rounds. A 1px container overflow counts as sub-pixel rounding
    (overflow-x-auto table wrappers), not content. This replaces solon's own `e2e/_helpers/shot.ts`; its
    images pick up the `reducedMotion: "reduce"` default on the switch, so a
    one-time pixel drift in the handbook PNGs is expected.
  -->

- ff05fae: `defineAppE2eConfig`'s webServer env no longer defaults `MEILI_URL`/`MEILI_MASTER_KEY`

  <!-- kumiko-changes
  feature: testing
  type: fix
  title: defineAppE2eConfig's webServer env no longer defaults MEILI_URL and MEILI_MASTER_KEY
  detail: |
    Since the infra env defaults landed, every e2e webServer got
    MEILI_URL=http://localhost:17700. Apps that choose Meilisearch over
    their in-memory search adapter when MEILI_URL is set then pointed at an
    unreachable host in CI without a Meili service. Meili is opt-in again:
    the two vars reach the webServer only when the environment sets them or
    the app passes them via `env`. All other infra defaults are unchanged.
    Migration: an app whose e2e needs Meilisearch sets MEILI_URL (and
    MEILI_MASTER_KEY) in `defineAppE2eConfig({ env })` or in the CI env; an
    app that worked around it with `MEILI_URL: ""` can drop that override.
  -->

- 9f16c3f: Screenshot scenario `waitFor` uses the template timeout budget (fw#3118)

  <!-- kumiko-changes
  feature: testing
  type: fix
  title: Screenshot scenario waitFor uses the template timeout budget instead of a fixed 10s
  detail: |
    runScreenshots/runMatrix wait for a scenario's `waitFor` selector with
    `E2E_TIMEOUT_MS.navigation`, or `E2E_TIMEOUT_MS.real` under
    KUMIKO_REAL_PROVIDERS=1, so real-provider screenshot scenarios no longer
    time out on LLM/OCR latency and apps don't need their own wait timeouts.
  -->

- Updated dependencies [a2c9e30]
- Updated dependencies [4f36c3f]
  - @cosmicdrift/kumiko-bundled-features@0.310.0
  - @cosmicdrift/kumiko-framework@0.310.0
  - @cosmicdrift/kumiko-dev-server@0.310.0

## 0.309.0

### Minor Changes

- 621c4de: `captureScreenshot(page, name)` for mid-flow E2E screenshots; `reducedMotion: "reduce"` is now the default (fw#3118)

  <!-- kumiko-changes
  feature: testing
  type: breaking
  title: reducedMotion defaults to "reduce" in runScreenshots/runMatrix/captureScreenshot; captureScreenshot(page, name) added
  detail: |
    rAF-driven chart/tween animations were invisible to the settle-detection
    wait, so screenshots sometimes captured a mid-animation frame. Both matrix
    helpers now call page.emulateMedia({ reducedMotion: "reduce" }) at test
    start, before the first navigation. The new captureScreenshot(page, name,
    opts?) applies the same media emulation at capture time, so it only affects
    animations started after that point; set reducedMotion via test.use() for
    mid-flow shots of charts that animate on mount. captureScreenshot reuses the
    matrix runner's settle logic, writes $SCREENSHOT_DIR/<name>.png, and is a
    no-op when SCREENSHOT_DIR is unset, for solon's mid-flow shot(page, id) and
    offlot's inline page.screenshot writes into docs/screenshots/e2e/.
  migration: |
    Pass `reducedMotion: "no-preference"` in runScreenshots/runMatrix's
    options, or as captureScreenshot's third argument, for a scenario that
    must keep real motion.
  -->

- 621c4de: `runMatrix` locales are app-injectable, and it gains a named-device project mode (fw#3118)

  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: runMatrix locales are app-injectable via localeTags, and gains a namedDevice mode for phone-style device projects
  detail: |
    runMatrix's locale list was fixed to en/de with hardcoded BCP47 tags.
    opts.localeTags lets an app supply its own locale -> tag map (e.g. "es" ->
    "es-ES"); locales with neither an app override nor the en/de default fall
    back to Intl.Locale(locale).maximize().region derivation, throwing only
    when no tag is derivable. A Playwright project whose name isn't a
    ViewportId but is a mobile/device project (offlot's "phone" project) now
    gets its own namedDevice output subtree
    (<dir>/<outputPrefix>/<name>/<locale>/<theme>/<viewport>.png) fixed to the mobile
    viewport, instead of incorrectly falling through to the desktop pass.
  -->

- 95a595d: Screenshot scenarios get the matrix locale in `flow` and a screenshot-only `captureStyle` (fw#3118)

  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: Scenario flow receives runMatrix's locale; Scenario.captureStyle for screenshot-only CSS
  detail: |
    runMatrix passes the current locale to `flow(page, { seedTenant, locale })`,
    so apps whose routes carry the locale in the path (offlot's public vehicle
    page) can build the URL per locale. `captureStyle` is handed to Playwright's
    screenshot `style` option in runScreenshots and runMatrix: the CSS applies
    to the capture only and does not leak into the next theme × viewport shot.
  -->

- 837b712: `seedTenant` accepts an admin identity (displayName/email) for demo and screenshot tenants (fw#3118)

  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: seedTenant accepts an admin identity (displayName/email) for demo and screenshot tenants
  detail: |
    SeedTenantOptions gained an optional `admin: { displayName?, email? }`.
    email supports a `{tenantId}` placeholder, substituted per call, so a
    fixed template (e.g. `admin+{tenantId}@example.test`) stays unique across
    the global `read_users_email_unique` index instead of colliding across
    per-scenario tenants. Threaded through both the plain seed-tenant.ts path
    and the HTTP seed route/fixture.
  -->

### Patch Changes

- 711de11: `test:real` now filters to `*.real.test.ts`, and real-provider runs share one 240s timeout budget (fw#3118)

  <!-- kumiko-changes
  feature: testing
  type: fix
  title: test:real now filters to *.real.test.ts, and real-provider runs share one 240s timeout budget
  detail: |
    bunfig.real.toml's pathIgnorePatterns is blacklist-only (no gitignore-style
    negation), so an unfiltered `bun test --config=bunfig.real.toml` still ran
    the whole unit suite under the real-provider env. The generated `test:real`
    script now passes a positional `real.test.ts` filter. TEST_TIMEOUT_MS.real
    (bun --timeout) and E2E_TIMEOUT_MS.real (the Playwright real-run path via
    defineAppE2eConfig) now both come from the same 240_000 template constant
    instead of a separately hardcoded 120s, covering solon's real-provider
    document-onboarding flow. `isRealProviderRun(env?)` is exported next to
    `REAL_PROVIDERS_ENV`/`requireRealProviders` so apps stop duplicating the
    `KUMIKO_REAL_PROVIDERS === "1"` literal.
  -->

- 711de11: `defineAppE2eConfig`'s webServer env now defaults the infra service vars, environment wins (fw#3118)

  <!-- kumiko-changes
  feature: testing
  type: fix
  title: defineAppE2eConfig's webServer env now defaults the infra service vars, environment wins
  detail: |
    webServer.env is now built as `{ ...infraEnvDefaults(), ...PLAYWRIGHT_DEMO_ENV, ...env }`,
    where infraEnvDefaults() reads the same SERVICE_ENV_DEFAULTS the app's own
    preload uses (DATABASE_URL, REDIS_URL, MEILI_URL, MINIO_*, ...), falling
    back to each default only when process.env doesn't already carry a value.
    A CI/shell-set env var still wins over the template default. No
    `--env-file` is loaded here.
  -->

- Updated dependencies [75925be]
- Updated dependencies [cb0adcf]
- Updated dependencies [11b6f67]
- Updated dependencies [ac9bdae]
- Updated dependencies [a81c5d0]
- Updated dependencies [8f109b5]
- Updated dependencies [711de11]
  - @cosmicdrift/kumiko-framework@0.309.0
  - @cosmicdrift/kumiko-bundled-features@0.309.0
  - @cosmicdrift/kumiko-dev-server@0.309.0

## 0.308.0

### Patch Changes

- 1b64375: `createKumikoServer` can now build its client bundle prod-shaped (splitting, no sourcemap, `NODE_ENV=production`) behind the opt-in `KUMIKO_DEV_PROD_BUNDLES` env var — `bun dev` is unaffected. `defineAppE2eConfig` sets it for the Playwright web server, so E2E now exercises the bundle shape that actually ships instead of a single dev bundle with React's development build, every lazy chunk inlined and a regenerated sourcemap per boot (publicstatus admin: 2.2 MB + 9.2 MB map → 0.87 MB entry; E2E suite −15 % on a 1.5 CPU runner).

  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: Dev server can build prod-shaped client bundles, E2E uses them
  -->

- 1b64375: `resolveE2eWorkers` defaulted to a minimum of 2 workers. On a 1.5 CPU CI pod (publicstatus, 59 E2E tests) 1/2/4 workers measured 2.6/2.6/2.7 minutes — the runner is already CPU-saturated at 1 worker, so a higher minimum only adds scheduling overhead. The floor is now 1.

  <!-- kumiko-changes
  feature: testing
  type: fix
  title: E2E default worker count no longer floors at 2
  -->

- 765f01b: `defineAppE2eConfig` derived its default worker count from `os.cpus()`, which reports the host's cores inside a CPU-limited container. CI runner pods capped at 1.5 CPU therefore started 4 Playwright workers, so heavier apps hit the 30s test timeout. The default now uses `os.availableParallelism()`, which honours the cgroup CPU quota.

  <!-- kumiko-changes
  feature: testing
  type: fix
  title: E2E worker default respects the container CPU limit
  -->

- 685ecc9: `import { z } from "zod"` pulled the whole zod namespace — including all 63 locales and the json-schema module — into every client bundle that imported it (359 KB in a publicstatus admin bundle). All framework packages now use `import * as z from "zod"`, which Bun.build can tree-shake (a probe bundle went from 264 KB to 67 KB). A new Biome rule (`noRestrictedImports` on `packages/*/src/**`) keeps `{ z }` from coming back.

  <!-- kumiko-changes
  feature: framework
  type: fix
  title: zod namespace import lets client bundles tree-shake unused locales
  -->

- Updated dependencies [1b64375]
- Updated dependencies [49e07f5]
- Updated dependencies [ad701ed]
- Updated dependencies [6e5ed00]
- Updated dependencies [6e5ed00]
- Updated dependencies [3ae4b82]
- Updated dependencies [9816d20]
- Updated dependencies [6b8b0ed]
- Updated dependencies [6e5ed00]
- Updated dependencies [685ecc9]
  - @cosmicdrift/kumiko-dev-server@0.308.0
  - @cosmicdrift/kumiko-framework@0.308.0
  - @cosmicdrift/kumiko-bundled-features@0.308.0

## 0.307.0

### Patch Changes

- bc6fd32: `seedTenant().loginAs` now switches users via `clearSession(page)` instead of a bare `clearCookies()`, so the page still open on the previous session can no longer redirect to `/login?next=…` and race the new login.

  <!-- kumiko-changes
  feature: testing
  type: fix
  title: seedTenant loginAs switches users via clearSession
  -->

- Updated dependencies [cc23d3d]
- Updated dependencies [0ce171d]
- Updated dependencies [a3f00b0]
- Updated dependencies [c5c5ddb]
- Updated dependencies [e682776]
- Updated dependencies [cc23d3d]
- Updated dependencies [4179f26]
- Updated dependencies [aae3f5d]
  - @cosmicdrift/kumiko-bundled-features@0.307.0
  - @cosmicdrift/kumiko-dev-server@0.307.0
  - @cosmicdrift/kumiko-framework@0.307.0

## 0.306.0

### Minor Changes

- 0d5eef7: `GET /__test/inbox` and `mailCapture` now read tenantless mail (signup, forgot-password, magic-link) from an app's raw `createInMemoryTransport()` outbox, not just `mailTransportInMemoryFeature`'s per-tenant buffer.

  `inboxQuerySchema`'s `tenantId` is now optional (`to` stays required). `createE2eSeedRoutes({ mailOutbox })` accepts `{ readonly sent: readonly EmailMessage[] }` — an app's raw transport passed through as-is. The route reads both sources when both are configured, filters each by `to` (case-insensitive), and returns the tenant buffer before the outbox, each **newest first**; two mails to the same address no longer come back oldest-first. With neither `mailTransportInMemoryFeature`+`tenantId` nor `mailOutbox` available, the route now names both ways to fix it in its 501.

  `mailCapture(request, tenantId, to)` returning `Promise<CapturedMail[]>` is now `mailCapture(request, to, { tenantId?, match? })` returning `Promise<CapturedMail>` — the first mail in that order matching `to` (and `match`, if given), i.e. the newest one per source.

  <!-- kumiko-changes
  feature: testing
  type: breaking
  title: mailCapture and the /__test/inbox route read tenantless mail via a new mailOutbox option
  detail: |
    Apps sending Dev/E2E mail through a raw createInMemoryTransport() (signup,
    forgot-password, magic-link — flows with no tenant) had no way to read it
    through the seed inbox route, which required tenantId and only checked
    mailTransportInMemoryFeature's per-tenant buffer. createE2eSeedRoutes()
    now accepts mailOutbox: { sent: readonly EmailMessage[] } (the raw
    transport's own array); inboxQuerySchema's tenantId is optional. The route
    reads whichever source(s) are configured, filters by to, and returns each
    source newest-first instead of oldest-first.
  migration: |
    mailCapture(request, tenantId, to) -> mailCapture(request, to, { tenantId }),
    and it now resolves to a single CapturedMail (the newest match) instead of
    a readonly CapturedMail[]. Pass match: (mail) => boolean to pick a mail
    other than the newest at that address. Apps with their own ungated debug
    route for a raw transport (e.g. /_debug/mails.json) pass that transport as
    createE2eSeedRoutes({ mailOutbox: transport }) and delete the app-local
    route; tenantId becomes optional wherever only mailOutbox is used. Any
    direct reader of GET /__test/inbox must expect newest-first ordering.
  -->

- 7d17b0e: `runMatrix` now supports real device emulation: a Playwright project named after a viewport id (`desktop`, `tablet`, `mobile`) with `use.isMobile: true` captures exactly `<name>.png` at the device's native size instead of looping `setViewportSize`, which would destroy the emulation. Any other project still runs the desktop pass, skipping the viewport ids a device project already covers. Without device projects, nothing changes. `SCREENSHOT_VIEWPORTS` filters both — a filtered-out device project's test is skipped with a reason, not run empty. Device projects using a WebKit device need `bunx playwright install webkit` in CI.

  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: runMatrix supports device-emulation Playwright projects for real native-size screenshots
  -->

### Patch Changes

- 0d5eef7: New `clearSession(page)` in `@cosmicdrift/kumiko-testing/e2e`: navigates to `about:blank` before clearing cookies. Clearing cookies while an app page is still open lets that page redirect itself to `/login?next=…` on its next request, racing the test's next navigation (flaky session switches at 4 workers). `loginViaUi` now uses it. Apps replace `page.context().clearCookies()` with `clearSession(page)`.

  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: clearSession(page) for race-free session switches in E2E
  -->

- Updated dependencies [b43fe63]
- Updated dependencies [8b4d672]
- Updated dependencies [fdf9377]
- Updated dependencies [499b9c2]
- Updated dependencies [4f96ced]
- Updated dependencies [2e332a3]
- Updated dependencies [5785f57]
- Updated dependencies [cb31fad]
- Updated dependencies [b43fe63]
- Updated dependencies [cbbbb19]
- Updated dependencies [946f7e7]
- Updated dependencies [c6013bd]
- Updated dependencies [b43fe63]
- Updated dependencies [659c575]
- Updated dependencies [946f7e7]
  - @cosmicdrift/kumiko-bundled-features@0.306.0
  - @cosmicdrift/kumiko-framework@0.306.0
  - @cosmicdrift/kumiko-dev-server@0.306.0

## 0.305.0

### Patch Changes

- c41c201: E2E webserver builds Tailwind CSS once instead of running a `--watch` process

  `defineAppE2eConfig` sets `KUMIKO_DEV_STYLESHEET_WATCH=0`, so the dev-server it boots builds CSS once and stops instead of keeping a Tailwind `--watch` process alive. Tailwind v4's watcher subscribes to the whole app cwd recursively with no gitignore filter, so every Playwright artifact write under `test-results/` previously counted as a rebuild trigger.

  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: createKumikoServer/runDevApp gain stylesheetWatch (env KUMIKO_DEV_STYLESHEET_WATCH=0) to build Tailwind CSS once without a --watch process
  -->

  <!-- kumiko-changes
  feature: testing
  type: fix
  title: defineAppE2eConfig starts the E2E web server without a Tailwind --watch process, so Playwright artifact writes no longer trigger hundreds of CSS rebuilds
  -->

- Updated dependencies [90c5398]
- Updated dependencies [9de2cde]
- Updated dependencies [c41c201]
- Updated dependencies [05b87d7]
- Updated dependencies [0ee6000]
- Updated dependencies [0567906]
- Updated dependencies [d98d172]
- Updated dependencies [d42d76a]
  - @cosmicdrift/kumiko-framework@0.305.0
  - @cosmicdrift/kumiko-bundled-features@0.305.0
  - @cosmicdrift/kumiko-dev-server@0.305.0

## 0.304.0

### Minor Changes

- e19227b: Screenshot scenarios can now seed their own tenant and run a `beforeCapture` hook, so apps no longer have to hardcode screenshots against a shared fixture tenant.

  `runScreenshots`/`runMatrix` register their tests on the same `test` as `@cosmicdrift/kumiko-testing/e2e`'s seeded-tenant fixture, so `Scenario.flow` now receives `(page, { seedTenant })` — existing single-parameter `flow(page)` scenarios keep working unchanged. `Scenario.beforeCapture?: (page) => Promise<void>` runs after the viewport is set and the page has settled, right before each screenshot. `seedTenant()`'s "no baseURL" error now only fires when a scenario actually calls it, not for every screenshot spec's fixture setup.

  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: Screenshot scenarios get { seedTenant } in flow and a beforeCapture hook; the README no longer recommends a postSave hook on tenant for test defaults
  -->

### Patch Changes

- @cosmicdrift/kumiko-framework@0.304.0
- @cosmicdrift/kumiko-bundled-features@0.304.0
- @cosmicdrift/kumiko-dev-server@0.304.0

## 0.303.0

### Patch Changes

- Updated dependencies [3d28528]
  - @cosmicdrift/kumiko-framework@0.303.0
  - @cosmicdrift/kumiko-bundled-features@0.303.0
  - @cosmicdrift/kumiko-dev-server@0.303.0

## 0.302.0

### Patch Changes

- Updated dependencies [deede20]
  - @cosmicdrift/kumiko-framework@0.302.0
  - @cosmicdrift/kumiko-bundled-features@0.302.0
  - @cosmicdrift/kumiko-dev-server@0.302.0

## 0.301.0

### Patch Changes

- Updated dependencies [cf629d8]
- Updated dependencies [5028a6c]
- Updated dependencies [bae6958]
  - @cosmicdrift/kumiko-bundled-features@0.301.0
  - @cosmicdrift/kumiko-dev-server@0.301.0
  - @cosmicdrift/kumiko-framework@0.301.0

## 0.300.0

### Patch Changes

- Updated dependencies [2414932]
- Updated dependencies [2414932]
  - @cosmicdrift/kumiko-bundled-features@0.300.0
  - @cosmicdrift/kumiko-framework@0.300.0
  - @cosmicdrift/kumiko-dev-server@0.300.0

## 0.299.0

### Patch Changes

- aa09d45: Fix scaffold boot, guard multi-repo roots, --write-baseline CLI and bunfig overwrite (#3120)

  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: Scaffolded docker-compose.yml uses the correct Postgres 18 data path; default app mounts auth-foundation so it boots
  migration: |
    No action needed for existing apps; only newly scaffolded apps are affected.
  -->

  <!-- kumiko-changes
  feature: guards
  type: fix
  title: AstGuard.run receives the caller's repo roots (guard-test-timeouts, guard-pii-annotations, guard-section-fields-raw, guard-text-field-stance, guard-i18n-locale-mount, guard-i18n-locale-terminology, check-complexity, guard-direct-fetch, guard-no-direct-fs, guard-write-handler-qns) so multi-repo aggregate runs stop throwing "cannot classify path" or dropping sibling-repo findings; --write-baseline now requires --guard=<name>
  migration: |
    No action needed for AstGuard.run's new optional `roots` parameter. `kumiko-guards guards --write-baseline` no longer writes every ratchet guard's baseline in one call; pass `--guard=<name>` to freeze one guard deliberately, or run it once per guard.
  -->

  <!-- kumiko-changes
  feature: testing
  type: fix
  title: kumiko-testing bunfig merges app-owned sections (e.g. install.scopes) back in and only aborts, naming the key, when a managed [install]/[test] section has a key the template doesn't emit; e2e seed routes gain an isE2eSeedingEnabled() export so a custom server entry can skip mounting them in prod
  migration: |
    If `kumiko-testing bunfig` exits 1 naming a section.key (e.g. test.concurrency), remove or rename that key, or move it out of [install]/[test], then rerun. If your server entry mounts createE2eSeedRoutes() directly instead of using e2e/server.ts, guard the mount with isE2eSeedingEnabled() so prod never registers the seed routes.
  -->

- Updated dependencies [aa09d45]
  - @cosmicdrift/kumiko-dev-server@0.299.0
  - @cosmicdrift/kumiko-framework@0.299.0
  - @cosmicdrift/kumiko-bundled-features@0.299.0

## 0.298.0

### Minor Changes

- 6735981: createE2eSeedRoutes() returns ExtraRouteDefinition[] instead of an extraRoutes callback

  <!-- kumiko-changes
  feature: testing
  type: breaking
  title: createE2eSeedRoutes() returns ExtraRouteDefinition[] instead of an extraRoutes callback
  migration: |
    createE2eSeedRoutes() now returns readonly ExtraRouteDefinition[] instead of an (app, deps) => void callback. The call site extraRoutes: createE2eSeedRoutes() in setupTestStack is unchanged, but any code that imported createE2eSeedRoutes() to invoke it directly against app (rather than passing it through extraRoutes) must instead treat the result as a route list, e.g. register each entry through the framework's ExtraRouteDefinition handling.
  -->

### Patch Changes

- Updated dependencies [6735981]
- Updated dependencies [6735981]
- Updated dependencies [4ae8163]
- Updated dependencies [6735981]
- Updated dependencies [6735981]
  - @cosmicdrift/kumiko-bundled-features@0.298.0
  - @cosmicdrift/kumiko-dev-server@0.298.0
  - @cosmicdrift/kumiko-framework@0.298.0

## 0.297.0

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.297.0
- @cosmicdrift/kumiko-framework@0.297.0
- @cosmicdrift/kumiko-dev-server@0.297.0

## 0.296.0

### Patch Changes

- Updated dependencies [bfa7536]
- Updated dependencies [cb6e8a4]
- Updated dependencies [bfa7536]
- Updated dependencies [42b0562]
- Updated dependencies [f042685]
- Updated dependencies [d8cdd8a]
- Updated dependencies [3c34575]
  - @cosmicdrift/kumiko-bundled-features@0.296.0
  - @cosmicdrift/kumiko-framework@0.296.0
  - @cosmicdrift/kumiko-dev-server@0.296.0

## 0.295.0

### Minor Changes

- 294caec: New package: test template for Kumiko apps

  seedTenant gives each test its own tenant (light by default, persist: true writes real rows through the dispatcher), setupAppTestStack mounts the bundled features and the entity projection tables, the preload subpaths (temporal, ci-log, scrub-env, env, real) replace the per-repo test-setup copies and scrub provider API keys, renderBunfig generates the bunfig variants, and kumiko-testing integration runs the integration files with the 15s budget and opt-in parallelism.

  The `./e2e` subpath is the Playwright core: defineAppE2eConfig fixes parallelism, retries, timeouts and workers centrally, the test fixture seeds a tenant per test through the token-gated `./e2e/seed-route` routes and logs the admin in, and the auth kit (loginViaApi, csrfFetch, createHttpApi, totpCode, waitForProjection) replaces the per-app copies. A SeedPart runs unchanged against the in-process stack and over HTTP.

  The screenshot runner (runScreenshots, runMatrix, pinEnglishLocale) moves in from the samples: `SCREENSHOT_DIR` is required with no default path, so a run can never overwrite the committed docs images, and `screenshotSpecsIgnore()` keeps screenshot specs out of every normal e2e run. Scenarios no longer take `settleMs`; the runner waits until no data request is in flight and the page layout stops changing.

  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: New kumiko-testing package with seedTenant, preloads, bunfig generator and integration runner
  -->

### Patch Changes

- @cosmicdrift/kumiko-framework@0.295.0
- @cosmicdrift/kumiko-bundled-features@0.295.0
- @cosmicdrift/kumiko-dev-server@0.295.0
