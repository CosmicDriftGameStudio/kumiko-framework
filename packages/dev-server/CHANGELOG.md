# @cosmicdrift/kumiko-dev-server

## 0.432.0

### Patch Changes

- 51f369b: `kumiko add feature` creates a feature whose list works.
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: The list of a feature made with `kumiko add feature` opens
  detail: The scaffold registered the entity without its handlers, so the new sidebar entry answered "Not found". It now uses r.crud, readable and writable for the role TenantAdmin.
  -->
- 20c4c0e: New apps start on Bun 1.5.0. The framework and its tests run on Bun 1.5.0, and its libraries are on their newest minor versions. An inbound mail whose HTML is nested deeper than 999 levels is stored without `bodyHtml`, text and original stay; the limit was 1000, where sanitize-html 2.19 now cuts a mail off without a report.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Scaffolded apps pin Bun 1.5.0
  detail: The framework builds and tests on Bun 1.5.0. Bun 1.4.5 stays the minimum for existing apps.
  migration: Optional. Raise BUN_VERSION in an existing deploy Dockerfile to 1.5.0 and bun-types to ^1.5.0 by hand. On Bun 1.5.0 a module mock ends with the test file that made it, and mocking a module again drops importers that are already loaded; move mocks shared by several test files into a preload.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: Managed workflows pin the infra reusables 3.8.0
  detail: The reusable workflows install and build with Bun 1.5.0.
  migration: After the bump run `kumiko sync-managed --write` and commit the result. Raise BUN_VERSION in the deploy Dockerfile and `bun-types` with it, so CI and image run the same Bun.
  -->
- 51f369b: `runDevApp` takes `auth.publicOrigin`, so an app with MCP OAuth sign-in starts with `bun dev`.
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: Apps with MCP sign-in start with bun dev
  detail: The mcp-server feature with oauth needs auth.publicOrigin, which only runProdApp accepted, so bun dev stopped with an error. runDevApp now takes the same option. Unsubscribe links in development use it too.
  -->
- 097fc11: Fixes found while following the guides in fresh apps.
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: An empty row at the end of a list no longer blocks saving
  detail: Tab in the last cell adds a row. Rows at the end with nothing typed in them are now dropped on save.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Invoice-like lists fit into the form without sideways scrolling
  detail: A screen form with a list wider than the default column widens to 896px, unless the screen sets layout.width or has a sidebar.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: A custom screen without a component says which file and key to add
  detail: The message names clientFeatures in src/client.tsx and, for a feature of your own, components in src/features/<name>/web/index.ts, keyed by the screen id.
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: fix
  title: Reading a table built inside a query factory no longer fails the check
  detail: A table built from a factory parameter in an app with r.crud or r.entity counts as an entity table. Reads pass, direct writes are findings.
  -->
  
  <!-- kumiko-changes
  feature: managed-pages
  type: fix
  title: A new page can be saved without a description or preview image
  detail: The form sent null for empty fields, which the create handler rejects. managedPagesClient now also brings the labels of the document editor.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: A new app has a user menu with sign-out in the header
  detail: The generated src/client.tsx renders UserMenu next to the assistant button.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: Style changes are picked up when the dev server runs without a terminal
  detail: The Tailwind watcher ended at once when stdin was closed, for example under a process manager or in CI, so changes to styles.css showed up only after a restart.
  -->
- aec85ed: `kumiko-dev` takes a server file as its first argument and refuses a flag there.
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: kumiko-dev refuses a flag in place of the server file
  detail: `kumiko-dev --eval=…` used to hand the flag to bun. It now prints the usage and exits with code 2. Flags for bun still go before the script (`bun --preload ./x.ts kumiko-dev src/server.ts`), flags for the server after the file.
  -->
- dc4aa07: The dev server reloads the page only after a file was saved. On Linux it also reacted to changed file permissions, so a page in a fresh codespace kept reloading.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: The dev page reloads only after a save
  detail: On Linux the file watcher also reports a changed owner or mode. For server code the dev server already ignored that; for client code every such file cost a rebuild and a page reload, in a fresh codespace for minutes. Now both need a save that was not seen before.
  -->
- 1dfd7b0: One open invite link per company: whoever opens it asks to join, an administrator lets them in.
  
  <!-- kumiko-changes
  feature: auth-join-link
  type: improvement
  title: Open invite link for a whole group
  detail: Mount `createAuthJoinLinkFeature({ hmacSecret })` next to auth-email-password with `invite` (from `@cosmicdrift/kumiko-bundled-features/auth-join-link`). Apps that mount tenant themselves also set `createTenantFeature({ joinLink: true })`. The app needs `anonymousAccess`. The public page `/join` takes a name and an email address; "let in" sends an ordinary invitation. Open requests are deleted after 30 days. The role rules of `invite` (`canAssignRole`, `additionalAssignableRoles`) apply to the link, and a server does not start with the feature but without `invite`. `join-request-admit` takes an optional `role` for this one person. The name from the request becomes the display name of the new account. Without the feature nothing changes.
  -->
  
  <!-- kumiko-changes
  feature: auth-email-password
  type: improvement
  title: Invitations without a password where the code login is on
  detail: With `"code"` in `loginMethods`, an invitation is accepted without setting a password, also next to `"password"`; a password that is sent along is still checked and stored, and one can be set later through "forgot password". The sign-in page follows the order of `loginMethods`: with `"code"` first the mailed code is the main way.
  -->
  
  <!-- kumiko-changes
  feature: tenant
  type: improvement
  title: Invitations can carry the invitee's name
  detail: `invite-create` takes an optional `name`, used as the display name when accepting creates the account. Invitations get a new column (`invitee_name`, personal data, same erasure and retention as the address), so existing apps run `kumiko schema generate` and apply the migration.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: No "New" button or form field the role would be refused
  detail: The client schema follows write handlers and `field.access`: "New" appears only for roles that may call the create handler, a field the role may not read or write is left out of forms, a readable but not writable one is read-only.
  -->
  
  <!-- kumiko-changes
  feature: tenant
  type: improvement
  title: Member names for roles without administrator rights
  detail: `additionalMemberDirectoryRoles` (on the tenant feature, `composeFeatures` and the run-app options) names roles that may resolve the members of their own tenant to id and display name. Nothing else is returned and the default is unchanged; the boot refuses anonymous and unknown roles. A member without a readable name shows as "—" instead of the raw id.
  -->
- dc4aa07: A dev start prints far fewer lines: unreachable nav entries share one line, and debug messages appear only when asked for.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: A dev start prints a short, English log
  detail: Nav entries that no workspace shows are listed in one line instead of one warning each; the returned boot warnings stay the same. Without a configured logger, debug messages reach the console only with LOG_LEVEL=debug or trace. runDevApp uses the fixed instance id "dev" unless KUMIKO_INSTANCE_ID is set, so restarts no longer leave orphaned cursors behind. The remaining German messages of the dev server and the bundle build, and the comments in scaffolded features, are English. kumiko-dev passes Bun flags such as --preload and --env-file on to the server process, and after an edit that breaks the server it waits for the next save instead of exiting.
  -->
- f618d02: A freshly scaffolded app registers the client plugin of every feature it mounts that ships screens needing one (user profile, data rights, sessions, delivery, compliance profiles, prompt store, audit). Without it `/profile` showed "not registered" errors instead of the password and e-mail forms. Existing apps add the missing plugins to `clientFeatures` in `src/client.tsx`.
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: A new app registers the client plugins its screens need
  detail: /profile and other bundled screens showed "not registered" in a freshly scaffolded app. Existing apps add the missing plugins (e.g. userProfileClient, sessionsClient) to clientFeatures in src/client.tsx.
  -->
- Updated dependencies [f618d02]
- Updated dependencies [8051594]
- Updated dependencies [9433779]
- Updated dependencies [20c4c0e]
- Updated dependencies [72ad680]
- Updated dependencies [0799865]
- Updated dependencies [8051594]
- Updated dependencies [c29d58e]
- Updated dependencies [dc4aa07]
- Updated dependencies [51f369b]
- Updated dependencies [51f369b]
- Updated dependencies [e8fddbf]
- Updated dependencies [f1cb54c]
- Updated dependencies [8e32c03]
- Updated dependencies [c29d58e]
- Updated dependencies [cdb251a]
- Updated dependencies [f618d02]
- Updated dependencies [f618d02]
- Updated dependencies [f618d02]
- Updated dependencies [ead5184]
- Updated dependencies [097fc11]
- Updated dependencies [1afe590]
- Updated dependencies [37861ff]
- Updated dependencies [d525583]
- Updated dependencies [a0b91e6]
- Updated dependencies [51f369b]
- Updated dependencies [dc4aa07]
- Updated dependencies [1dfd7b0]
- Updated dependencies [0799865]
- Updated dependencies [aec85ed]
- Updated dependencies [f618d02]
- Updated dependencies [8051594]
- Updated dependencies [8051594]
- Updated dependencies [ca7ff5a]
- Updated dependencies [8051594]
- Updated dependencies [395f852]
- Updated dependencies [cdb251a]
- Updated dependencies [dc4aa07]
- Updated dependencies [1dfd7b0]
- Updated dependencies [f618d02]
- Updated dependencies [c29d58e]
- Updated dependencies [8e32c03]
- Updated dependencies [a171880]
- Updated dependencies [dc4aa07]
- Updated dependencies [0799865]
- Updated dependencies [0799865]
- Updated dependencies [c29d58e]
- Updated dependencies [c29d58e]
- Updated dependencies [cdb251a]
- Updated dependencies [8051594]
- Updated dependencies [c29d58e]
- Updated dependencies [f618d02]
- Updated dependencies [c29d58e]
- Updated dependencies [c29d58e]
- Updated dependencies [865cec8]
  - @cosmicdrift/kumiko-bundled-features@0.432.0
  - @cosmicdrift/kumiko-renderer@0.432.0
  - @cosmicdrift/kumiko-types@0.432.0
  - @cosmicdrift/kumiko-server-runtime@0.432.0
  - @cosmicdrift/kumiko-framework@0.432.0
  - @cosmicdrift/kumiko-testing@0.432.0
  - @cosmicdrift/kumiko-guards@0.432.0
  - @cosmicdrift/kumiko-feature-ast@0.432.0

## 0.431.0

### Patch Changes

- 565cb98: A feature can check what only the running server has, above all credentials, with `r.startCheck`: every entrypoint and the dev server run it before they start, `validateBoot` and `kumiko check` do not.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Features check their credentials when the server starts
  detail: r.startCheck(fn) runs when a server process starts, with or without a job runner; a throw aborts the start. validateBoot, kumiko check and schema runs never call it, so they need no secrets. A test stack does not run it either.
  -->
- c740bc4: A new app records the version it was created with, so its first `kumiko-upgrade` lists every step since then.
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: A new app carries an upgrade marker from the start
  detail: The scaffold writes `.kumiko/upgrade-state.json`. Without it the first `kumiko-upgrade` after a version bump took the raised version as its start and reported nothing new. Apps created earlier run the upgrade once with `--from <version they were created with>`.
  -->
- a91c571: A new app gets a `.env` with fresh `JWT_SECRET` and `KUMIKO_SECRETS_MASTER_KEY_V1`, so it starts without editing a file. The generated `docker-compose.yml` waits for Postgres with `docker compose up -d --wait`.
  
  <!-- kumiko-changes
  feature: create-kumiko-app
  type: improvement
  title: A new app starts without editing a file
  detail: `bun create kumiko-app` writes a `.env` next to `.env.example`, readable only by its owner, with freshly generated `JWT_SECRET` and `KUMIKO_SECRETS_MASTER_KEY_V1`. The generated `docker-compose.yml` has a Postgres healthcheck, so `docker compose up -d --wait` returns once the database accepts connections.
  -->
- d9b3cca: Mails about an account now come in the operator's brand, and their footer says in one plain sentence why they come. `platformBrand` takes an optional https `logoUrl`, and `createRendererMailHtmlFeature` takes an optional `defaultAccentColor` for mails and mail pages whose brand stores no color. Notifications of kind `security` default to `sender: "platform"` unless their audience is `address`, in apps whose mail renderer has a `platformBrand` (apps without one keep the administration's look); templates a tenant overrode for such a mail no longer apply. In those apps the mails `lifecycle-mails` sends render as platform mails too (delivery, consent and unsubscribe unchanged). `composeRendererStack` takes `mailDefaultAccentColor`. Mails nobody can switch off now link the notification settings. The helpdesk contact form no longer requires a name; without one the request shows the email address.
  
  <!-- kumiko-changes
  feature: delivery
  type: improvement
  title: Account mails wear the operator brand and explain why they come
  detail: Set platformBrand.logoUrl and defaultAccentColor on the mail renderer. With a platformBrand, security notifications without a sender now render as platform mails; set sender "tenant" to keep the old look.
  -->
- a91c571: New apps include the AI assistant.
  
  <!-- kumiko-changes
  feature: create-kumiko-app
  type: improvement
  title: New apps come with the AI assistant in the header
  detail: `bun create kumiko-app my-app --yes` mounts ai-agent with the Anthropic and OpenAI-compatible providers, and `scaffoldApp` adds the packages, the header button, the chat window and the stylesheet whenever the features include `ai-agent`. `--blank` leaves it out. The generated `.env.example` now comments out `DEMO_ADMIN_PASSWORD`, so `bun run boot` passes on a fresh copy. The `user-data-rights/missing-hook` boot error names the `<name>UserDataFeature` companion convention.
  -->
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [ebc9ea7]
- Updated dependencies [d9b3cca]
- Updated dependencies [7b8e1b2]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [c6d4c3e]
- Updated dependencies [d9b3cca]
- Updated dependencies [c6d4c3e]
- Updated dependencies [e5e8cff]
- Updated dependencies [e7f1751]
- Updated dependencies [38cdf97]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [cb2607b]
- Updated dependencies [c6d4c3e]
- Updated dependencies [80c75c0]
- Updated dependencies [565cb98]
- Updated dependencies [565cb98]
- Updated dependencies [65a8ea5]
- Updated dependencies [e5e8cff]
- Updated dependencies [e7f1751]
- Updated dependencies [838379e]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [c28f1db]
- Updated dependencies [4da962c]
- Updated dependencies [0c9a406]
- Updated dependencies [813398d]
- Updated dependencies [e791d30]
- Updated dependencies [a91c571]
- Updated dependencies [e7f1751]
- Updated dependencies [87b46ca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [e5e8cff]
- Updated dependencies [d9b3cca]
- Updated dependencies [4b79d43]
- Updated dependencies [838379e]
- Updated dependencies [d9b3cca]
- Updated dependencies [bea9de4]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [968422d]
- Updated dependencies [e7f1751]
- Updated dependencies [bf9bc78]
- Updated dependencies [598175c]
- Updated dependencies [e5e8cff]
- Updated dependencies [f25c642]
- Updated dependencies [40aaf41]
- Updated dependencies [a91c571]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [e33c839]
- Updated dependencies [4d948bf]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [565cb98]
- Updated dependencies [d03a358]
- Updated dependencies [98b8aa7]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [17c5fe6]
- Updated dependencies [d9b3cca]
- Updated dependencies [d9b3cca]
- Updated dependencies [60cf333]
- Updated dependencies [27202bb]
- Updated dependencies [c6d4c3e]
  - @cosmicdrift/kumiko-types@0.431.0
  - @cosmicdrift/kumiko-framework@0.431.0
  - @cosmicdrift/kumiko-renderer@0.431.0
  - @cosmicdrift/kumiko-server-runtime@0.431.0
  - @cosmicdrift/kumiko-bundled-features@0.431.0
  - @cosmicdrift/kumiko-testing@0.431.0
  - @cosmicdrift/kumiko-feature-ast@0.431.0
  - @cosmicdrift/kumiko-guards@0.431.0

## 0.430.0

### Minor Changes

- c7a62af: Unused core and server settings are gone; their defaults are now fixed, so behaviour stays the same.
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Event dispatcher, projection rebuild and batched delete have fixed limits
  detail: A dead consumer is retried 5 minutes after its last write, at most 3 times. A rebuild waits at most 5 seconds for the table lock. deleteManyBatched always runs until no matching row is left.
  affects: rearmCooldownMs, maxRearmCount, fenceLockTimeoutMs, onMetrics, maxBatches
  migration: `eventDispatcher.rearmCooldownMs` and `eventDispatcher.maxRearmCount`: remove the options. `fenceLockTimeoutMs` on rebuildProjection: remove the option. `onMetrics` on both rebuild functions: remove it and use the returned RebuildResult. `maxBatches` on deleteManyBatched: remove the option.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: The MFA routes answer with the status of the handler's error
  affects: mfaVerifyErrorStatusMap, mfaPreauthEnableStartErrorStatusMap, mfaPreauthConfirmErrorStatusMap
  migration: Remove the three options. A handler of your own that needs another status returns an error with that httpStatus. `loginErrorStatusMap` is unchanged.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Unique names, the console provider and the cache sync bus have fewer options
  detail: generateUniqueName tries 3 plain names, then names with a 3 character suffix, 20 attempts in total. The console provider always prints the whole span tree when the root span ends. Every cache sync bus creates its own origin id.
  affects: maxCleanAttempts, suffixLength, maxTotalAttempts, bufferUntilRoot, originId
  migration: Remove the options `maxCleanAttempts`, `suffixLength` and `maxTotalAttempts` of generateUniqueName, `bufferUntilRoot` of createConsoleProvider and `originId` of createCacheSyncBusOverSignal.
  -->
  
  <!-- kumiko-changes
  feature: types
  type: breaking
  title: Type fields that nothing read are gone
  affects: extendSearch, uiExtension, UiExtensionDef, sampling, SamplingConfig, baggage, filterIds, contentLength
  migration: Remove `extendSearch` and `uiExtension` from r.extendsRegistrar, `sampling` from the observability options, `baggage` from a SerializedTraceContext, `filterIds` from CursorQueryOptions and `contentLength` from WriteStreamOptions. None of them had an effect.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: breaking
  title: Server bundle and few-shot corpus use fixed externals and scan folders
  affects: extraBuildOnlyExternals, scanRoots
  migration: `extraBuildOnlyExternals` on buildServerBundle: remove the option, or use `extraRuntimeExternals` for a package that must stay out of the bundle. `scanRoots` on buildFewShotCorpus: remove the option.
  -->
  
  <!-- kumiko-changes
  feature: feature-ast
  type: breaking
  title: Unused fields of the codemod helpers and the entity-ref form field are gone
  affects: extraFileNames, extraSkippedDirNames, handlerLine, allowQualified
  migration: Remove `extraFileNames` from a CodemodCliConfig, `extraSkippedDirNames` from collectSourceFiles, `handlerLine` from FileAnalysis and `allowQualified` from an entity-ref field.
  -->

### Patch Changes

- 6c5ad28: A native app can stay signed in for the whole session without the password, until the session ends after 30 days or is signed out, revoked or invalidated by a password change.
  
  <!-- kumiko-changes
  feature: sessions
  type: breaking
  title: Native apps renew their token with a device secret
  detail: `POST /api/auth/session/device` (bearer token only, a sign-in from the last five minutes, a live session) answers `{ isSuccess: true, deviceSecret, expiresAt }` once per session; a second call gets 409 `device_secret_exists`, a cookie session 403 `bearer_transport_required`, an older sign-in 422 `fresh_sign_in_required`. `POST /api/auth/session/renew` takes `{ sessionId, deviceSecret }` without a token and answers `{ isSuccess: true, token, deviceSecret, user: { id, tenantId, roles } }` with a token for the same session, with fresh roles and the original sign-in time, so a renewal never counts as a fresh sign-in. Every renewal rotates the secret; the previous one stays valid until the new one has been used, so a lost response does not lock the app out. A secret that was already replaced and comes back ends the session. A renewal also runs the second-factor gate: if a required factor is not set up, it is refused and the next sign-in leads through the setup; an enrolled person is not asked again, and a passkey sign-in counts as both factors. Any rejection is 401 `device_session_invalid`. The session's 30-day end is never extended, no cookie is set, and only a SHA-256 of the secret is stored. The renew route shares the login rate limit per client IP unless `auth.sessionRenewRateLimit` is set. Apps with the sessions feature get both routes without configuration; `SessionStore`, `AuthRoutesConfig` and `SessionCallbacks` gained `deviceSecretIssuer` and `sessionRenewer`.
  affects: SessionCallbacks, MfaStatusChecker, mfaStatusChecker, createSessionCallbacks
  migration: Apps that mount sessions run `kumiko-schema generate` and ship the migration that adds the nullable columns `device_secret_family_hash`, `device_secret_hash`, `device_secret_previous_hash`, `signed_in_at` and `sign_in_method` to `store_user_sessions`. Code that builds a `SessionCallbacks` object by hand adds the two new callbacks. `mfaStatusChecker` and `MfaStatusChecker` take all six arguments now, `signInMethod` as `SignInMethod | undefined` and `purpose` as `"sign-in"` or `"session-renewal"`; an own wrapper passes both through, otherwise it no longer typechecks. If `purpose` got lost, an enrolled person cannot renew, and with the e-mail factor every renewal sends a code.
  -->
- be2a33a: The guards share one search per file and node kind, and the dev server's event dispatcher polls once a second.
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: Guard runs need less CPU time, and the dev server stops polling for events every 50 ms
  detail: The guards asked ts-morph for the same node kinds over the same files again and again (call expressions in 37 places); the answer is now kept per file, and the access-log guard skips files that name neither the table nor its definition. Findings are unchanged. The dev server's event dispatcher is woken by NOTIFY and polls every second as a safety net, as in production, instead of every 50 ms.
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
- 4266566: The managed CI workflows use the infra reusables `reusables-v3.3.1`: the secret scan runs on the small runner lane, the test job checks out without old file contents, the browser and integration jobs check out without `docs/screenshots`, and the image build no longer writes a layer cache unless the app sets `kumiko.deploy.buildLayerCache: true`.
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: Managed CI uses infra reusables 3.3.1, image layer cache is opt-in
  detail: The secret scan runs on the small runner lane, the test job checks out without old file contents, the browser and integration jobs check out without docs/screenshots, and the image build no longer writes a layer cache by default.
  migration: After the bump run `kumiko sync-managed --write` and commit the result. If your image build benefits from the layer cache (e.g. the Dockerfile installs before copying the sources), set `"buildLayerCache": true` under `kumiko.deploy` in package.json before syncing. If you pin your own `kumiko.deploy.infraRef`, that setting needs `reusables-v3.3.0` or later, otherwise the workflow file is invalid.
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
- bd38d90: Sort string arrays with an explicit code-point comparator (`compareByCodepoint`, now shared from `@cosmicdrift/kumiko-types/compare-by-codepoint`), and bound two regex matches (search hint trimming, login email check).
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: One locale-independent string comparator for every sort
  detail: `compareByCodepoint` now lives in `@cosmicdrift/kumiko-types/compare-by-codepoint` (re-exported from `@cosmicdrift/kumiko-framework/utils`) and replaces the default comparator and private copies; order is unchanged. Email plausibility checks reject input over 254 characters before matching.
  -->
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
- b0849f0: The unit and DOM tests of five folders share one stage per folder. The packages themselves are unchanged.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Unit tests of five framework folders share one stage each
  detail: Only the framework's own tests in the database layer, server runtime, dev server, web primitives and web widgets are shorter and sorted by topic. Published code and types are unchanged.
  migration: None.
  -->
- Updated dependencies [6806e5e]
- Updated dependencies [f3f62b0]
- Updated dependencies [facdca5]
- Updated dependencies [04c42b0]
- Updated dependencies [db591c5]
- Updated dependencies [355c358]
- Updated dependencies [6ba812b]
- Updated dependencies [dd2d8cc]
- Updated dependencies [27262a2]
- Updated dependencies [2ead751]
- Updated dependencies [d14316f]
- Updated dependencies [162af6d]
- Updated dependencies [c7a62af]
- Updated dependencies [34a2e7d]
- Updated dependencies [c92c72b]
- Updated dependencies [355c358]
- Updated dependencies [c467101]
- Updated dependencies [14e4a79]
- Updated dependencies [30b0a1e]
- Updated dependencies [04b0add]
- Updated dependencies [d14316f]
- Updated dependencies [8d1f9c6]
- Updated dependencies [511aaef]
- Updated dependencies [a4cc21b]
- Updated dependencies [14e4a79]
- Updated dependencies [65d77b8]
- Updated dependencies [2f4ccc0]
- Updated dependencies [30b0a1e]
- Updated dependencies [30b0a1e]
- Updated dependencies [6630193]
- Updated dependencies [511aaef]
- Updated dependencies [511aaef]
- Updated dependencies [f36f8b6]
- Updated dependencies [2811b0a]
- Updated dependencies [4847d8e]
- Updated dependencies [6c5ad28]
- Updated dependencies [12805fb]
- Updated dependencies [593933f]
- Updated dependencies [c79b951]
- Updated dependencies [f49c299]
- Updated dependencies [30b0a1e]
- Updated dependencies [26ae8a2]
- Updated dependencies [ffa43f4]
- Updated dependencies [161758b]
- Updated dependencies [1d6ab19]
- Updated dependencies [9f8f749]
- Updated dependencies [e57a841]
- Updated dependencies [b7405ec]
- Updated dependencies [b51369c]
- Updated dependencies [3682433]
- Updated dependencies [3e4a529]
- Updated dependencies [be2a33a]
- Updated dependencies [47b30fb]
- Updated dependencies [f068f72]
- Updated dependencies [df52433]
- Updated dependencies [162af6d]
- Updated dependencies [48948de]
- Updated dependencies [08d6eae]
- Updated dependencies [f6ec743]
- Updated dependencies [373c29e]
- Updated dependencies [3611e98]
- Updated dependencies [fd2be35]
- Updated dependencies [4178b8e]
- Updated dependencies [30db466]
- Updated dependencies [12805fb]
- Updated dependencies [162af6d]
- Updated dependencies [fdf3aaa]
- Updated dependencies [355c358]
- Updated dependencies [247c8c7]
- Updated dependencies [0aadb06]
- Updated dependencies [047506b]
- Updated dependencies [3a06e7c]
- Updated dependencies [50aa2c2]
- Updated dependencies [8b8346c]
- Updated dependencies [57ec943]
- Updated dependencies [8d1f9c6]
- Updated dependencies [14e4a79]
- Updated dependencies [20977d4]
- Updated dependencies [61653bc]
- Updated dependencies [2b402bc]
- Updated dependencies [0799600]
- Updated dependencies [7d0b76d]
- Updated dependencies [a4ab242]
- Updated dependencies [2dd809a]
- Updated dependencies [30b0a1e]
- Updated dependencies [05177ad]
- Updated dependencies [d14316f]
- Updated dependencies [35d1f03]
- Updated dependencies [30b0a1e]
- Updated dependencies [71916b0]
- Updated dependencies [5c0ca7b]
- Updated dependencies [6c5ad28]
- Updated dependencies [48948de]
- Updated dependencies [94ecf12]
- Updated dependencies [55a72f9]
- Updated dependencies [48948de]
- Updated dependencies [6c5ad28]
- Updated dependencies [5c0ca7b]
- Updated dependencies [217a4ca]
- Updated dependencies [24736a3]
- Updated dependencies [48948de]
- Updated dependencies [f3f62b0]
- Updated dependencies [3611e98]
- Updated dependencies [11aae1e]
- Updated dependencies [3611e98]
- Updated dependencies [3611e98]
- Updated dependencies [d1ca1ea]
- Updated dependencies [3611e98]
- Updated dependencies [55a72f9]
- Updated dependencies [2ead751]
- Updated dependencies [6c5ad28]
- Updated dependencies [30b0a1e]
- Updated dependencies [30b0a1e]
- Updated dependencies [6c5ad28]
- Updated dependencies [29fd9b0]
- Updated dependencies [1b09d0a]
- Updated dependencies [48948de]
- Updated dependencies [30b0a1e]
- Updated dependencies [71916b0]
- Updated dependencies [c5fda28]
- Updated dependencies [f3f62b0]
- Updated dependencies [3611e98]
- Updated dependencies [2ead751]
- Updated dependencies [57f6199]
- Updated dependencies [1b09d0a]
- Updated dependencies [3611e98]
- Updated dependencies [805d5b8]
- Updated dependencies [2165314]
- Updated dependencies [2165314]
- Updated dependencies [2165314]
- Updated dependencies [2165314]
- Updated dependencies [2165314]
- Updated dependencies [2165314]
- Updated dependencies [20977d4]
- Updated dependencies [14e4a79]
- Updated dependencies [48948de]
- Updated dependencies [4bb41b9]
- Updated dependencies [bf1becc]
- Updated dependencies [d14316f]
- Updated dependencies [00a7475]
- Updated dependencies [27262a2]
- Updated dependencies [48948de]
- Updated dependencies [bf2919e]
- Updated dependencies [48948de]
- Updated dependencies [7fdfc87]
- Updated dependencies [bf1becc]
- Updated dependencies [bf1becc]
- Updated dependencies [bf1becc]
- Updated dependencies [4ae6f97]
- Updated dependencies [bf1becc]
- Updated dependencies [bf1becc]
- Updated dependencies [bf1becc]
- Updated dependencies [3860f06]
- Updated dependencies [4c02bd1]
- Updated dependencies [355c358]
- Updated dependencies [0e9b6a7]
- Updated dependencies [6f5f597]
- Updated dependencies [34231e8]
- Updated dependencies [886f944]
- Updated dependencies [30b0a1e]
- Updated dependencies [5626c68]
- Updated dependencies [4ceb853]
- Updated dependencies [4ceb853]
- Updated dependencies [4ceb853]
- Updated dependencies [4ceb853]
- Updated dependencies [4ceb853]
- Updated dependencies [4ceb853]
- Updated dependencies [78a746c]
- Updated dependencies [78a746c]
- Updated dependencies [78a746c]
- Updated dependencies [78a746c]
- Updated dependencies [dc09dee]
- Updated dependencies [5333816]
- Updated dependencies [10c298e]
- Updated dependencies [c6416e0]
- Updated dependencies [e43322a]
- Updated dependencies [b19a833]
- Updated dependencies [70abccb]
- Updated dependencies [75675c5]
- Updated dependencies [6adea3b]
- Updated dependencies [2af3cc9]
- Updated dependencies [b394104]
- Updated dependencies [08a1b86]
- Updated dependencies [5d0ab00]
- Updated dependencies [b624a87]
- Updated dependencies [3888005]
- Updated dependencies [5bdefda]
- Updated dependencies [6c40854]
- Updated dependencies [b7b577c]
- Updated dependencies [6aea26f]
- Updated dependencies [30b0a1e]
- Updated dependencies [bd38d90]
- Updated dependencies [4feca80]
- Updated dependencies [b3d9f1f]
- Updated dependencies [119d022]
- Updated dependencies [d14316f]
- Updated dependencies [27262a2]
- Updated dependencies [2811b0a]
- Updated dependencies [c79b951]
- Updated dependencies [f242aea]
- Updated dependencies [1a4d85c]
- Updated dependencies [f3b5a87]
- Updated dependencies [76ccf1d]
- Updated dependencies [2eb44a4]
- Updated dependencies [3860f06]
- Updated dependencies [88b4241]
- Updated dependencies [e1735c8]
- Updated dependencies [1572ac9]
- Updated dependencies [d1800e3]
- Updated dependencies [3ac7d07]
- Updated dependencies [b23941a]
- Updated dependencies [6569592]
- Updated dependencies [cf52991]
- Updated dependencies [34a2e7d]
- Updated dependencies [ad7ee5a]
- Updated dependencies [a590a62]
- Updated dependencies [84e77de]
- Updated dependencies [27262a2]
- Updated dependencies [30b0a1e]
- Updated dependencies [e04deb8]
- Updated dependencies [25ea673]
- Updated dependencies [9b675d1]
- Updated dependencies [b0849f0]
- Updated dependencies [f4a8cba]
- Updated dependencies [1420b01]
- Updated dependencies [8e927c2]
- Updated dependencies [1d6ab19]
- Updated dependencies [4266566]
- Updated dependencies [c29f159]
- Updated dependencies [04c42b0]
- Updated dependencies [0782ed1]
- Updated dependencies [c9eacf1]
- Updated dependencies [5404e3f]
  - @cosmicdrift/kumiko-bundled-features@0.430.0
  - @cosmicdrift/kumiko-renderer@0.430.0
  - @cosmicdrift/kumiko-framework@0.430.0
  - @cosmicdrift/kumiko-server-runtime@0.430.0
  - @cosmicdrift/kumiko-guards@0.430.0
  - @cosmicdrift/kumiko-types@0.430.0
  - @cosmicdrift/kumiko-feature-ast@0.430.0
  - @cosmicdrift/kumiko-testing@0.430.0

## 0.429.0

### Patch Changes

- d508d24: `createAuthEmailPasswordFeature({ loginLink })`, or `auth: { loginLink }` in `runProdApp` and `runDevApp`, lets an app issue passwordless sign-in links for accounts it created itself.
  
  The system-only `issue-login-link` returns a finished URL and sends no mail, so the app delivers it through its own provider. `login-with-link` (through `POST /api/auth/session-exchange`, method `login-link`) signs in once and until expiry with the same cookies as a password login; unknown, used, expired and blocked cases all fail as `invalid_login_link`. `request-login-link` (`POST /api/auth/request-login-link`) mails a fresh link and answers the same for every address. The server wires the request route, the exchange method and the 422 itself from the option; the app passes nothing else. Next to auth-mfa the link boots and runs the `mfaStatusChecker`: an account with a second factor due gets no session and the same `invalid_login_link`. The default auth pages route `/login/link` to a screen that shows a sign-in button, redeems the link only on that click (mail scanners that open the page cannot burn it) and falls back to a request form.
  
  <!-- kumiko-changes
  feature: auth-email-password
  type: improvement
  title: Passwordless sign-in links for accounts the app created
  detail: With the `loginLink` option (`auth: { loginLink }` in `runProdApp` and `runDevApp`) an app issues a one-time link per account (`issue-login-link`, system only, no mail) and sends it itself; the recipient is signed in on click and lands on the configured path. An expired link leads to a form that mails a new one without revealing whether the address exists.
  migration: None.
  -->
  
  <!-- kumiko-changes
  feature: auth-email-password
  type: breaking
  title: AuthPaths has a loginLink entry
  detail: `AuthPaths` and `DEFAULT_AUTH_PATHS` carry the page of the sign-in link, `loginLink`, default `/login/link`. A hand-written object typed as `AuthPaths` no longer compiles without it, whether the app uses the `loginLink` option or not.
  affects: AuthPaths, DEFAULT_AUTH_PATHS
  migration: Build the paths with `makeAuthPaths({ ... })`, or add `loginLink` to your own object. An app that lists its public paths itself (an ingress or app-paths file) adds `/login/link`.
  -->
- f7c390b: A new app boots about 20 % faster because the boot path no longer loads the payment provider clients it does not use.
  
  <!-- kumiko-changes
  feature: server-runtime
  type: breaking
  title: resolveBillingOption is imported from its own path
  detail: The boot options of `runProdApp` import only the narrow constants and env schemas of billing-foundation, subscription-stripe and subscription-paddle, and load the billing wiring only when `billing` is set. `resolveBillingOption` is no longer exported from the package index of `@cosmicdrift/kumiko-server-runtime`, because that export pulled the Stripe SDK and the provider features into every boot. The type `BillingBootOption` stays in the index. New narrow exports in bundled-features: `billing-foundation/web/constants`, `subscription-stripe/constants`, `subscription-stripe/env` and `subscription-paddle/constants`.
  affects: resolveBillingOption
  migration: Tests that mount the billing wiring import `resolveBillingOption` from `@cosmicdrift/kumiko-server-runtime/boot-options/billing` instead of `@cosmicdrift/kumiko-server-runtime`.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: composeSecurityStack has its own import path
  detail: `composeSecurityStack` and `withBootRequires` live in `@cosmicdrift/kumiko-dev-server/compose-security-stack`, so an app that mounts only the security baseline does not load every other preset (Mollie client, billing, user data rights). `compose-stacks` re-exports `composeSecurityStack` and `SecurityStackOptions`; `withBootRequires` is new public API on the narrow path. Apps created with `bun create kumiko-app` import the new path; a cold dry-run boot of the default scaffold went from about 740 ms to about 600 ms on a developer machine.
  migration: None. Existing apps can switch the import of `composeSecurityStack` to `@cosmicdrift/kumiko-dev-server/compose-security-stack` to get the faster boot.
  -->
- b31e7ae: Every token call over MCP is in the access log; admins can revoke all tokens of a tenant.
  
  Tokens manage and read no tokens: every write handler of personal-access-tokens, the token list and the token access log refuse a token session (api or mcp) with 403 `token_session_manages_tokens`, whatever the scope. MCP results drop every personal-data field of the app (`pii`, `userOwned`, `tenantOwned`, `recordOwned`) at any depth, and the catalog offers no find tool or filter on them. The daily MCP row budget is a Redis reservation per call, so it is never exceeded, not even by parallel calls or several pods. A read result above the reservation and the remaining budget is the tool error `budget_exceeded`; a write that already committed is never turned into an error and returns only `id` and `version`.
  
  Admins revoke a single token with the row action "Revoke" (`personal-access-tokens:write:admin-revoke`, own tenant only) and find a token in the access screen by name or prefix, also among hundreds of tokens (the token list pages with `cursor`/`nextCursor` and takes `search` and `ids`). Derived fields computed from personal data are cut from MCP results, and an Idempotency-Key only replays an identical tool call. The token access query pages with `cursor` and `nextCursor`. The access log query refuses token sessions too. Token alerts go to the roles of `access.admin`, one message per token and incident hour. The token resolver checks the feature like the dispatcher does, including the trial gate, and stamps `lastUsedAt` for api tokens as well.
  
  A member may hold at most `mcpTokensPerUser` active MCP tokens (system config, default 5, 1 to 50), because it bounds the number of credentials; the daily row budget counts per user over all tokens, so revoking and re-creating a token brings no new budget, and count and insert of a new token run under one lock per user; creating one over the cap is refused with 422 `mcp_token_limit_reached`. The list search of an MCP tool is dropped when a searchable reference label or a searchable child field is personal data, and the manifest locale is limited to the locales the app has translations for.
  
  MCP list tools and `/api/query` read incrementally with `changedSince` (an ISO timestamp with offset, otherwise 400), oldest change first, paged by `cursor` until `nextCursor` is null. Own query handlers are MCP tools only when the app lists them in the `queryAllowlist` option of `mcp-server`; a non-integer `limit` is an invalid tool call.
  
  The production server (`runProdApp`) and the dev server pass `redis`, the effective-features resolver and the token audit to the token verifier, and the audit feature logs refused `/api/*` token calls.
  
  <!-- kumiko-changes
  feature: personal-access-tokens
  type: improvement
  title: Token audit, admin revoke, row budget and tenant-lifecycle cleanup
  detail: Every token call over MCP is in the access log; admins see which token read what, revoke all tokens of a tenant, and tokens get a max lifetime and a daily row budget. Destruction requests revoke tokens; tenant destroy deletes them. MCP tokens are issued with their own kind and prefix (`kmcp_`).
  -->
  
  <!-- kumiko-changes
  feature: personal-access-tokens
  type: breaking
  title: Token sessions no longer manage or read tokens
  detail: Every write handler of personal-access-tokens, the token lists (`mine`, `admin-list`) and the token access log refuse a token session (api or mcp) with 403 `token_session_manages_tokens`, whatever the scope. A script or agent that created, listed or revoked tokens with a token now gets this error.
  migration: Create, list and revoke tokens with a user session (login), not with a token. Automation that managed tokens with a token needs a user session for these calls; the token's own scopes cannot lift the refusal.
  affects: personal-access-tokens, audit
  -->
  
  <!-- kumiko-changes
  feature: auth-foundation
  type: breaking
  title: Credential revokers receive the registry
  detail: `CredentialRevoker.revokeAllForUser` gets `registry` in its options (`{ keepSessionId, registry }`), and `revokeAllUserCredentials` takes a full `Registry` instead of `Pick<Registry, "getExtensionUsages">`. The personal-access-tokens revoker needs it to append its revoke event through the event pipeline. `revokeAllPatTokensForUser` and `revokeAllPatTokensForTenant` take the registry as first parameter.
  migration: A custom `credentialRevoker` implementation reads `registry` from the third argument if it needs it; ignoring it stays valid. Callers of `revokeAllUserCredentials` pass the full registry (`ctx.registry` in a handler, `stack.registry` in tests); tests that fake the registry build it from `createRegistry([])` and override `getExtensionUsages`. Callers of `revokeAllPatTokensForUser` or `revokeAllPatTokensForTenant` pass the registry first.
  affects: CredentialRevoker, revokeAllUserCredentials, revokeAllPatTokensForUser
  -->
- 5bae4b6: Retention anonymize and expired blockDelete now also destroy the key of the anonymized row, and `composeAuthStack` passes sessions options through.
  
  <!-- kumiko-changes
  feature: data-retention
  type: fix
  title: retention anonymize destroys the record key of the anonymized row
  detail: After the anonymize update the cleanup sweeps the row's blind indexes and, as the last step of the same sub-transaction, erases its own `record:<entity>:<id>` key, so old events of the row no longer yield the personal text. Snapshots of the row are deleted too. User keys (also the one of `personal: "self"`) and tenant keys stay. Only fields that still differ from the target are written, and a failing row no longer stops the tenant run. The replacement value sits under the destroyed key and reads back as `[[erased]]` (only `() => null` survives). Known gap: a row without a pending update, for example a field already empty when the period ends, keeps its key. If a record-keyed field of the row has no `anonymize` function the key stays and `skipped` reports `record_key_field_without_anonymize` for the entity.
  -->
  
  <!-- kumiko-changes
  feature: sessions
  type: improvement
  title: composeAuthStack and composeIdentityStack accept sessions options
  detail: `sessions` takes `boolean | SessionsFeatureOptions`, so `composeAuthStack({ sessions: { adminAccess: "systemAdmin" } })` narrows the team session list to SystemAdmin while the own sessions and the account-security screens stay open. `true` and the default behave as before.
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
- Updated dependencies [3dd0ed4]
- Updated dependencies [b31e7ae]
- Updated dependencies [d508d24]
- Updated dependencies [1ef229e]
- Updated dependencies [fb2a00c]
- Updated dependencies [13d294f]
- Updated dependencies [fbfeef3]
- Updated dependencies [f7c390b]
- Updated dependencies [ab16add]
- Updated dependencies [6d9505a]
- Updated dependencies [b3d1644]
- Updated dependencies [ab16add]
- Updated dependencies [7eae4ea]
- Updated dependencies [b3d1644]
- Updated dependencies [b31e7ae]
- Updated dependencies [b31e7ae]
- Updated dependencies [835bb98]
- Updated dependencies [f94b4a5]
- Updated dependencies [dbbc5bc]
- Updated dependencies [171f309]
- Updated dependencies [b31e7ae]
- Updated dependencies [13d294f]
- Updated dependencies [97784f1]
- Updated dependencies [ab16add]
- Updated dependencies [7dcbcb7]
- Updated dependencies [5bae4b6]
- Updated dependencies [93fa598]
- Updated dependencies [b8e9686]
- Updated dependencies [b3d1644]
- Updated dependencies [ab16add]
- Updated dependencies [ab16add]
- Updated dependencies [13d294f]
- Updated dependencies [b31e7ae]
  - @cosmicdrift/kumiko-bundled-features@0.429.0
  - @cosmicdrift/kumiko-framework@0.429.0
  - @cosmicdrift/kumiko-server-runtime@0.429.0
  - @cosmicdrift/kumiko-types@0.429.0
  - @cosmicdrift/kumiko-renderer@0.429.0
  - @cosmicdrift/kumiko-guards@0.429.0
  - @cosmicdrift/kumiko-testing@0.429.0
  - @cosmicdrift/kumiko-feature-ast@0.429.0

## 0.428.0

### Minor Changes

- a5bfa04: Apps below another git root no longer need a `prepare` script, scaffolded apps require Bun 1.4.5, and the server bundle error names the pin sources that are missing.
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: Monorepo subfolder apps need no prepare script and the pin error names the missing sources
  detail: `checkAppScripts` takes `atGitRoot` and does not require `prepare` below another git root, where `.husky` is not managed; `isAppAtGitRoot` is exported next to it. Scaffolded apps declare `engines.bun >=1.4.5`. A failed server build names only the pin sources that are not installed.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: breaking
  title: The server bundle build fails for a runtime dependency without a version pin (since 0.427.0)
  detail: A runtime dependency no source pins used to get the range "*"; since 0.427.0 the build stops and names every package without a pin, which that release listed only as a fix. The pin sources are the installed @cosmicdrift/kumiko-framework and @cosmicdrift/kumiko-bundled-features and the app's package.json. sharp and @node-rs/argon2 are always runtime externals and only bundled-features pins them, so an app without @cosmicdrift/kumiko-bundled-features fails even when it imports neither. A package named in `kumiko.extraRuntimeExternals` that the app lists only transitively or in devDependencies fails the same way.
  migration: Declare every package the build names in `dependencies` of the app's package.json, including each package of `kumiko.extraRuntimeExternals`, and add sharp and @node-rs/argon2 if the app does not depend on @cosmicdrift/kumiko-bundled-features.
  affects: all
  -->

### Patch Changes

- cb3344d: App CI skips integration and e2e for docs-only pull requests. The managed ci.yml gains a `changes` job; `kumiko sync-managed --write` picks it up, and the required checks keep reporting.
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: App CI skips integration and e2e for docs-only pull requests
  detail: Managed ci.yml gains a `changes` job that passes `docs-only` to the infra reusables (reusables-v3.2.0). Run `kumiko sync-managed --write` to pick it up; required checks keep reporting.
  -->
- 2679df6: Auth routes for the new sign-in ways: `POST /api/auth/request-login-code`, `/api/auth/login-with-code` and `/api/auth/passkey/login-options` + `/login-verify`, mounted when the matching handlers are registered.
  
  <!-- kumiko-changes
  feature: auth-email-password
  type: improvement
  title: Sign-in routes for code and passkey login
  detail: createAuthRoutes takes loginCode and passkey, and every sign-in route answers through one shared outcome helper (session cookie, MFA challenge or MFA setup). runProdApp and runDevApp mount the routes from the registered handlers, so loginMethods is chosen once, on the auth-email-password feature or in the auth block that builds it. Passkey sign-in no longer goes through session-exchange, which still refuses to run next to auth-mfa. loginMethods with "code" next to the auth-mfa e-mail factor fails the boot.
  -->
- 2679df6: Passkey management in the account dashboard, and composeAuthStack hands auth-mfa to account-security.
  
  <!-- kumiko-changes
  feature: auth-passkey
  type: improvement
  title: Manage passkeys in account-security
  detail: Pass authPasskey (the mounted auth-passkey feature) to createAccountSecurityFeature to show a list of your passkeys with rename and delete, plus an add button; add authPasskeyClient() from ./auth-passkey/web to your client features. composeAuthStack now passes the auth-mfa feature to account-security itself, so the MFA panels follow its factors without a second option. Passkey sign-in checks the user's roles as a string array.
  -->
- bf811d2: Dependency updates (non-major) and Biome 2.6.10 in the app scaffold and presets.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Non-major dependency updates
  detail: Patch and minor updates of the runtime and dev dependencies. New apps are scaffolded with Biome 2.6.10, and the Biome presets point at the 2.6.10 schema.
  -->
- d48ec23: The boot rule file-storage/provider-env-missing accepts a provider chosen through appOverrides, not only the FILE_STORAGE_PROVIDER environment variable.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Boot accepts a file provider set through appOverrides
  detail: An app that selects its file provider with appOverrides for file-foundation:config:provider no longer aborts boot with file-storage/provider-env-missing. A non-empty override counts like the env variable; with neither, the rule still rejects.
  -->
- 4d88fe6: The create-kumiko-app scaffold wires /metrics to PROMETHEUS_METRICS_TOKEN.
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: Scaffolded apps enable /metrics when PROMETHEUS_METRICS_TOKEN is set
  detail: bin/main.ts of both starters now passes resolveObservabilityWiring(PROMETHEUS_METRICS_TOKEN) to runProdApp and bin/env-schema.ts declares the variable. Before, setting the token had no effect and prod boots only logged the missing-token warning. .env.example documents the variable. Apps scaffolded earlier add two things by hand: in bin/env-schema.ts extend the env schema with prometheusMetricsEnvSchema (blank starter: `extend: prometheusMetricsEnvSchema`, demo starter: `...prometheusMetricsEnvSchema.shape`), and in bin/main.ts spread ...resolveObservabilityWiring(process.env["PROMETHEUS_METRICS_TOKEN"]) into the runProdApp options after ...kmsWiring (both imported from @cosmicdrift/kumiko-framework/observability).
  -->
- c1d3342: kumiko-upgrade no longer marks the Migration-DML Guard entry as not applicable for apps the guard fails.
  
  <!-- kumiko-changes
  feature: guards
  type: fix
  title: kumiko-upgrade decides the Migration-DML Guard entry with the guard's own rule
  detail: The upgrade scan resolved the Migration-DML Guard entry as not applicable when no file contained the text INSERT INTO read_ or a similar phrase, which misses quoted and multi-line statements in old migrations; the push hook then failed. The entry now stays open whenever the guard finds DML on a read_* or kumiko_* table in a migration, and the upgrade output names the baseline command.
  migration: If kumiko-upgrade already marked the Migration-DML Guard entry as not applicable and the guard fails, freeze the old migrations once with bunx kumiko-guards guards --write-baseline --guard="Migration-DML Guard" and commit .kumiko-migration-dml-baseline.json.
  -->
- a5bfa04: An aborted request no longer crashes the process, `rewrapSubjectKeys` skips subjects a concurrent run is rewrapping, boot seeds can run once per key, and a worker writes a heartbeat file.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: A request abort during parallel reads no longer raises an unhandled rejection
  detail: The tenant-db statement runner returned a synchronous throw for an already aborted request signal, so sibling reads inside `Promise.all` were left without a handler and the process crashed. It now returns a rejected promise. The fatal handler is unchanged and still treats an AbortError like any other.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Write-result masking keeps binary values intact
  detail: `ArrayBuffer` and typed-array values in a write result are passed through instead of being walked as objects and emptied.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: A failing auth-claims or principal lookup no longer poisons the handler transaction
  detail: Claims resolution, the active-membership lookup and the member profile read run in a savepoint on a handler transaction, so a failed statement does not leave the transaction in 25P02. A failing claims factory is logged without values and the request continues without those claims.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: KEK rewrap reports concurrent runs and failures without leaking secrets
  detail: `rewrapSubjectKeys` counts a row that a parallel run already moved as `skippedConcurrent` instead of erased, refuses a target version below the source version or the same KEK on both sides, checks a target-version row against the target KEK even in a dry run, names the side (source or target) in KEK configuration errors, and reports a failed UPDATE by its SQLSTATE only, never key material or database message text.
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: Boot seeds can be keyed and run until they report done
  detail: A seed entry in `runProdApp` and `runDevApp` can be `{ key, run }` where `run` resolves "done" or "retry". The marker `boot-seed:<key>` is stored in `kumiko_es_operations` (operation type `boot-seed`), so the app needs no migration. A throw or "retry" leaves no marker and the seed runs again on the next boot; parallel replicas run it once. Duplicate or empty keys fail the boot. Plain seed functions still run on every boot.
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: The worker writes a heartbeat file for an exec readiness probe
  detail: With `KUMIKO_WORKER_HEARTBEAT_FILE` set, the worker writes that file after a successful boot immediately and every 10 seconds, and deletes it on shutdown. A write failure logs one warning and never crashes the worker. A probe such as `find <file> -mmin -1` works only on a writable path. Without the variable no file is written.
  -->
  
  `runInOwnSavepoint` is exported from `@cosmicdrift/kumiko-framework/db`.
- 15a4b66: The welcome banner links to the quickstart page that exists.
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: Welcome banner links to the live quickstart page
  detail: The default docs URL in the first-run banner pointed to a page that answered 404. It now opens https://docs.kumiko.rocks/en/quickstart/quickstart/.
  -->
- Updated dependencies [7ee834c]
- Updated dependencies [d2d3dca]
- Updated dependencies [1023332]
- Updated dependencies [1428764]
- Updated dependencies [146cfa7]
- Updated dependencies [2b2b450]
- Updated dependencies [8c1f67f]
- Updated dependencies [53b09ce]
- Updated dependencies [42c7194]
- Updated dependencies [a5bfa04]
- Updated dependencies [15a4b66]
- Updated dependencies [a5bfa04]
- Updated dependencies [3b7de79]
- Updated dependencies [146cfa7]
- Updated dependencies [146cfa7]
- Updated dependencies [2679df6]
- Updated dependencies [2679df6]
- Updated dependencies [2679df6]
- Updated dependencies [a5bfa04]
- Updated dependencies [2679df6]
- Updated dependencies [2679df6]
- Updated dependencies [146cfa7]
- Updated dependencies [2679df6]
- Updated dependencies [2679df6]
- Updated dependencies [2679df6]
- Updated dependencies [2679df6]
- Updated dependencies [2679df6]
- Updated dependencies [2679df6]
- Updated dependencies [49977a3]
- Updated dependencies [2679df6]
- Updated dependencies [4dc4a80]
- Updated dependencies [4dc4a80]
- Updated dependencies [fdd4f00]
- Updated dependencies [fdd4f00]
- Updated dependencies [5de87f2]
- Updated dependencies [6000bcf]
- Updated dependencies [a5bfa04]
- Updated dependencies [cb84d80]
- Updated dependencies [1c8c3fd]
- Updated dependencies [cc6d025]
- Updated dependencies [93ac6c2]
- Updated dependencies [a5bfa04]
- Updated dependencies [d5ebfd9]
- Updated dependencies [5644c0a]
- Updated dependencies [eceeb1b]
- Updated dependencies [2f17ed3]
- Updated dependencies [e4490b9]
- Updated dependencies [a5bfa04]
- Updated dependencies [5644c0a]
- Updated dependencies [5e3f480]
- Updated dependencies [97b4ac9]
- Updated dependencies [cc6d025]
- Updated dependencies [146cfa7]
- Updated dependencies [8c1f67f]
- Updated dependencies [cc6d025]
- Updated dependencies [4d88fe6]
- Updated dependencies [a5bfa04]
- Updated dependencies [247d155]
- Updated dependencies [bf811d2]
- Updated dependencies [d2d3dca]
- Updated dependencies [31b8167]
- Updated dependencies [a00b56f]
- Updated dependencies [aee0f85]
- Updated dependencies [2679df6]
- Updated dependencies [f1d2e7b]
- Updated dependencies [f1d2e7b]
- Updated dependencies [f1d2e7b]
- Updated dependencies [042de7c]
- Updated dependencies [042de7c]
- Updated dependencies [2ca6d03]
- Updated dependencies [2ca6d03]
- Updated dependencies [2ca6d03]
- Updated dependencies [2ca6d03]
- Updated dependencies [f1d2e7b]
- Updated dependencies [f1d2e7b]
- Updated dependencies [f1d2e7b]
- Updated dependencies [f1d2e7b]
- Updated dependencies [146cfa7]
- Updated dependencies [cc6d025]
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
- Updated dependencies [d25cb87]
- Updated dependencies [e8d68e8]
- Updated dependencies [fe84333]
- Updated dependencies [146cfa7]
- Updated dependencies [8c1f67f]
- Updated dependencies [400ecf3]
- Updated dependencies [a0561bf]
- Updated dependencies [801c8a6]
- Updated dependencies [a5bfa04]
- Updated dependencies [a5bfa04]
- Updated dependencies [e311684]
- Updated dependencies [a5bfa04]
- Updated dependencies [247d155]
- Updated dependencies [fdd4f00]
- Updated dependencies [4f87b2c]
- Updated dependencies [f820238]
- Updated dependencies [cc6d025]
- Updated dependencies [4a08a65]
- Updated dependencies [320a5ad]
- Updated dependencies [acd7b23]
- Updated dependencies [26f3ef6]
- Updated dependencies [6b41812]
- Updated dependencies [2cd158d]
- Updated dependencies [0ba3911]
- Updated dependencies [4d5f072]
- Updated dependencies [1e85332]
- Updated dependencies [50a51a7]
- Updated dependencies [8f5f6eb]
- Updated dependencies [50a51a7]
- Updated dependencies [a46ce0d]
- Updated dependencies [b5f1311]
- Updated dependencies [50a51a7]
- Updated dependencies [5686c21]
- Updated dependencies [50a51a7]
- Updated dependencies [d3282e1]
- Updated dependencies [a398bad]
- Updated dependencies [8c1f67f]
- Updated dependencies [8c1f67f]
- Updated dependencies [8f5f6eb]
- Updated dependencies [8c1f67f]
- Updated dependencies [a2b7e08]
- Updated dependencies [fc250e3]
- Updated dependencies [a37e1ed]
- Updated dependencies [afcdb07]
- Updated dependencies [109b4fd]
- Updated dependencies [8c1f67f]
- Updated dependencies [aea65c3]
- Updated dependencies [0ba3911]
- Updated dependencies [50a51a7]
- Updated dependencies [8c1f67f]
- Updated dependencies [8f5f6eb]
- Updated dependencies [a46ce0d]
- Updated dependencies [8c1f67f]
- Updated dependencies [50a51a7]
- Updated dependencies [2c9833b]
- Updated dependencies [094d266]
- Updated dependencies [41450da]
- Updated dependencies [8efd182]
- Updated dependencies [50a51a7]
- Updated dependencies [a2b7e08]
- Updated dependencies [546aeb0]
- Updated dependencies [e78df49]
- Updated dependencies [bc4ef75]
- Updated dependencies [a5bfa04]
- Updated dependencies [ecc3ad4]
- Updated dependencies [eceeb1b]
- Updated dependencies [b807208]
- Updated dependencies [9578e23]
- Updated dependencies [a2b7e08]
- Updated dependencies [172d927]
- Updated dependencies [cc6d025]
- Updated dependencies [60330e1]
- Updated dependencies [eceeb1b]
- Updated dependencies [f6850e3]
- Updated dependencies [2a69592]
- Updated dependencies [2a69592]
- Updated dependencies [808de2c]
- Updated dependencies [f6850e3]
- Updated dependencies [2679df6]
- Updated dependencies [a5bfa04]
- Updated dependencies [e8602cb]
- Updated dependencies [eceeb1b]
- Updated dependencies [1e986f7]
- Updated dependencies [f6850e3]
- Updated dependencies [c0cd59e]
- Updated dependencies [50a51a7]
- Updated dependencies [515cadd]
- Updated dependencies [ae571b4]
- Updated dependencies [da00556]
- Updated dependencies [801c8a6]
- Updated dependencies [462c45b]
- Updated dependencies [2df32db]
- Updated dependencies [247d155]
- Updated dependencies [42c7194]
- Updated dependencies [9755237]
- Updated dependencies [7f36555]
- Updated dependencies [a5bfa04]
- Updated dependencies [a5bfa04]
- Updated dependencies [146cfa7]
- Updated dependencies [146cfa7]
- Updated dependencies [a5bfa04]
- Updated dependencies [42c7194]
- Updated dependencies [5644c0a]
- Updated dependencies [4f1ee30]
- Updated dependencies [c1b9f91]
- Updated dependencies [055e7a4]
- Updated dependencies [493e7ca]
- Updated dependencies [eceeb1b]
- Updated dependencies [d25cb87]
- Updated dependencies [c1d3342]
- Updated dependencies [a5bfa04]
- Updated dependencies [a5bfa04]
- Updated dependencies [7007046]
- Updated dependencies [9c7a859]
- Updated dependencies [d48ec23]
  - @cosmicdrift/kumiko-bundled-features@0.428.0
  - @cosmicdrift/kumiko-framework@0.428.0
  - @cosmicdrift/kumiko-renderer@0.428.0
  - @cosmicdrift/kumiko-types@0.428.0
  - @cosmicdrift/kumiko-server-runtime@0.428.0
  - @cosmicdrift/kumiko-feature-ast@0.428.0
  - @cosmicdrift/kumiko-testing@0.428.0
  - @cosmicdrift/kumiko-guards@0.428.0

## 0.427.0

### Minor Changes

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

### Patch Changes

- a937e9d: `seeds.bootstrapAdminFromEnv` takes `sendSetPasswordMail: true`: the owner created in that boot gets one "set your password" mail through the new system-only `auth-email-password:write:request-initial-password` handler (link valid 72 hours, own mail type `initial-password`, same token as the reset flow), so the owner does not have to go through "Forgot password?".
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: Bootstrap owner gets a set-password mail on first boot
  detail: Set `sendSetPasswordMail: true` in `seeds.bootstrapAdminFromEnv`. Only the boot that creates the account sends the mail, through the new system-only `request-initial-password` handler (72 h link, own mail text). Without the password-reset flow (`mail` and `auth.mail`) nothing is sent and a send failure never aborts the boot.
  -->
- de66efa: Monorepo apps get the framework's runtime pins from a hoisted `node_modules`, a missing pin fails the server build instead of writing `*`, and scoped overrides in the seed `bun.lock` no longer abort the build.
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: Server bundle pins runtime dependencies in hoisted monorepos and accepts scoped overrides
  detail: `buildServerBundle` now walks up from the app to find the installed `@cosmicdrift/kumiko-framework` and `kumiko-bundled-features`, so Bun monorepo apps get the framework's pins (for example bullmq 5.x). A runtime dependency without any pin aborts the build with all missing names instead of being written as `*`; an app where `@cosmicdrift/kumiko-bundled-features` cannot be found must declare `sharp` and `@node-rs/argon2` itself. The server lockfile writer accepts scoped overrides such as `"xcode": { "uuid": "11.1.1" }` and carries them into the server package, so apps no longer strip them from `bun.lock` before building.
  -->
- a24f1fe: A tenant admin can request a data export or an account deletion for a member of their tenant. Apps opt in to "Export data", "Restrict account" and "Delete account" in the /members row menu with `createTenantFeature({ memberRowActions: DATA_RIGHTS_MEMBER_ROW_ACTIONS })`; apps that get tenant through `includeBundled` pass `memberRowActions` to `runProdApp`, `runDevApp`, `runWorkerApp` or `composeFeatures` instead. Apps that want only admins to start these requests switch the member's own start off with `createUserDataRightsFeature({ selfService: false })` and `createUserProfileFeature({ accountDeletionRequest: false })`.
  
  <!-- kumiko-changes
  feature: user-data-rights
  type: improvement
  title: Tenant admins can request a data export or an account deletion for a member
  detail: New write handlers `request-export-for-user` and `request-deletion-for-user` (payload `{ userId }`, roles `access.admin`, same reach check as `restrict-account`). The export job, its download link and its mail belong to the member, never to the admin; the admin is the actor (`createdBy`) of the `export-job.created` event. The deletion arms the same grace period and sends the member the same cancel mail as `request-deletion`, and appends a new `user-data-rights:event:deletion-requested-for-user` event (`userId`, `requestedBy`, `tenantId`, `gracePeriodEnd`, no personal data) that names the admin. Deletion is user-wide, so a member of several tenants is refused with the 422 `member_of_other_tenants`; the admin removes that member from the tenant instead. New opt-in option `selfService: false` on `createUserDataRightsFeature` drops the privacy-center screen and the member's own `request-export` / `request-deletion` and the anonymous `request-deletion-by-email` / `confirm-deletion-by-token`; cancel-deletion, the cancel-by-token link, export-status and the download stay. `createUserProfileFeature({ accountDeletionRequest: false })` hides the "Delete account" button and keeps "Cancel deletion".
  -->
- 853f844: Log redaction, the custom CSS filter, string trims and text parsing no longer slow down quadratically on long runs of the same characters; results are unchanged.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Log redaction, CSS filter and string trims scan long inputs once
  detail: URL and email redaction in logs, the custom CSS function check, trailing slash, dash, equals and newline trims, and several parsers in the CLI, dev server and guards rescanned long runs of the same characters once per character. They now scan each run once. Output is unchanged.
  -->
- 0eec1dd: Origin and path trailing-slash trimming, sender address parsing and document text conversion run in linear time; master key versions in error messages sort numerically; the generated deploy/Dockerfile.dockerignore excludes .env* (except .env.example), .pem and .key files.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Linear-time string trimming and parsing, numeric key versions in errors, .env* excluded from the image build context
  detail: Trimming trailing slashes from origins and routed paths, parsing the inbound sender address and converting document HTML to text no longer backtrack on long slash, whitespace or angle-bracket runs. The master key provider lists keyring versions in numeric order in its error messages, so version 10 follows version 2. The managed `deploy/Dockerfile.dockerignore` excludes `**/.env*` (except `.env.example`), `**/*.pem` and `**/*.key` from the build context; `kumiko sync-managed --write` refreshes the file.
  -->
- 5a1fe99: Review fixes in tooling: the security-baseline-stack codemod reads `runProdApp` options from the AST, a CSV that quotes `%PDF-` in a cell is accepted again, and one shared helper collapses line breaks.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: CSV uploads quoting %PDF- in a cell are accepted again
  detail: The text-format check for aliased extensions such as csv counts a PDF header only at byte 0, as before the 1024-byte header search. A real PDF renamed to .csv is still refused as a binary format.
  -->
  
  <!-- kumiko-changes
  feature: feature-ast
  type: fix
  title: security-baseline-stack codemod checks the runProdApp options object
  detail: The codemod parses bin/main.ts and looks for kmsMode, kms, allowPlaintextPii or a kmsWiring spread, and for rateLimit false, inside the options object of runProdApp calls. Comments, other objects and type annotations no longer count as KMS wiring, and runProdApp options that are not an object literal are reported as manual.
  -->
  
  <!-- kumiko-changes
  feature: types
  type: improvement
  title: collapseLineBreaks in @cosmicdrift/kumiko-types/collapse-line-breaks
  detail: One helper replaces six hand-written line-break regexes in env dry-run, upgrade-cli, the template resolver, the API docs markdown and the document designer. A lone carriage return now counts as a line break there too, so a description cannot end the `#` comment in the dry-run output.
  -->
- fd06a70: Scaffolded apps mount the security baseline, and `kumiko-upgrade` adds it to existing apps.
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: Scaffolded apps mount crypto-shredding, rate-limiting and audit next to sessions
  detail: `scaffoldApp` adds `...composeSecurityStack({ includeSessions: false })` after `createSessionsFeature()` in `src/run-config.ts`, so a production boot no longer warns that the security baseline is incomplete. The initial migration contains the audit table `store_access_log`. crypto-shredding brings the `PLATFORM_KEK`, `SUBJECT_KEYS_DATABASE_URL` and `KUMIKO_BLIND_INDEX_KEY` env block, in which an empty value is invalid, so the scaffolded `.env.example` now lists the three variables commented out.
  migration: Run the codemod. It adds `...composeSecurityStack({ includeSessions: false })` and its import after `createSessionsFeature()` in the `APP_FEATURES` array literal of `src/run-config.ts`. It skips apps that already mount composeSecurityStack, createCryptoShreddingFeature, createRateLimitingFeature or createAuditFeature, and lists apps as manual whose `bin/main.ts` passes no kmsMode, kms, allowPlaintextPii or kmsWiring to runProdApp (crypto-shredding would abort their boot) or sets `rateLimit: false` (rate-limiting would abort it). Afterwards run `kumiko-schema generate` for the audit table, and remove empty `PLATFORM_KEK=`, `SUBJECT_KEYS_DATABASE_URL=` and `KUMIKO_BLIND_INDEX_KEY=` lines from env files.
  codemod: scripts/codemod/security-baseline-stack.ts
  -->
- 2b2f2e7: `kumiko-build` keeps `process.env.NODE_ENV` a runtime read in the server bundle.
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: The production server bundle reads NODE_ENV at runtime
  detail: Bun.build inlined the build host's NODE_ENV into `process.env.NODE_ENV`. The image build runs without it, so a deployed server took the development branch of every such check, for example the JSON-safety check in buildAppSchema. The bundle now reads the container's NODE_ENV.
  -->
- 3977706: `kumiko sync-managed` and `kumiko check managed` skip `.github/workflows` and `.husky` for an app below another repo's git root.
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: sync-managed leaves out .github and .husky in a monorepo subfolder
  detail: Git and GitHub read `.husky` and `.github` only at the repo root. An app in a monorepo subfolder (a `.git` above the app, none in it) no longer gets those files written by `kumiko sync-managed --write`, and `kumiko check managed` no longer reports them missing. `kumiko new app` still writes them, also inside a parent checkout. Delete `.github/workflows` and `.husky/pre-push` that an earlier sync wrote into such an app folder; nothing reads them there.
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
- Updated dependencies [c3994b1]
- Updated dependencies [c3994b1]
- Updated dependencies [c3994b1]
- Updated dependencies [a937e9d]
- Updated dependencies [149c946]
- Updated dependencies [4c23c5e]
- Updated dependencies [e86a633]
- Updated dependencies [af73a16]
- Updated dependencies [807e7c4]
- Updated dependencies [c3994b1]
- Updated dependencies [e86a633]
- Updated dependencies [341f713]
- Updated dependencies [726c8b6]
- Updated dependencies [a24f1fe]
- Updated dependencies [50c4902]
- Updated dependencies [268beed]
- Updated dependencies [0963398]
- Updated dependencies [e86a633]
- Updated dependencies [3ecf59e]
- Updated dependencies [7996893]
- Updated dependencies [184b0f3]
- Updated dependencies [4096b8d]
- Updated dependencies [0963398]
- Updated dependencies [4096b8d]
- Updated dependencies [23e3d73]
- Updated dependencies [c3994b1]
- Updated dependencies [a0c23e8]
- Updated dependencies [7996893]
- Updated dependencies [c3994b1]
- Updated dependencies [23e3d73]
- Updated dependencies [a32bd27]
- Updated dependencies [fef2abd]
- Updated dependencies [66083e4]
- Updated dependencies [23e3d73]
- Updated dependencies [23e3d73]
- Updated dependencies [23e3d73]
- Updated dependencies [0963398]
- Updated dependencies [c3994b1]
- Updated dependencies [f42def8]
- Updated dependencies [3d83cc7]
- Updated dependencies [c3994b1]
- Updated dependencies [5e7231a]
- Updated dependencies [6cf684b]
- Updated dependencies [96ac59a]
- Updated dependencies [6453cd2]
- Updated dependencies [4096b8d]
- Updated dependencies [89d598d]
- Updated dependencies [c3994b1]
- Updated dependencies [c3994b1]
- Updated dependencies [c3994b1]
- Updated dependencies [853f844]
- Updated dependencies [0eec1dd]
- Updated dependencies [e86a633]
- Updated dependencies [909e7da]
- Updated dependencies [c3994b1]
- Updated dependencies [ee0e378]
- Updated dependencies [c3994b1]
- Updated dependencies [96f313f]
- Updated dependencies [4eeaa6a]
- Updated dependencies [4c23c5e]
- Updated dependencies [0363ef6]
- Updated dependencies [24673cd]
- Updated dependencies [e86a633]
- Updated dependencies [4096b8d]
- Updated dependencies [c3994b1]
- Updated dependencies [23e3d73]
- Updated dependencies [623e88d]
- Updated dependencies [0963398]
- Updated dependencies [e7a3b4b]
- Updated dependencies [e86a633]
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
- Updated dependencies [c3994b1]
- Updated dependencies [8e8e08d]
- Updated dependencies [8e8e08d]
- Updated dependencies [c3994b1]
- Updated dependencies [5ee6f36]
- Updated dependencies [f71b685]
- Updated dependencies [473cd81]
- Updated dependencies [bd5748a]
- Updated dependencies [c3994b1]
- Updated dependencies [3e00c72]
- Updated dependencies [3c4d3bd]
- Updated dependencies [7789ce5]
- Updated dependencies [aa89fa9]
- Updated dependencies [a316ed9]
- Updated dependencies [0ef8b2e]
- Updated dependencies [0ef8b2e]
- Updated dependencies [b880f08]
- Updated dependencies [913085a]
- Updated dependencies [e5e2407]
- Updated dependencies [b1eb9f1]
- Updated dependencies [6f763c5]
- Updated dependencies [cf5bd05]
- Updated dependencies [6d848fc]
- Updated dependencies [f64d166]
- Updated dependencies [f9fb211]
- Updated dependencies [a77f453]
- Updated dependencies [195af25]
- Updated dependencies [f8226e0]
- Updated dependencies [5ec3481]
- Updated dependencies [dc0bceb]
- Updated dependencies [6c88bd7]
- Updated dependencies [5a1fe99]
- Updated dependencies [fd06a70]
- Updated dependencies [d440709]
- Updated dependencies [80c69ef]
- Updated dependencies [c3994b1]
- Updated dependencies [c3994b1]
- Updated dependencies [1fff5d3]
- Updated dependencies [909c26c]
- Updated dependencies [e4d3302]
- Updated dependencies [c3994b1]
  - @cosmicdrift/kumiko-framework@0.427.0
  - @cosmicdrift/kumiko-renderer@0.427.0
  - @cosmicdrift/kumiko-types@0.427.0
  - @cosmicdrift/kumiko-bundled-features@0.427.0
  - @cosmicdrift/kumiko-server-runtime@0.427.0
  - @cosmicdrift/kumiko-feature-ast@0.427.0
  - @cosmicdrift/kumiko-testing@0.427.0
  - @cosmicdrift/kumiko-guards@0.427.0

## 0.426.1

### Patch Changes

- b87d038: `kumiko-build` lists `meilisearch` in `dist-server/package.json` only when the app declares it. Since 0.425.1 the server runtime lazy-loads the framework's meilisearch adapter, so every server bundle contains an import of `meilisearch` and the import scan added it to every app. Apps without `meilisearch` in their lock then failed the offline lockfile step (`Failed to resolve root prod dependency 'meilisearch'`), which broke every Studio customer build on 0.425.1 and 0.426.0.
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: dist-server installs meilisearch only when the app declares it
  detail: The server bundle always references meilisearch through the lazily loaded search adapter, so an import in the bundle no longer adds it to the runtime dependencies. Builds without internet access work again for apps that do not use search.
  migration: Apps that configure search "meili-env" must declare meilisearch in their package.json dependencies; resolveSearchOption already reports this at boot.
  -->
- 70b9411: Review fixes for the upgrade CLI, deploy Dockerfiles, PDF rasterizing, the changes fold and the video runner.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Upgrade CLI canary baseline, multi-arch Dockerfiles, changes fold
  detail: `kumiko-upgrade` treats a canary release as already handled only when no marker exists and the baseline is the installed canary; an explicit `--from <canary>` or an unreadable marker keeps the codemods and manual steps of that release pending, and the invalid-version message names the prerelease format. The production Dockerfile install (scaffold template and `docker/Dockerfile`) runs with `--ignore-scripts` so a build on another CPU cannot leave host-architecture binaries in the image; apps that need a lifecycle script must run it in the runtime stage. The release train also moves the `next` dist-tag to the release when `next` still points at an older canary. `changes fold` formats `changes.json` in memory and writes only after every file formatted. The registered video e2e port of one consumer app moves to 4353 because a recipe already used the old one. The puppeteer service refuses to extract embedded images when a PDF lists more than 200 of them or more than 50 megapixels in total.
  -->
- Updated dependencies [56161fd]
- Updated dependencies [ac3d140]
- Updated dependencies [c1387f3]
- Updated dependencies [70b9411]
- Updated dependencies [a54fbad]
- Updated dependencies [5b257b1]
- Updated dependencies [fbf9e90]
- Updated dependencies [70345d9]
- Updated dependencies [86afac6]
- Updated dependencies [9ccb3c0]
- Updated dependencies [2377b8b]
- Updated dependencies [35806b4]
- Updated dependencies [451d29a]
  - @cosmicdrift/kumiko-framework@0.426.1
  - @cosmicdrift/kumiko-bundled-features@0.426.1
  - @cosmicdrift/kumiko-server-runtime@0.426.1
  - @cosmicdrift/kumiko-testing@0.426.1
  - @cosmicdrift/kumiko-renderer@0.426.1
  - @cosmicdrift/kumiko-types@0.426.1
  - @cosmicdrift/kumiko-feature-ast@0.426.1
  - @cosmicdrift/kumiko-guards@0.426.1

## 0.426.0

### Patch Changes

- Updated dependencies [2e9782d]
- Updated dependencies [1f0d1da]
- Updated dependencies [428f5f6]
- Updated dependencies [2e9782d]
- Updated dependencies [2e9782d]
- Updated dependencies [e1940a6]
- Updated dependencies [2e9782d]
- Updated dependencies [2e9782d]
- Updated dependencies [2e9782d]
- Updated dependencies [2e9782d]
- Updated dependencies [2e9782d]
- Updated dependencies [e83d721]
  - @cosmicdrift/kumiko-renderer@0.426.0
  - @cosmicdrift/kumiko-types@0.426.0
  - @cosmicdrift/kumiko-bundled-features@0.426.0
  - @cosmicdrift/kumiko-framework@0.426.0
  - @cosmicdrift/kumiko-testing@0.426.0
  - @cosmicdrift/kumiko-server-runtime@0.426.0
  - @cosmicdrift/kumiko-feature-ast@0.426.0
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
  - @cosmicdrift/kumiko-bundled-features@0.425.1
  - @cosmicdrift/kumiko-guards@0.425.1
  - @cosmicdrift/kumiko-renderer@0.425.1
  - @cosmicdrift/kumiko-server-runtime@0.425.1
  - @cosmicdrift/kumiko-testing@0.425.1
  - @cosmicdrift/kumiko-types@0.425.1
  - @cosmicdrift/kumiko-feature-ast@0.425.1

## 0.425.0

### Minor Changes

- 34cf35e: Removes four deprecated aliases: `MoneyRead.amountMinor`, the `{ subjectField }` event PII form, `injectSchema` on host dispatch results and `billing.stripe.webhookPath`.
  
  <!-- kumiko-changes
  feature: core
  type: breaking
  title: Deprecated money, PII, schema and webhook aliases removed
  detail: Rehydrated money values no longer carry `amountMinor`; `amountScaled` holds the same value. `r.defineEvent` `piiFields` no longer accepts `{ subjectField: "<field>" }`. `HostDispatchResult` and `DevHostDispatchResult` no longer have `injectSchema`. `runProdApp` billing no longer reads `stripe.webhookPath` as a fallback for the webhook route.
  migration: Read `amountScaled` instead of `amountMinor`. Write `piiFields: { x: { personal: { of: "<field>" } } }` instead of `{ subjectField: "<field>" }`. Drop `injectSchema` from host dispatch results. Move `billing.stripe.webhookPath` to `billing.webhookPath`.
  affects: amountMinor, subjectField, injectSchema, webhookPath
  -->
- 34cf35e: `kumiko check` verifies the timeout of every `bun test` script.
  
  <!-- kumiko-changes
  feature: dev-server
  type: breaking
  title: kumiko check verifies test script timeouts
  detail: The scripts step of `kumiko check` reads every `bun test` command in package.json, derives its variant from `--config` and fails when the effective `--timeout` (bun's default is 5000) differs from `TEST_TIMEOUT_MS` of that variant. Running `bunfig.integration.toml` through `bun test` directly and `test:integration*` scripts that do not call `bun kumiko-testing integration` fail too. Apps that adopted `defineAppConfig` fail, others get a warning.
  migration: Set `--timeout` to the class value (`test:dom` 5000, `test:real` 240000) and delete app-level copies of this check such as `bun-test-timeout.test.ts`.
  affects: all
  -->
- 34cf35e: renderer-mail-html in bundled-features depends on html-to-text ^10.0.1, and the managed-files check rejects overrides of Kumiko packages.
  
  <!-- kumiko-changes
  feature: renderer-mail-html
  type: fix
  title: html-to-text 10
  detail: The plain-text part of mails is rendered with html-to-text ^10.0.1 instead of ^9.0.5, so apps no longer need an override to get the patched version.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: breaking
  title: Overrides of Kumiko packages fail the managed-files check
  detail: `kumiko check-managed` reports every `@cosmicdrift/kumiko-*` or `@cosmicdriftgamestudio/kumiko-*` entry in `overrides` or `resolutions`. Published Kumiko packages pin each other exactly, so such an override only hides a version drift.
  migration: Delete the Kumiko entries from `overrides` and `resolutions` and keep the exact pins in `dependencies`. Also delete overrides for html-to-text, nodemailer, sharp and happy-dom, which the framework now brings in patched versions.
  affects: overrides, resolutions
  -->
- 34cf35e: Password changes and MFA state changes revoke sessions and access tokens through a new auth-foundation extension point, in the same transaction, without boot wiring.
  
  <!-- kumiko-changes
  feature: auth-foundation
  type: breaking
  title: credentialRevoker extension point replaces the session mass-revoke callbacks
  detail: New `EXT_CREDENTIAL_REVOKER`, `CredentialRevoker`, `isCredentialRevoker` and `revokeAllUserCredentials(registry, runner, userId, { keepSessionId })`. sessions and personal-access-tokens register as providers; a password change (user feature postSave hook, in transaction) and every MFA state change call all providers in the triggering transaction, so a failing revoke rolls the change back. `SessionStore` loses `massRevoker` and `revokeAllOthers`; removed export: `SessionMassRevoker`.
  migration: Drop `massRevoker` and `revokeAllOthers` from custom sessionStore providers. A custom credential store registers `r.applyExtension({ name: EXT_CREDENTIAL_REVOKER, entity: "<key>", revokeAllForUser })`.
  affects: massRevoker, revokeAllOthers, SessionMassRevoker
  -->
  
  <!-- kumiko-changes
  feature: sessions
  type: breaking
  title: autoRevokeOnPasswordChange option and late binding removed
  detail: Sessions are revoked on password change through the auth-foundation credentialRevoker, synchronously in the user write's transaction. Removed: the `autoRevokeOnPasswordChange` option, `bindAutoRevokeFromFeature`, `BindAutoRevokeOnPasswordChange`, `SessionMassRevoker`, the `sessionMassRevoker` and `sessionRevokeAllOthers` fields of `createSessionCallbacks()`, and `asMassRevoker` from `sessionCallbacksFromLateBound`.
  migration: Remove `autoRevokeOnPasswordChange` from `createSessionsFeature(...)` and every `bindAutoRevokeFromFeature(...)`/`asMassRevoker()` call; nothing replaces them.
  affects: autoRevokeOnPasswordChange, bindAutoRevokeFromFeature, BindAutoRevokeOnPasswordChange, SessionMassRevoker, sessionMassRevoker, sessionRevokeAllOthers, asMassRevoker
  -->
  
  <!-- kumiko-changes
  feature: personal-access-tokens
  type: breaking
  title: PAT auto-revoke option and late binding removed
  detail: Access tokens are revoked on password change and MFA state change through the auth-foundation credentialRevoker. Removed: the `autoRevokeOnPasswordChange` option, `bindPatAutoRevokeOnPasswordChangeFromFeature`, `BindPatAutoRevokeOnPasswordChange`. `revokeAllPatTokensForUser` stays.
  migration: Remove the option and the bind call; nothing replaces them.
  affects: autoRevokeOnPasswordChange, bindPatAutoRevokeOnPasswordChangeFromFeature, BindPatAutoRevokeOnPasswordChange
  -->
  
  <!-- kumiko-changes
  feature: auth-mfa
  type: breaking
  title: MFA revoke bindings removed; regenerate-recovery also revokes access tokens
  detail: enable-confirm, enable-confirm-preauth, disable and regenerate-recovery revoke every other session and all access tokens through the auth-foundation credentialRevoker in their own transaction. Removed: `bindMfaRevokeAllOtherSessionsFromFeature`, `bindRevokeAllPatTokensFromFeature`, `BindMfaRevokeAllOtherSessions`, `BindRevokeAllPatTokens`.
  migration: Remove the bind calls; mount auth-foundation with sessions and personal-access-tokens as before.
  affects: bindMfaRevokeAllOtherSessionsFromFeature, bindRevokeAllPatTokensFromFeature, BindMfaRevokeAllOtherSessions, BindRevokeAllPatTokens
  -->
  
  <!-- kumiko-changes
  feature: shared
  type: breaking
  title: late-bound slot helper removed
  detail: Removed exports: `createLateBoundSlot`, `LateBoundSlot`; their only users were the removed revoke bindings.
  migration: None for apps.
  affects: createLateBoundSlot, LateBoundSlot
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: SessionMassRevoker type removed
  detail: Removed export: `SessionMassRevoker` from the api entry point; mass revocation runs through the auth-foundation credentialRevoker.
  migration: Use `CredentialRevoker` from auth-foundation.
  affects: SessionMassRevoker
  -->
- 34cf35e: The managed ci.yml gains e2e shards and full Chromium, runs checks on pull requests only and builds without waiting for them.
  
  <!-- kumiko-changes
  feature: dev-server
  type: breaking
  title: Managed ci.yml covers e2e shards and full Chromium, checks run on pull requests only
  detail: package.json#kumiko.deploy takes `e2eShards` (integer from 1, default 1) and `e2eChromiumFull` (default false); they render `shards` and `chromium-full: true` into the e2e job. In the private ci.yml the test and integration jobs run on pull_request and merge_group only, like e2e, and the build on the main push no longer needs them, because the pull request already gated the merge. The public ci.yml caches the bun install and runs `bun kumiko-guards comment-lang` and `bun kumiko agent lint` in the test job.
  migration: Delete the `# kumiko-managed: local …` line in .github/workflows/ci.yml, rename jobs only this app needs to `app-<name>`, move shards and full Chromium to kumiko.deploy.e2eShards and kumiko.deploy.e2eChromiumFull and MinIO or Meilisearch to ports.infra (s3, meilisearch) in kumiko.config.ts, then run `kumiko sync-managed --write`. A public app needs English comments or a comment-lang baseline and a description on every agent-visible handler.
  affects: all
  -->
- 34cf35e: `setupTestStackFromFeatures` is no longer exported; apps test through `setupAppTestStack` from `@cosmicdrift/kumiko-dev-server/testing`.
  
  <!-- kumiko-changes
  feature: dev-server
  type: breaking
  title: setupAppTestStack is the one app test entry
  detail: The subpath `@cosmicdrift/kumiko-dev-server/setup-test-stack-from-features` and the root re-exports of `setupTestStackFromFeatures`, `SetupTestStackFromFeaturesOptions` and `TestStackPreset` are removed. Apps use `setupAppTestStack` from `@cosmicdrift/kumiko-dev-server/testing`; packages use `setupTestStack` from `@cosmicdrift/kumiko-testing/stack`.
  migration: Replace `setupTestStackFromFeatures(features, options)` with `setupAppTestStack(features, options)` and the type `SetupTestStackFromFeaturesOptions` with `SetupAppTestStackOptions`. setupAppTestStack defaults to `includeBundled: true` and `registryTables: true`; pass `includeBundled: false, registryTables: false` to keep the old defaults.
  affects: setupTestStackFromFeatures, setup-test-stack-from-features, SetupTestStackFromFeaturesOptions, TestStackPreset
  -->
- 34cf35e: `bundledLists` becomes `listDefaults` and reaches the lists of every composed feature; `r.adoptsBundledLists()` is removed.
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: listDefaults replaces bundledLists, adoptsBundledLists removed
  detail: The app-wide table block is named `listDefaults` (AppConfig, `ListDefaultsOptions`, `validateListDefaultsOptions`) and applies to every entityList, projectionList and relatedList of every composed feature, app features included. `r.adoptsBundledLists()`, `FeatureDefinition.adoptsBundledLists` and the `adoptsBundledLists` field in feature-manifest.json are removed. The boot rules are renamed from `bundled-lists/*` to `list-defaults/*`.
  migration: Rename `bundledLists` to `listDefaults` in kumiko.config.ts and the bin runner options, `BundledListsOptions` to `ListDefaultsOptions`, `validateBundledListsOptions` to `validateListDefaultsOptions`, and delete every `r.adoptsBundledLists()` call. App lists now get the block too; a screen that must differ sets its own `table` keys (`export: undefined`, `pinning: false`, `resizing: false`).
  affects: bundledLists, BundledListsOptions, adoptsBundledLists, bundled-lists/
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: breaking
  title: composeFeatures listDefaults applies to all features
  detail: `composeFeatures`, `runProdApp`, `runWorkerApp` and `composeAppFeatures` take `listDefaults` instead of `bundledLists`. The block no longer skips features without a marker; a screen's own `table` keys still win per key, and relatedList sections never get `export`.
  migration: Rename the option to `listDefaults`. Remove per-screen wrappers that only repeated the app's table standard.
  affects: bundledLists
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: breaking
  title: Managed kumiko/schema.ts and kumiko check read listDefaults
  detail: The managed `kumiko/schema.ts` passes `appConfig.listDefaults` to `composeFeatures`, and `kumiko check` reports bin runners that leave out `listDefaults` while kumiko.config.ts sets it. `runDevApp` and `setupTestStackFromFeatures` take `listDefaults`.
  migration: Run `kumiko sync-managed` to refresh kumiko/schema.ts, then rename the runner option in bin/.
  affects: bundledLists
  -->
  
  <!-- kumiko-changes
  feature: feature-ast
  type: breaking
  title: adoptsBundledLists pattern removed
  detail: The parser, renderer, patch kinds, pattern-id and pattern-change schemas and the pattern library no longer know `adoptsBundledLists`; `AdoptsBundledListsPattern` and `adoptsBundledListsSchema` are no longer exported.
  migration: Drop references to the `adoptsBundledLists` pattern kind.
  affects: adoptsBundledLists, AdoptsBundledListsPattern, adoptsBundledListsSchema
  -->
- 34cf35e: `setupAppTestStack` gates handlers by the tenant's tier when tier-engine is mounted with a tierMap.
  <!-- kumiko-changes
  feature: dev-server
  type: breaking
  title: App test stacks gate tiers like runDevApp
  detail: `setupAppTestStack` now wires the tenantTierResolver of a mounted tier-engine (`createTierEngineFeature({ tierMap })`, `composeSaasStack({ tiers })`) the same way runDevApp and runProdApp do, including the trial gate and `featureToggles`. `ctx.hasFeature` and the dispatcher's feature gate are no longer always on in app tests, so a free-tier refusal test can fail. Breaking for app tests that call tier-gated handlers without assigning a tier: assign one with `tier-engine:write:tier-assignment:create`, or pass `effectiveFeatures` explicitly, which still replaces the resolver.
  migration: App tests that call tier-gated handlers without assigning a tier assign one with `tier-engine:write:tier-assignment:create`, or pass `effectiveFeatures` to `setupAppTestStack`, which still replaces the resolver.
  affects: setupAppTestStack
  -->

### Patch Changes

- 34cf35e: Mails the platform sends itself can carry the app's title and accent color through the new `platformBrand` option of the mail renderer.
  
  <!-- kumiko-changes
  feature: renderer-mail-html
  type: fix
  title: Platform mails carry the app brand through platformBrand
  detail: `createRendererMailHtmlFeature({ platformBrand: { title, accentColor? } })` brands the mails of the system tenant, such as the account deletion confirmation, in the brand row, the initial tile, the buttons and the chrome that `readMailChrome` hands to pages like the unsubscribe page. Branding stored for the system tenant still wins, and mails of every other tenant never get the platform brand. An empty title or an accent color that is not a `#rrggbb` hex is refused when the feature is created. Apps that build the renderer through `composeRendererStack` pass the brand as `composeRendererStack({ mailPlatformBrand })`. Before, the system tenant's mails showed no title and the default accent, because the renderer only knew tenant branding and `createConfigResolver({ appOverrides })` would have branded every tenant.
  -->
- 34cf35e: Remove the deprecated securityBaselineFeatures preset; composeSecurityStack replaces it.
  
  <!-- kumiko-changes
  feature: dev-server
  type: breaking
  title: securityBaselineFeatures preset removed
  detail: The subpath @cosmicdrift/kumiko-bundled-features/presets is gone with its exports securityBaselineFeatures and SecurityBaselineOptions. composeSecurityStack({ includeSessions }) from @cosmicdrift/kumiko-dev-server/compose-stacks mounts the same features (sessions, crypto-shredding, rate-limiting, audit) in the same order. The production boot warning about a missing security baseline now points to composeSecurityStack.
  migration: Replace securityBaselineFeatures({ includeSessions }) with composeSecurityStack({ includeSessions }) from @cosmicdrift/kumiko-dev-server/compose-stacks, or mount createSessionsFeature, createCryptoShreddingFeature, createRateLimitingFeature and createAuditFeature yourself.
  affects: securityBaselineFeatures, SecurityBaselineOptions, kumiko-bundled-features/presets
  -->
- 34cf35e: Add runStandaloneCli, one dispatcher for schema, consumer and events in the bundled kumiko CLI; new apps scaffold bin/kumiko.ts with it.
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: runStandaloneCli for bin/kumiko.ts
  detail: @cosmicdrift/kumiko-server-runtime/standalone-cli exports runStandaloneCli(argv, appCwd, out, { features, envSchema, rowLevelSecurity? }). It dispatches `schema`, `consumer` and `events`, joins the KMS slots of the app env schema with kmsEnvSchema for the rebuild after `schema apply`, and passes rowLevelSecurity to schema and events. The scaffolded bin/kumiko.ts is now a call to it with process.exitCode, so apps no longer drift on which commands and options the production CLI supports.
  -->
- 34cf35e: The scaffolded demo tasks feature now registers its CRUD handlers with `r.crud` instead of five hand-written entity handlers.
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: Scaffolded tasks feature uses r.crud
  detail: `kumiko new app` writes a tasks feature that registers the entity and its create, update, delete, list and detail handlers through one `r.crud(taskEntity, { write, read, descriptions })` call. Handler names and access stay the same; existing apps are not affected.
  -->
- 34cf35e: The managed `bin/kumiko.ts` reads `process.env["INIT_CWD"]` with bracket access, so it type-checks in apps with `noPropertyAccessFromIndexSignature`. `billing-foundation:write:start-plan-checkout` and `billing-foundation:write:switch-plan` ship their title and field labels (en, de, es, fr, it), so `kumiko agent lint` no longer reports them as handler translation gaps in an app that mounts a plan catalog. The same now holds for `create-checkout-session` (field `consent`), `request-contract-termination`, `revoke-contract-termination` and `terminate-contract`.
  
  The direct-entity-writes guard reads the entity definition as the first argument of `buildEntityTable(entityDef, options?)`, `r.crud(entityDef, options)` and `r.entity(entityDef)`, so it finds those tables again instead of reporting a misconfigured scan. `defineWriteHandler` accepts `excludedFields` on hand-written handlers and keeps it on the definition. The bundled `kumiko` CLI (`runStandaloneCli`) rejects `schema generate` and `schema baseline` with "Unknown subcommand"; both only run in development through `bun kumiko-schema`.
  
  Projected row helpers (`insertProjectedEntityRow`, `patchProjectedEntityRow`) accept money and located timestamps in the combined form their type declares.
  
  Upcasters and entity `eventMigrations` receive the aggregate id and type of the event they migrate (`EventUpcastCtx.aggregateId`, `EventUpcastCtx.aggregateType`).
  
  The handler definitions guard no longer counts calls to inherited object methods such as `toString`.
  
  The managed `ci.yml` pins the image build job to the commit behind the infra tag (`_docker-build-push.yml@<sha> # reusables-v2.4.5`); an app that sets `kumiko.deploy.infraRef` keeps its own ref there. The cross-feature import guard accepts `../<feature>/server-contract` as a public surface next to `contract` and `schema/entity`.
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: Managed bin/kumiko.ts and ci.yml fixes
  detail: The managed `bin/kumiko.ts` reads `process.env["INIT_CWD"]` with bracket access, so it type-checks in apps with `noPropertyAccessFromIndexSignature`. The managed `ci.yml` pins the image build job to the commit behind the infra tag (`_docker-build-push.yml@<sha> # reusables-v2.4.5`); an app that sets `kumiko.deploy.infraRef` keeps its own ref there.
  -->
  
  <!-- kumiko-changes
  feature: billing-foundation
  type: fix
  title: Plan checkout, plan switch and contract handlers ship their labels
  detail: `start-plan-checkout`, `switch-plan`, `create-checkout-session` (field `consent`), `request-contract-termination`, `revoke-contract-termination` and `terminate-contract` ship their title and field labels in en, de, es, fr and it, so `kumiko agent lint` no longer reports them as handler translation gaps in an app that mounts a plan catalog.
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: fix
  title: Direct-entity-writes, handler definitions and cross-feature import guards
  detail: The direct-entity-writes guard reads the entity definition as the first argument of `buildEntityTable(entityDef, options?)`, `r.crud(entityDef, options)` and `r.entity(entityDef)`, so it finds those tables again instead of reporting a misconfigured scan. The handler definitions guard no longer counts calls to inherited object methods such as `toString`. The cross-feature import guard accepts `../<feature>/server-contract` as a public surface next to `contract` and `schema/entity`.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: excludedFields on hand-written handlers, projected row value forms and upcaster stream identity
  detail: `defineWriteHandler` accepts `excludedFields` on hand-written handlers and keeps it on the definition. `insertProjectedEntityRow` and `patchProjectedEntityRow` accept money and located timestamps in the combined form their type declares. Upcasters and entity `eventMigrations` receive the aggregate id and type of the event they migrate (`EventUpcastCtx.aggregateId`, `EventUpcastCtx.aggregateType`).
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: fix
  title: The bundled CLI rejects schema generate and schema baseline
  detail: `runStandaloneCli`, behind the production bundle `kumiko.js`, answers `schema generate` and `schema baseline` with "Unknown subcommand"; both only run in development through `bun kumiko-schema`.
  -->
- 34cf35e: `kumiko create` and `kumiko add feature` load only the scaffolder instead of the whole dev-server.
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: Scaffold subpaths for the CLI
  detail: `@cosmicdrift/kumiko-dev-server/scaffold-feature` exports `scaffoldFeature` and `@cosmicdrift/kumiko-dev-server/scaffold-app-feature` exports `scaffoldAppFeature` and `runConfigPathForApp`. `kumiko create` and `kumiko add feature` import these subpaths, so they no longer load the dev-server barrel with its stack, schema and deploy code. The barrel still exports both functions.
  -->
- cdbf386: `kmsMode` moves into `kumiko.config.ts`, so `bin/main.ts` and `schema apply` in `bin/kumiko.ts` share one KMS decision.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: kmsMode in kumiko.config.ts is the one KMS decision for boot and schema apply
  detail: `defineAppConfig` takes an optional `kmsMode` (`"required"`, `"optional"` or `{ plaintextReason }`, the type `KmsMode` now lives in `@cosmicdrift/kumiko-framework/crypto` and is still exported by `@cosmicdrift/kumiko-server-runtime`) and rejects an unknown mode or an empty or placeholder reason (such as "todo"); `runProdApp` and `schema apply` apply the same check. `productionKmsMode(appConfig.kmsMode, process.env)` from `@cosmicdrift/kumiko-server-runtime` returns that mode under `NODE_ENV=production`, `"required"` when it is unset, and undefined otherwise. The managed `bin/kumiko.ts` passes `appConfig.kmsMode` to `runStandaloneCli`, which hands `schema apply` the result of `productionKmsMode`; the scaffolded `bin/main.ts` boots `runProdApp` with the same result. `runSchemaCli` takes `kmsMode` instead of `requireKms`: `"required"` exits 1 before any migration when the KMS env is missing, `{ plaintextReason }` wires no KMS and logs the reason (a plaintext app boots without KMS, so its projection rebuild must not encrypt either), `"optional"` or unset wires the KMS env when it is present. Outside production `schema apply` keeps wiring whatever KMS env is present.
  migration: An app that sets `kmsMode` only in `bin/main.ts` moves it into `kumiko.config.ts` (`defineAppConfig({ ..., kmsMode: { plaintextReason: "…" } })`) and lets `bin/main.ts` read it, for example `const kmsMode = productionKmsMode(appConfig.kmsMode, process.env);` and `kmsMode !== undefined ? { kmsMode } : <local wiring>`. Without that, a plaintext app's migrate step in production exits 1 because `schema apply` requires the KMS env. An app whose `bin/main.ts` passes no `kmsMode` boots production with `"optional"` (the `runProdApp` default) and must set `kmsMode: "optional"` in `kumiko.config.ts`; otherwise `schema apply` takes `"required"` and asks for the KMS env. Apps that boot production with `kmsMode: "required"` need no change.
  -->
- 34cf35e: Managed workflows pin the framework's infra tag when kumiko.deploy.infraRef is unset.
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: Managed CI follows the framework's infra tag unless the app sets infraRef
  detail: ci.yml and release.yml render the infra reusables at CURRENT_INFRA_REF (now reusables-v2.4.5) when package.json#kumiko.deploy.infraRef is unset, instead of @main. `kumiko check managed` and `kumiko sync-managed` no longer report a missing infraRef, and `kumiko new app` writes kumiko.deploy.infraRef only when an infraRef option is passed. A set infraRef still overrides the tag.
  -->
- 34cf35e: `runProdApp`, `runWorkerApp` and `runDevApp` take a `search` option that builds the Meilisearch adapter from the env.
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: search boot option
  detail: `search: { provider: "meili-env", indexPrefix? }` on `runProdApp`, `runWorkerApp` and `runDevApp` builds the Meilisearch search adapter from `MEILI_URL` and `MEILI_MASTER_KEY` and puts it into the extraContext of all three processes, so apps drop their own adapter wiring. Both variables are required and show up in the boot dry run (the key as a secret); a missing one aborts the boot instead of indexing into memory. The option and an `extraContext.searchAdapter` together abort the boot. The app needs `meilisearch` installed, the optional peer of the framework; without it the boot names the missing package.
  migration: Replace a `searchAdapter` in `extraContext` (for example built with `createSearchAdapterFromEnv`) with `search: { provider: "meili-env" }` on runProdApp, runWorkerApp and runDevApp.
  -->
- 34cf35e: `*.build.integration.test.ts` is its own test class, run by `kumiko-testing integration --build`.
  <!-- kumiko-changes
  feature: testing
  type: improvement
  title: Build tests get their own class and budget
  detail: Integration tests that run bun install, a build or a Docker image in a subprocess move to `*.build.integration.test.ts`. `kumiko-testing integration` skips them, `kumiko-testing integration --build` runs only them with `TEST_TIMEOUT_MS.build` (180 s), and `test:build` is a known app script. Apps run them in their own CI job instead of the normal integration lane, so a registry stall no longer slows every pull request.
  -->
- 34cf35e: `bin/kumiko.ts` is a managed file, and `schema apply` wires KMS before it applies any migration.
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: bin/kumiko.ts is managed by kumiko sync-managed
  detail: `kumiko sync-managed` renders `bin/kumiko.ts` from a template. The file runs `runStandaloneCli` with `FEATURES` from `kumiko/schema.ts`, `envSchema` from `bin/env-schema.ts` and `rowLevelSecurity` from `kumiko.config.ts`, and `kmsMode` from `kumiko.config.ts`. Every app gets the schema, consumer and events commands with the same KMS slots. Existing apps export `envSchema` from `bin/env-schema.ts` and adopt the file with `kumiko sync-managed --adopt --write`. `runStandaloneCli` and `runSchemaCli` accept `kmsMode`; with `"required"` `schema apply` exits 1 when the KMS env is missing. `schema apply` with `features` now resolves the KMS wiring before it applies migrations, so a missing or broken KMS env leaves the database untouched instead of failing after the migrations.
  migration: Existing apps export `envSchema` from `bin/env-schema.ts` and adopt `bin/kumiko.ts` with `kumiko sync-managed --adopt --write`.
  -->
- 34cf35e: `setupAppTestStack` with `registryTables: false` no longer fails at boot when a tier-engine feature is mounted, also together with `featureToggles: true`. The tier gate preloads `read_tier_assignments` while the stack is built, so the unpushed table broke every app test that leaves tables absent on purpose (for example to make the tier-sync step fail and prove the Stripe retry self-heal). With `registryTables: false` the stack now skips the tier gate, as it did before the gate was added to app test stacks.
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: setupAppTestStack with registryTables false boots with a mounted tier-engine
  detail: The tier gate preloads `read_tier_assignments` while the stack is built, so `setupAppTestStack(features, { registryTables: false })` failed at boot as soon as a tier-engine with a tierMap was mounted. With `registryTables: false` the stack now skips the tier gate, and with `featureToggles: true` also the operator toggles, whose runtime preloads its table the same way.
  -->
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [49e723e]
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
- Updated dependencies [49e723e]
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
- Updated dependencies [34cf35e]
- Updated dependencies [cdbf386]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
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
- Updated dependencies [34cf35e]
- Updated dependencies [f144056]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [4bc40f3]
- Updated dependencies [4bc40f3]
- Updated dependencies [4bc40f3]
- Updated dependencies [e9d5559]
- Updated dependencies [4bc40f3]
- Updated dependencies [6f043fa]
- Updated dependencies [34cf35e]
- Updated dependencies [a44b984]
- Updated dependencies [99da456]
- Updated dependencies [34cf35e]
- Updated dependencies [007d227]
- Updated dependencies [a44b984]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [3f3bb46]
- Updated dependencies [4bc40f3]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
- Updated dependencies [34cf35e]
  - @cosmicdrift/kumiko-bundled-features@0.425.0
  - @cosmicdrift/kumiko-guards@0.425.0
  - @cosmicdrift/kumiko-framework@0.425.0
  - @cosmicdrift/kumiko-renderer@0.425.0
  - @cosmicdrift/kumiko-testing@0.425.0
  - @cosmicdrift/kumiko-server-runtime@0.425.0
  - @cosmicdrift/kumiko-types@0.425.0
  - @cosmicdrift/kumiko-feature-ast@0.425.0

## 0.424.1

### Patch Changes

- 3bcef0e: Apps can register their own login methods that the framework turns into a session.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: custom login methods via session-exchange handlers
  detail: `auth.sessionExchangeHandlers` maps a method name to an anonymous write handler that verifies the identity itself (for example an Apple or Google ID token) and returns `{ kind: "auth-session", session }`. The new public route `POST /auth/session-exchange` runs the handler and mints the session like `/auth/login`, including cookies. The login rate limiter counts per IP and method and is not reset on success. Only listed handlers can issue a session. The route's rate limit (IP + method, no reset) reuses the login limiter unless `auth.sessionExchangeRateLimit` sets another one or `null`. The new `sessionForVerifiedUser` helper from auth-email-password runs the login gates (account status, membership choice, claims) after the identity proof, with a verified-email requirement for email lookups, without password or lockout gates. Boot aborts when `auth-mfa` is mounted together with `sessionExchangeHandlers`, since the exchange cannot enforce a second factor yet.
  -->
- Updated dependencies [3bcef0e]
- Updated dependencies [3116b76]
- Updated dependencies [557fd97]
- Updated dependencies [3bcef0e]
  - @cosmicdrift/kumiko-bundled-features@0.424.1
  - @cosmicdrift/kumiko-renderer@0.424.1
  - @cosmicdrift/kumiko-types@0.424.1
  - @cosmicdrift/kumiko-framework@0.424.1
  - @cosmicdrift/kumiko-server-runtime@0.424.1
  - @cosmicdrift/kumiko-renderer-mail-html@0.424.1
  - @cosmicdrift/kumiko-testing@0.424.1
  - @cosmicdrift/kumiko-feature-ast@0.424.1
  - @cosmicdrift/kumiko-guards@0.424.1

## 0.424.0

### Patch Changes

- Updated dependencies [acd7c43]
- Updated dependencies [acd7c43]
- Updated dependencies [5a59a54]
- Updated dependencies [acd7c43]
- Updated dependencies [acd7c43]
- Updated dependencies [acd7c43]
- Updated dependencies [acd7c43]
  - @cosmicdrift/kumiko-renderer@0.424.0
  - @cosmicdrift/kumiko-bundled-features@0.424.0
  - @cosmicdrift/kumiko-framework@0.424.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.424.0
  - @cosmicdrift/kumiko-server-runtime@0.424.0
  - @cosmicdrift/kumiko-testing@0.424.0
  - @cosmicdrift/kumiko-feature-ast@0.424.0
  - @cosmicdrift/kumiko-guards@0.424.0
  - @cosmicdrift/kumiko-types@0.424.0

## 0.423.0

### Patch Changes

- e06bf70: `kumiko-build` writes the `dist-server` lockfile without network access. The app `bun.lock` is rewritten to the `dist-server` root dependencies (its `overrides` stay and are mirrored into `dist-server/package.json`) before `bun install --lockfile-only`, so bun resolves every locked package from the lock instead of registry manifests; build pods without internet no longer hang there. `postgres` and `pino-pretty` are no longer unconditional runtime dependencies: they land in `dist-server/package.json` only when a bundled file imports them or the app declares them.
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: kumiko-build writes the server lockfile without network
  detail: The dist-server lockfile is derived from the app lock alone, so builds in environments without internet access no longer hang on registry lookups. Packages missing from the app lock still resolve through the registry.
  migration: Apps that run with LOG_FORMAT=pretty in production must declare pino-pretty as a dependency; dist-server no longer installs it by default.
  -->
- 3261e59: Client bundles set zod to `jitless` before any code runs. zod tested `new Function` once to choose its parser, and under the default `script-src 'self'` CSP Chrome reported that test as a blocked `eval` in the DevTools issues panel. The parser zod uses is unchanged, because the CSP already blocked its JIT path.
  
  <!-- kumiko-changes
  feature: server-runtime
  type: fix
  title: No more CSP eval warning in the browser
  detail: The web client no longer triggers the DevTools message "Content Security Policy of your site blocks the use of 'eval' in JavaScript". Nothing to change in the app; rebuild with this version.
  -->
- Updated dependencies [ed97ac9]
- Updated dependencies [ed97ac9]
- Updated dependencies [ed97ac9]
- Updated dependencies [900d7b0]
- Updated dependencies [3261e59]
  - @cosmicdrift/kumiko-bundled-features@0.423.0
  - @cosmicdrift/kumiko-framework@0.423.0
  - @cosmicdrift/kumiko-renderer@0.423.0
  - @cosmicdrift/kumiko-server-runtime@0.423.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.423.0
  - @cosmicdrift/kumiko-testing@0.423.0
  - @cosmicdrift/kumiko-feature-ast@0.423.0
  - @cosmicdrift/kumiko-guards@0.423.0
  - @cosmicdrift/kumiko-types@0.423.0

## 0.422.0

### Patch Changes

- Updated dependencies [76880fe]
- Updated dependencies [bc3e5fd]
- Updated dependencies [8231064]
  - @cosmicdrift/kumiko-bundled-features@0.422.0
  - @cosmicdrift/kumiko-renderer@0.422.0
  - @cosmicdrift/kumiko-types@0.422.0
  - @cosmicdrift/kumiko-framework@0.422.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.422.0
  - @cosmicdrift/kumiko-server-runtime@0.422.0
  - @cosmicdrift/kumiko-testing@0.422.0
  - @cosmicdrift/kumiko-feature-ast@0.422.0
  - @cosmicdrift/kumiko-guards@0.422.0

## 0.421.0

### Minor Changes

- 94ce33c: `runProdApp` and `runDevApp` take `previewLogin: { loginKey }`: `GET /__kumiko/preview-login?exp=<epoch-seconds>&sig=<hex>` signs the bootstrap owner in (302 to `/`, the normal auth cookies) when `sig` is the hex HMAC-SHA256 of `kumiko-preview-login:<exp>` under `loginKey` and `exp` lies at most about 90 seconds ahead; anything else answers 403, and the route is absent without the option. `seeds.bootstrapAdminFromEnv` takes `ensureRoles: true`, which adds roles that `roles` gained after the first boot to the owner's existing membership on every boot (additive, through the event-store executor, no event when nothing is missing). A membership whose roles a person changed since is left alone. The preview login issues an owner session without the MFA gate: set `loginKey` only on preview deployments, never on a live deploy.
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: Studio preview login and owner role top-up
  detail: `previewLogin: { loginKey }` on runProdApp and runDevApp mounts a signed, short-lived link that signs the bootstrap owner in without a password. `bootstrapAdminFromEnv: { ensureRoles: true }` adds newly declared `roles` to the owner's existing membership on every boot.
  -->

### Patch Changes

- Updated dependencies [94ce33c]
  - @cosmicdrift/kumiko-framework@0.421.0
  - @cosmicdrift/kumiko-bundled-features@0.421.0
  - @cosmicdrift/kumiko-server-runtime@0.421.0
  - @cosmicdrift/kumiko-feature-ast@0.421.0
  - @cosmicdrift/kumiko-guards@0.421.0
  - @cosmicdrift/kumiko-renderer@0.421.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.421.0
  - @cosmicdrift/kumiko-testing@0.421.0
  - @cosmicdrift/kumiko-types@0.421.0

## 0.420.0

### Patch Changes

- 44819e6: The `bun dev` welcome banner is in English, and booting a persistent dev DB no longer logs one line per projection table that already exists.
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: English welcome banner and a quieter dev boot
  detail: The welcome banner of scaffolded apps mixed German and English ("kumiko-app läuft", "Login als"). It now reads "Kumiko app running", "Login" and "Add a feature". The stack no longer prints "table … already exists, skipping create" for every projection table on each boot.
  -->
- Updated dependencies [ac5f57f]
- Updated dependencies [44819e6]
- Updated dependencies [cc4aeb4]
- Updated dependencies [c8da12e]
- Updated dependencies [c8da12e]
- Updated dependencies [cb56293]
- Updated dependencies [cce0ca1]
- Updated dependencies [2f9a416]
- Updated dependencies [253b33a]
- Updated dependencies [3cbb084]
- Updated dependencies [4640dba]
- Updated dependencies [44819e6]
  - @cosmicdrift/kumiko-types@0.420.0
  - @cosmicdrift/kumiko-framework@0.420.0
  - @cosmicdrift/kumiko-renderer@0.420.0
  - @cosmicdrift/kumiko-testing@0.420.0
  - @cosmicdrift/kumiko-bundled-features@0.420.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.420.0
  - @cosmicdrift/kumiko-feature-ast@0.420.0
  - @cosmicdrift/kumiko-guards@0.420.0
  - @cosmicdrift/kumiko-server-runtime@0.420.0

## 0.419.0

### Patch Changes

- Updated dependencies [9d30dab]
- Updated dependencies [672049d]
  - @cosmicdrift/kumiko-bundled-features@0.419.0
  - @cosmicdrift/kumiko-framework@0.419.0
  - @cosmicdrift/kumiko-renderer@0.419.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.419.0
  - @cosmicdrift/kumiko-server-runtime@0.419.0
  - @cosmicdrift/kumiko-testing@0.419.0
  - @cosmicdrift/kumiko-feature-ast@0.419.0
  - @cosmicdrift/kumiko-guards@0.419.0
  - @cosmicdrift/kumiko-types@0.419.0

## 0.418.0

### Patch Changes

- 21f0119: The deploy Dockerfile builds for arm64 and amd64.
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: Deploy Dockerfile runs bun on the build platform
  detail: The managed `deploy/Dockerfile` runs every bun step in a `--platform=$BUILDPLATFORM` stage. A new `deps` stage installs the server bundle's production dependencies with `--os=linux --cpu=<x64|arm64>` for the target, and the runtime stage only copies them. An amd64 image built on arm64 runners therefore never runs bun under QEMU, where it aborts. The managed public CI workflow builds `linux/arm64,linux/amd64`. Apps pick it up with `kumiko sync-managed --write`.
  -->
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
- Updated dependencies [e9a7d69]
- Updated dependencies [d7d1009]
- Updated dependencies [11bc811]
- Updated dependencies [aa8ee93]
- Updated dependencies [aa8ee93]
- Updated dependencies [aa8ee93]
- Updated dependencies [aa8ee93]
- Updated dependencies [01224e7]
- Updated dependencies [01224e7]
  - @cosmicdrift/kumiko-framework@0.418.0
  - @cosmicdrift/kumiko-types@0.418.0
  - @cosmicdrift/kumiko-renderer@0.418.0
  - @cosmicdrift/kumiko-bundled-features@0.418.0
  - @cosmicdrift/kumiko-feature-ast@0.418.0
  - @cosmicdrift/kumiko-testing@0.418.0
  - @cosmicdrift/kumiko-guards@0.418.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.418.0
  - @cosmicdrift/kumiko-server-runtime@0.418.0

## 0.417.0

### Patch Changes

- b13dd37: `kumiko-upgrade --apply` now switches `bin/main.ts` and `bin/kumiko.ts` of apps scaffolded before 0.416.0 to the Key Manager ciphertext wiring.
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: kumiko-upgrade migrates older scaffolds to Key Manager ciphertext keys
  detail: The `scaffold-kms-mode` codemod replaces `requireKmsWiring` in the production branch of `bin/main.ts` with `{ kmsMode: "required" as const }` and lets `schema apply` in `bin/kumiko.ts` also resolve the slots of `kmsEnvSchema`. It only rewrites the exact scaffold form; a hand-edited file is left as it is and reported as manual.
  codemod: scripts/codemod/scaffold-kms-mode.ts
  -->
- Updated dependencies [0c6142d]
- Updated dependencies [b969c3e]
- Updated dependencies [6d80f27]
- Updated dependencies [b13dd37]
- Updated dependencies [4e7aa1c]
- Updated dependencies [e79f754]
- Updated dependencies [134338c]
  - @cosmicdrift/kumiko-server-runtime@0.417.0
  - @cosmicdrift/kumiko-renderer@0.417.0
  - @cosmicdrift/kumiko-types@0.417.0
  - @cosmicdrift/kumiko-framework@0.417.0
  - @cosmicdrift/kumiko-bundled-features@0.417.0
  - @cosmicdrift/kumiko-feature-ast@0.417.0
  - @cosmicdrift/kumiko-testing@0.417.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.417.0
  - @cosmicdrift/kumiko-guards@0.417.0

## 0.416.0

### Patch Changes

- 743a45a: Scaffolded apps now boot and run `schema apply` in production when the KMS keys arrive only as Key Manager ciphertext (`PLATFORM_KEK_CIPHERTEXT`, `KUMIKO_BLIND_INDEX_KEY_CIPHERTEXT`).
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: Scaffolded apps accept Key Manager ciphertext keys in production
  detail: The generated `bin/main.ts` (demo and blank starter) boots production with `kmsMode: "required"` instead of the sync `requireKmsWiring`, which rejected every `*_CIPHERTEXT` key; local boots keep `resolveKmsWiring`. The generated `bin/kumiko.ts` passes `schema apply` the slots of `kmsEnvSchema` in addition to the app's own, so the migrate step resolves the same keys as the server. Existing apps scaffolded before this release keep their old files; copy both changes by hand if they receive ciphertext keys.
  -->
- Updated dependencies [934172f]
- Updated dependencies [934172f]
- Updated dependencies [934172f]
- Updated dependencies [add54f1]
- Updated dependencies [add54f1]
- Updated dependencies [add54f1]
- Updated dependencies [d147995]
- Updated dependencies [add54f1]
- Updated dependencies [add54f1]
- Updated dependencies [add54f1]
- Updated dependencies [add54f1]
- Updated dependencies [a9a6c05]
- Updated dependencies [ea3ab4d]
- Updated dependencies [add54f1]
  - @cosmicdrift/kumiko-bundled-features@0.416.0
  - @cosmicdrift/kumiko-types@0.416.0
  - @cosmicdrift/kumiko-framework@0.416.0
  - @cosmicdrift/kumiko-renderer@0.416.0
  - @cosmicdrift/kumiko-guards@0.416.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.416.0
  - @cosmicdrift/kumiko-server-runtime@0.416.0
  - @cosmicdrift/kumiko-testing@0.416.0
  - @cosmicdrift/kumiko-feature-ast@0.416.0

## 0.415.0

### Patch Changes

- Updated dependencies [7d4d98b]
- Updated dependencies [e701e18]
- Updated dependencies [c8f6862]
- Updated dependencies [936c2fa]
- Updated dependencies [936c2fa]
- Updated dependencies [9e86e17]
- Updated dependencies [e701e18]
- Updated dependencies [175e232]
- Updated dependencies [0dde660]
- Updated dependencies [6f8efad]
- Updated dependencies [b56f27a]
- Updated dependencies [175e232]
- Updated dependencies [fe78a93]
- Updated dependencies [e3ad367]
- Updated dependencies [1a8b340]
- Updated dependencies [0c06c90]
- Updated dependencies [7aae1af]
- Updated dependencies [4ba9300]
- Updated dependencies [98e82ff]
- Updated dependencies [dec0521]
- Updated dependencies [4e4a883]
- Updated dependencies [36c874d]
- Updated dependencies [793b9df]
- Updated dependencies [b018a5d]
- Updated dependencies [30b6b2b]
- Updated dependencies [748a1cf]
- Updated dependencies [939c0cb]
- Updated dependencies [09348da]
- Updated dependencies [9db048a]
- Updated dependencies [ec48537]
- Updated dependencies [cabb8f3]
- Updated dependencies [61b69e7]
- Updated dependencies [2891f68]
- Updated dependencies [50447ab]
- Updated dependencies [34e38a0]
- Updated dependencies [725216a]
- Updated dependencies [a4e9adf]
- Updated dependencies [bc16118]
- Updated dependencies [4319b98]
- Updated dependencies [fa35300]
- Updated dependencies [0590bc7]
- Updated dependencies [607c71e]
  - @cosmicdrift/kumiko-framework@0.415.0
  - @cosmicdrift/kumiko-renderer@0.415.0
  - @cosmicdrift/kumiko-types@0.415.0
  - @cosmicdrift/kumiko-feature-ast@0.415.0
  - @cosmicdrift/kumiko-bundled-features@0.415.0
  - @cosmicdrift/kumiko-testing@0.415.0
  - @cosmicdrift/kumiko-server-runtime@0.415.0
  - @cosmicdrift/kumiko-guards@0.415.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.415.0

## 0.414.0

### Patch Changes

- 6604fad: Scaffold and typecheck use `bun check` (requires Bun 1.4.4 or newer).
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: Scaffolded apps typecheck with bun check
  detail: The typecheck script of newly scaffolded apps and of the framework workspace now runs `bun check --no-script` instead of `tsc --noEmit`, which needs Bun 1.4.4 or newer. Existing apps keep their script until they change it.
  -->
- 3aef6a9: `screenShortId` is exported from the engine barrel, helpdesk tables get indexes, an agent tool call can read global entities, legacy contact data is exported, erased and expired from the event log, `providerTexts` take a per-provider refund link, and only a SystemAdmin can start or see paid system-check probes.
  
  <!-- kumiko-changes
  feature: readiness
  type: breaking
  title: includePaid from a non-SystemAdmin is rejected
  detail: `readiness:write:run-probes` ignored the role of the caller for `includePaid`, so any TenantAdmin could trigger paid probes. A TenantAdmin that sends `includePaid: true` now gets `access_denied` and no run is started. `readiness:query:latest-summary` reports `hasPaidProbes` as false for everyone but a SystemAdmin, so the paid action on the system check screen is only offered to a SystemAdmin.
  migration: |
    Send `includePaid: true` only from a SystemAdmin session. Apps with their own button for the paid run must show it to a SystemAdmin only; a TenantAdmin request with `includePaid` now fails instead of running the free probes.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Agent tool calls can read global entities
  detail: The generated list and detail query of a system-scoped feature that serves an entity with tenancy `global` (a catalog or lookup table) was refused inside an agent tool call with `agent.tool_not_allowed`. Such a read now runs with the caller's tenant scope; the system-scope default rate limit still applies. This only holds for the entity convention handlers without an `escapeHatch`; hand-written queries, queries with an `escapeHatch` (e.g. `systemIdentity`), other entities and every write handler are still refused for agents.
  -->
  
  <!-- kumiko-changes
  feature: helpdesk
  type: fix
  title: Legacy contact data is exported, erased and expired from the event log
  detail: The user-data hooks for requests stored under the former contact names read the dropped `read_contact_requests` and `read_contact_replies` tables, so the export failed and the forget run reported an error on an app that never had those tables. They now fold the `contact-request` and `contact-reply` event streams instead: the export lists the requests of the user (by user id, or by verified email for anonymous ones) with their replies, the forget run purges attachments, erases the record keys and archives the streams. A new maintenance job `helpdesk:job:legacy-contact-retention` applies the retention period to old legacy requests and replies. Deleting a user also erases the notes written on their helpdesk requests and legacy requests.
  -->
  
  <!-- kumiko-changes
  feature: helpdesk
  type: improvement
  title: HELPDESK_REQUEST_ENTITY is exported from the helpdesk entry
  detail: `HELPDESK_REQUEST_ENTITY` comes from `@cosmicdrift/kumiko-bundled-features/helpdesk` next to the other helpdesk constants.
  -->
  
  <!-- kumiko-changes
  feature: helpdesk
  type: improvement
  title: Indexes for helpdesk requests and replies
  detail: All helpdesk rows live in the system tenant, so the tenant index selected nothing. `read_helpdesk_requests` gets indexes on (tenant_id, status) and (tenant_id, reporter_user_id), `read_helpdesk_replies` on (tenant_id, request_id).
  migration: |
    Run `bun kumiko-schema generate` in the app to pick up the new indexes.
  -->
  
  <!-- kumiko-changes
  feature: billing-foundation
  type: improvement
  title: providerTexts take a refund link per provider
  detail: `consumerProtection.providerTexts[provider].refundLink` (one link, or one per consent locale) replaces `legalLinks.refund` for that provider; a provider without it falls back to `legalLinks.refund`. It is validated like `legalLinks`, shown next to the other links while that provider is selected in the checkout dialog, and with `documentsAcknowledgement` it selects the text variant and the consent text version of that provider. `billing-plans` lists the override under `providers[].consumerProtection`.
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: The stripe boot option passes clientConfig
  detail: `billing: { stripe: { clientConfig } }` is handed to the subscription-stripe feature, so an app can set the Stripe client configuration (API version, retries, host) from the boot options.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: Deploy Dockerfile template no longer mentions migrate-step.sh
  detail: The comment in `deploy/Dockerfile.template` named a compose-host migrate step that the scaffold does not generate. It now only names the migrate-db initContainer of the k3s deployment.
  -->
- 2ac9914: Web apps can be installed as a PWA and keep their shell offline through one `pwa` option on `runProdApp` and the dev server.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: pwa option: web manifest, own service worker, one-time install hint
  detail: `runProdApp`, `runDevApp` and `createKumikoServer` take `pwa: { name, shortName, themeColor, backgroundColor, icons: [{ src, sizes, type?, purpose? }] }` (type `PwaOptions` from `@cosmicdrift/kumiko-server-runtime/pwa`); pass it to both servers. Icon `src` must be a same-origin path, otherwise the boot fails; in production `pwa` needs `staticDir`. The server answers `GET /manifest.webmanifest` (`application/manifest+json`) and a generated `GET /sw.js` (`no-cache`), both ahead of app routes and files, and adds manifest link, theme-color, Apple home-screen tags, apple-touch-icon and `<meta name="kumiko-pwa-sw">` to every HTML shell. The worker precaches `/`, manifest, icons and the build's bundles under a cache name derived from build id, bundles and options, serves `/assets/*` cache-first, other shell files network-first, navigations network-first with the cached shell only when offline, and never handles `/api/`, `/sse/`, `/auth/`, SSE, non-GET or cross-origin requests; activate drops older `kumiko-pwa-` caches. The web client registers the worker only when the meta is present and shows a dismissible one-time install hint (iOS: Share then Add to Home Screen; elsewhere the deferred `beforeinstallprompt`), never when running standalone. New i18n keys `kumiko.pwa.install-hint`, `kumiko.pwa.install-hint-ios`, `kumiko.pwa.install`, `kumiko.pwa.dismiss` in en, de, es, fr, it. Without `pwa` nothing changes and existing service workers stay registered. `/manifest.json` remains the build's asset map. Recipe: `samples/recipes/pwa-shell`.
  -->
- d49f073: The dev server measures file changes against the filesystem clock, drops closed reload clients and kills the Tailwind watcher when boot fails; the feature-ast codemods report the forms they cannot rewrite and skip needless work.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: dev-server watcher, reload and boot cleanup; feature-ast codemod coverage
  detail: The dev-server file watcher takes its restart baseline from a probe file's mtime instead of Date.now(), so coarse or skewed filesystem clocks no longer swallow real schema edits. A cancelled /_reload stream removes its own client from the hub. A failed createKumikoServer boot kills the Tailwind --watch child it already started. The feature-ast-package codemod reports `export *`, element-access and destructuring reads of the old engine namespace, and dynamic import or import-type of the old module as manual sites, and skips the source walk for packages that already declare feature-ast. The ctx-namespaces codemod reports a structural context type that other parameters, mocks or references also use instead of rewriting it half way, and caches the per-parameter analysis. collectSourceFiles keeps honouring .gitignore per file when a submodule path makes the batch `git check-ignore` fail. The probe file sits in the watched directory, and a failed dev-server boot after the stop function exists tears the server down through it.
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
- Updated dependencies [d205705]
- Updated dependencies [4e33f01]
- Updated dependencies [896dc21]
- Updated dependencies [9d88ba0]
- Updated dependencies [564fb1f]
- Updated dependencies [258c2e0]
- Updated dependencies [f0c33c6]
- Updated dependencies [896dc21]
- Updated dependencies [26c19e5]
- Updated dependencies [896dc21]
- Updated dependencies [d3e8558]
- Updated dependencies [d3474b9]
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
- Updated dependencies [c6379e6]
- Updated dependencies [e0ec0b6]
- Updated dependencies [b8599af]
- Updated dependencies [c7fd68e]
- Updated dependencies [8ed713c]
- Updated dependencies [5ee88f6]
- Updated dependencies [9d88ba0]
- Updated dependencies [2ac9914]
- Updated dependencies [b766f7b]
- Updated dependencies [9d88ba0]
- Updated dependencies [896dc21]
- Updated dependencies [15412c7]
- Updated dependencies [227c31e]
- Updated dependencies [ba9a383]
- Updated dependencies [f5e673d]
- Updated dependencies [227c31e]
- Updated dependencies [bbf126a]
- Updated dependencies [ba9a383]
- Updated dependencies [b1379a6]
- Updated dependencies [ba9a383]
- Updated dependencies [e4ca30c]
- Updated dependencies [e795fd9]
- Updated dependencies [25cc04c]
- Updated dependencies [762ca19]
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
- Updated dependencies [1f8ff6f]
- Updated dependencies [298da75]
- Updated dependencies [4ae2115]
- Updated dependencies [f504e08]
- Updated dependencies [a24a7e3]
- Updated dependencies [525a3d3]
- Updated dependencies [9708601]
- Updated dependencies [3c4d034]
- Updated dependencies [c0353fd]
- Updated dependencies [d49f073]
- Updated dependencies [713af52]
- Updated dependencies [6bab678]
- Updated dependencies [a5da9b5]
- Updated dependencies [9afe1cb]
- Updated dependencies [fe4ebe3]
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
- Updated dependencies [f972e66]
- Updated dependencies [8e8da00]
- Updated dependencies [bcfcdd6]
- Updated dependencies [f152b8f]
- Updated dependencies [b6f57e0]
- Updated dependencies [f1f22e1]
- Updated dependencies [8269315]
- Updated dependencies [1c618b6]
- Updated dependencies [fed1e32]
- Updated dependencies [99bca8f]
- Updated dependencies [9bff1f2]
- Updated dependencies [911d5de]
- Updated dependencies [283f9a5]
- Updated dependencies [5406d5d]
- Updated dependencies [99799bf]
- Updated dependencies [1a5a9ca]
- Updated dependencies [59c5a67]
- Updated dependencies [c4c28b5]
- Updated dependencies [b8599af]
- Updated dependencies [9d88ba0]
- Updated dependencies [896dc21]
- Updated dependencies [b27b2c7]
- Updated dependencies [ae7f685]
- Updated dependencies [39d9e93]
- Updated dependencies [e663fd4]
- Updated dependencies [dc3cde7]
- Updated dependencies [f2ed11b]
  - @cosmicdrift/kumiko-bundled-features@0.414.0
  - @cosmicdrift/kumiko-framework@0.414.0
  - @cosmicdrift/kumiko-types@0.414.0
  - @cosmicdrift/kumiko-renderer@0.414.0
  - @cosmicdrift/kumiko-server-runtime@0.414.0
  - @cosmicdrift/kumiko-guards@0.414.0
  - @cosmicdrift/kumiko-feature-ast@0.414.0
  - @cosmicdrift/kumiko-testing@0.414.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.414.0

## 0.413.1

### Patch Changes

- Updated dependencies [495ebf3]
- Updated dependencies [b2d9939]
- Updated dependencies [d2db585]
- Updated dependencies [cd65eb5]
  - @cosmicdrift/kumiko-renderer@0.413.1
  - @cosmicdrift/kumiko-bundled-features@0.413.1
  - @cosmicdrift/kumiko-types@0.413.1
  - @cosmicdrift/kumiko-framework@0.413.1
  - @cosmicdrift/kumiko-renderer-mail-html@0.413.1
  - @cosmicdrift/kumiko-server-runtime@0.413.1
  - @cosmicdrift/kumiko-testing@0.413.1
  - @cosmicdrift/kumiko-feature-ast@0.413.1
  - @cosmicdrift/kumiko-guards@0.413.1

## 0.413.0

### Patch Changes

- Updated dependencies [06dfdb4]
- Updated dependencies [bc3aea0]
- Updated dependencies [0626fb7]
- Updated dependencies [b6c876d]
  - @cosmicdrift/kumiko-framework@0.413.0
  - @cosmicdrift/kumiko-bundled-features@0.413.0
  - @cosmicdrift/kumiko-renderer@0.413.0
  - @cosmicdrift/kumiko-feature-ast@0.413.0
  - @cosmicdrift/kumiko-guards@0.413.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.413.0
  - @cosmicdrift/kumiko-server-runtime@0.413.0
  - @cosmicdrift/kumiko-testing@0.413.0
  - @cosmicdrift/kumiko-types@0.413.0

## 0.412.0

### Patch Changes

- Updated dependencies [5d9b870]
- Updated dependencies [f155fcb]
- Updated dependencies [93aba34]
- Updated dependencies [348275a]
- Updated dependencies [84dd88f]
- Updated dependencies [f6a8fa7]
  - @cosmicdrift/kumiko-types@0.412.0
  - @cosmicdrift/kumiko-framework@0.412.0
  - @cosmicdrift/kumiko-bundled-features@0.412.0
  - @cosmicdrift/kumiko-testing@0.412.0
  - @cosmicdrift/kumiko-feature-ast@0.412.0
  - @cosmicdrift/kumiko-guards@0.412.0
  - @cosmicdrift/kumiko-renderer@0.412.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.412.0
  - @cosmicdrift/kumiko-server-runtime@0.412.0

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
- Updated dependencies [397c7d6]
- Updated dependencies [7985ab1]
- Updated dependencies [397c7d6]
- Updated dependencies [397c7d6]
- Updated dependencies [2ade68f]
- Updated dependencies [2ade68f]
  - @cosmicdrift/kumiko-bundled-features@0.411.0
  - @cosmicdrift/kumiko-types@0.411.0
  - @cosmicdrift/kumiko-framework@0.411.0
  - @cosmicdrift/kumiko-renderer@0.411.0
  - @cosmicdrift/kumiko-server-runtime@0.411.0
  - @cosmicdrift/kumiko-testing@0.411.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.411.0
  - @cosmicdrift/kumiko-feature-ast@0.411.0
  - @cosmicdrift/kumiko-guards@0.411.0

## 0.410.0

### Patch Changes

- Updated dependencies [f51a369]
  - @cosmicdrift/kumiko-types@0.410.0
  - @cosmicdrift/kumiko-framework@0.410.0
  - @cosmicdrift/kumiko-feature-ast@0.410.0
  - @cosmicdrift/kumiko-bundled-features@0.410.0
  - @cosmicdrift/kumiko-renderer@0.410.0
  - @cosmicdrift/kumiko-guards@0.410.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.410.0
  - @cosmicdrift/kumiko-server-runtime@0.410.0
  - @cosmicdrift/kumiko-testing@0.410.0

## 0.409.0

### Patch Changes

- Updated dependencies [1eecc1d]
- Updated dependencies [4161aa8]
- Updated dependencies [dcca36c]
- Updated dependencies [a8e08cf]
- Updated dependencies [6a8a07e]
- Updated dependencies [d2a1b3d]
- Updated dependencies [fb68269]
- Updated dependencies [61cb538]
- Updated dependencies [44d85e4]
- Updated dependencies [86e7f73]
- Updated dependencies [2aacb01]
- Updated dependencies [6181f9e]
- Updated dependencies [6056229]
- Updated dependencies [8c2c032]
- Updated dependencies [246fde6]
- Updated dependencies [61cb538]
- Updated dependencies [86e7f73]
- Updated dependencies [ad58cf2]
- Updated dependencies [ee30e47]
- Updated dependencies [248f1f4]
- Updated dependencies [2e426bf]
- Updated dependencies [3d2702d]
- Updated dependencies [ef46965]
- Updated dependencies [41c8953]
- Updated dependencies [a9c8650]
- Updated dependencies [b210415]
- Updated dependencies [e16a825]
- Updated dependencies [8903ae3]
- Updated dependencies [8a11519]
- Updated dependencies [4f4c995]
- Updated dependencies [d680b38]
- Updated dependencies [d5eeccf]
- Updated dependencies [7433534]
  - @cosmicdrift/kumiko-types@0.409.0
  - @cosmicdrift/kumiko-framework@0.409.0
  - @cosmicdrift/kumiko-renderer@0.409.0
  - @cosmicdrift/kumiko-bundled-features@0.409.0
  - @cosmicdrift/kumiko-guards@0.409.0
  - @cosmicdrift/kumiko-feature-ast@0.409.0
  - @cosmicdrift/kumiko-server-runtime@0.409.0
  - @cosmicdrift/kumiko-testing@0.409.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.409.0

## 0.408.0

### Patch Changes

- d7a16a4: Duplicate cleanup round 4: repeated code moves into shared helpers without behavior changes, and four small helpers that apps had copied become public exports. Static files ending in .webp are now served as image/webp.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: findEntity is exported from the engine entry point
  detail: findEntity(features, entityName) from @cosmicdrift/kumiko-framework/engine returns the entity definition a mounted feature declares under that name, or undefined. It reads the raw feature definitions, not the merged registry entity map. Internal duplicates in logging, jobs, metrics, event consumers, transactions, dispatch and the role projection now share helpers; messages and behavior are unchanged.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: toggleSetMember helper
  detail: toggleSetMember(set, value) from @cosmicdrift/kumiko-renderer returns a new Set with value removed if it was present and added if it was not. The input set is not changed, so it fits React state updaters for expanded or collapsed ids.
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: writeStaticHtmlPages and webp content type
  detail: writeStaticHtmlPages(outDir, pages) from @cosmicdrift/kumiko-server-runtime writes each { path, html } to <outDir>/<path>/index.html (an empty path writes <outDir>/index.html) and creates the directories. Before writing anything it rejects absolute paths, backslashes and ".." segments. Apps that render marketing pages per locale into dist/pages can use it instead of their own node:fs code. The prod static file server now answers .webp files with content-type image/webp instead of application/octet-stream.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: webp content type for public files
  detail: The dev server serves .webp files from public/ with content-type image/webp, the same as prod.
  -->
  
  <!-- kumiko-changes
  feature: tier-engine
  type: improvement
  title: capsForTierFromMap
  detail: capsForTierFromMap(tierMap, isTierName, defaultTier) returns a capsForTier function for createTierResolver. An unknown tier name falls back to defaultTier; if the map has no entry for the resolved name it throws. Apps with a hand-written capsForTier over their tier map can switch to it.
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: No-Direct-Fs allowlists the static page writer
  detail: packages/server-runtime/src/static-html-pages.ts is on the No-Direct-Fs allowlist, next to run-prod-app-static-files.ts. It writes build output under the caller's outDir and checks page paths for traversal.
  -->
- Updated dependencies [4a1ddd6]
- Updated dependencies [d7a16a4]
  - @cosmicdrift/kumiko-bundled-features@0.408.0
  - @cosmicdrift/kumiko-framework@0.408.0
  - @cosmicdrift/kumiko-renderer@0.408.0
  - @cosmicdrift/kumiko-server-runtime@0.408.0
  - @cosmicdrift/kumiko-guards@0.408.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.408.0
  - @cosmicdrift/kumiko-testing@0.408.0
  - @cosmicdrift/kumiko-feature-ast@0.408.0
  - @cosmicdrift/kumiko-types@0.408.0

## 0.407.0

### Patch Changes

- Updated dependencies [0929505]
- Updated dependencies [5da2b15]
- Updated dependencies [452d7fa]
  - @cosmicdrift/kumiko-framework@0.407.0
  - @cosmicdrift/kumiko-bundled-features@0.407.0
  - @cosmicdrift/kumiko-feature-ast@0.407.0
  - @cosmicdrift/kumiko-guards@0.407.0
  - @cosmicdrift/kumiko-renderer@0.407.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.407.0
  - @cosmicdrift/kumiko-server-runtime@0.407.0
  - @cosmicdrift/kumiko-testing@0.407.0
  - @cosmicdrift/kumiko-types@0.407.0

## 0.406.0

### Patch Changes

- Updated dependencies [bba71a9]
- Updated dependencies [bba71a9]
  - @cosmicdrift/kumiko-framework@0.406.0
  - @cosmicdrift/kumiko-bundled-features@0.406.0
  - @cosmicdrift/kumiko-types@0.406.0
  - @cosmicdrift/kumiko-feature-ast@0.406.0
  - @cosmicdrift/kumiko-guards@0.406.0
  - @cosmicdrift/kumiko-renderer@0.406.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.406.0
  - @cosmicdrift/kumiko-server-runtime@0.406.0
  - @cosmicdrift/kumiko-testing@0.406.0

## 0.405.0

### Patch Changes

- Updated dependencies [c0b5f51]
- Updated dependencies [403f98c]
- Updated dependencies [5f46e2b]
- Updated dependencies [6a35c7c]
- Updated dependencies [b3c8bc5]
  - @cosmicdrift/kumiko-framework@0.405.0
  - @cosmicdrift/kumiko-bundled-features@0.405.0
  - @cosmicdrift/kumiko-feature-ast@0.405.0
  - @cosmicdrift/kumiko-guards@0.405.0
  - @cosmicdrift/kumiko-renderer@0.405.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.405.0
  - @cosmicdrift/kumiko-server-runtime@0.405.0
  - @cosmicdrift/kumiko-testing@0.405.0
  - @cosmicdrift/kumiko-types@0.405.0

## 0.404.1

### Patch Changes

- Updated dependencies [a4a43c2]
  - @cosmicdrift/kumiko-bundled-features@0.404.1
  - @cosmicdrift/kumiko-framework@0.404.1
  - @cosmicdrift/kumiko-renderer-mail-html@0.404.1
  - @cosmicdrift/kumiko-server-runtime@0.404.1
  - @cosmicdrift/kumiko-testing@0.404.1
  - @cosmicdrift/kumiko-feature-ast@0.404.1
  - @cosmicdrift/kumiko-guards@0.404.1
  - @cosmicdrift/kumiko-renderer@0.404.1
  - @cosmicdrift/kumiko-types@0.404.1

## 0.404.0

### Patch Changes

- Updated dependencies [7123167]
- Updated dependencies [7123167]
- Updated dependencies [1787f5d]
- Updated dependencies [7123167]
  - @cosmicdrift/kumiko-types@0.404.0
  - @cosmicdrift/kumiko-framework@0.404.0
  - @cosmicdrift/kumiko-bundled-features@0.404.0
  - @cosmicdrift/kumiko-server-runtime@0.404.0
  - @cosmicdrift/kumiko-feature-ast@0.404.0
  - @cosmicdrift/kumiko-guards@0.404.0
  - @cosmicdrift/kumiko-renderer@0.404.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.404.0
  - @cosmicdrift/kumiko-testing@0.404.0

## 0.403.0

### Patch Changes

- 5f0e683: The dev file watcher no longer exits the server for restart events on files that were not modified since the watcher started. macOS FSEvents can report such events, which killed servers started directly without the kumiko-dev wrapper.
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: Dev watcher ignores restart events on unchanged files
  detail: startDevFileWatchers records the watcher start time and skips a restart when the changed file's mtime is older than that start. A failing stat (deleted or renamed file) still restarts. Known limit: a file copied in with a preserved older mtime (cp -p, rsync -a) no longer triggers a restart.
  -->
- Updated dependencies [28ffdc2]
  - @cosmicdrift/kumiko-types@0.403.0
  - @cosmicdrift/kumiko-framework@0.403.0
  - @cosmicdrift/kumiko-renderer@0.403.0
  - @cosmicdrift/kumiko-testing@0.403.0
  - @cosmicdrift/kumiko-bundled-features@0.403.0
  - @cosmicdrift/kumiko-feature-ast@0.403.0
  - @cosmicdrift/kumiko-guards@0.403.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.403.0
  - @cosmicdrift/kumiko-server-runtime@0.403.0

## 0.402.0

### Patch Changes

- Updated dependencies [1f8a50c]
- Updated dependencies [e99caa1]
- Updated dependencies [6fd7cbc]
- Updated dependencies [7822446]
- Updated dependencies [db35c43]
- Updated dependencies [ba148ac]
- Updated dependencies [dd2b30f]
  - @cosmicdrift/kumiko-bundled-features@0.402.0
  - @cosmicdrift/kumiko-framework@0.402.0
  - @cosmicdrift/kumiko-guards@0.402.0
  - @cosmicdrift/kumiko-renderer@0.402.0
  - @cosmicdrift/kumiko-types@0.402.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.402.0
  - @cosmicdrift/kumiko-server-runtime@0.402.0
  - @cosmicdrift/kumiko-testing@0.402.0
  - @cosmicdrift/kumiko-feature-ast@0.402.0

## 0.401.0

### Minor Changes

- 2ee38e5: dev-server: scaffold shows the signed-in user and German copy, stack seeds get the seeded admin, CI template and infraRef move to reusables-v2.0.0.
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: Scaffolded apps show the user, speak German and seed demo data as the real admin
  detail: The scaffolded shell gets the signed-in user, the app mounts the German locale, and its kumiko.config.ts turns on requireFieldValueTranslations. A `SeedFn` receives `(stack, { admin })`: the seeded admin as a session user (first membership), undefined without auth. The scaffolded demo seed uses it instead of TestUsers.admin. `applyStandardBootSeeds` returns `{ adminUserId? }`.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: New apps start on infra reusables v2.0.0
  detail: The managed ci.yml gives the test job `contents: read`, `packages: read` and `pull-requests: read`, which the v2 reusable test workflow asks for, and kumiko-create writes kumiko.deploy.infraRef reusables-v2.0.0. Existing apps set infraRef to reusables-v2.0.0 and run kumiko sync-managed --write.
  -->

### Patch Changes

- Updated dependencies [a11ae25]
- Updated dependencies [883016c]
- Updated dependencies [2ee38e5]
- Updated dependencies [2ee38e5]
- Updated dependencies [2ee38e5]
- Updated dependencies [2ee38e5]
  - @cosmicdrift/kumiko-bundled-features@0.401.0
  - @cosmicdrift/kumiko-framework@0.401.0
  - @cosmicdrift/kumiko-types@0.401.0
  - @cosmicdrift/kumiko-testing@0.401.0
  - @cosmicdrift/kumiko-server-runtime@0.401.0
  - @cosmicdrift/kumiko-renderer@0.401.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.401.0
  - @cosmicdrift/kumiko-feature-ast@0.401.0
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
  - @cosmicdrift/kumiko-renderer@0.400.0
  - @cosmicdrift/kumiko-bundled-features@0.400.0
  - @cosmicdrift/kumiko-feature-ast@0.400.0
  - @cosmicdrift/kumiko-guards@0.400.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.400.0
  - @cosmicdrift/kumiko-server-runtime@0.400.0
  - @cosmicdrift/kumiko-testing@0.400.0

## 0.399.0

### Minor Changes

- f6a0ca5: Agent docs ship an API reference and a compact feature index
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Agent docs ship an API reference and a compact feature index
  detail: `packages/framework/agents/` now contains `api.md` with one file per app-facing entry point (engine, errors, ui-types, db, event-store, seeding, renderer/web, testing/stack, testing/helpers, dev-server/testing) plus `api/types.md` for the types they reference. Signatures are one line each, option types are property lists with the first doc sentence, and `@internal` declarations are left out. `features-index.md` lists every bundled feature with one sentence, the import of its factory, its required features, config keys without a default and secrets. `AGENTS.md` points agents at the index first and at `api.md` instead of `dist/*.d.ts`. Both files are generated by `bun run gen:agent-docs` and checked by the agent-docs-drift guard.
  -->

### Patch Changes

- Updated dependencies [f6a0ca5]
- Updated dependencies [8cb9276]
- Updated dependencies [13a9366]
- Updated dependencies [a097d17]
- Updated dependencies [8b09777]
- Updated dependencies [13a9366]
- Updated dependencies [13a9366]
- Updated dependencies [13a9366]
- Updated dependencies [13a9366]
- Updated dependencies [13a9366]
  - @cosmicdrift/kumiko-framework@0.399.0
  - @cosmicdrift/kumiko-guards@0.399.0
  - @cosmicdrift/kumiko-types@0.399.0
  - @cosmicdrift/kumiko-bundled-features@0.399.0
  - @cosmicdrift/kumiko-testing@0.399.0
  - @cosmicdrift/kumiko-renderer@0.399.0
  - @cosmicdrift/kumiko-server-runtime@0.399.0
  - @cosmicdrift/kumiko-feature-ast@0.399.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.399.0

## 0.398.0

### Patch Changes

- Updated dependencies [1b96c8c]
- Updated dependencies [bb422a5]
- Updated dependencies [0fe069a]
  - @cosmicdrift/kumiko-renderer@0.398.0
  - @cosmicdrift/kumiko-types@0.398.0
  - @cosmicdrift/kumiko-bundled-features@0.398.0
  - @cosmicdrift/kumiko-framework@0.398.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.398.0
  - @cosmicdrift/kumiko-server-runtime@0.398.0
  - @cosmicdrift/kumiko-feature-ast@0.398.0
  - @cosmicdrift/kumiko-guards@0.398.0
  - @cosmicdrift/kumiko-testing@0.398.0

## 0.397.0

### Patch Changes

- Updated dependencies [9be3d0d]
- Updated dependencies [e771b3d]
- Updated dependencies [390025c]
- Updated dependencies [9be3d0d]
- Updated dependencies [e771b3d]
- Updated dependencies [390025c]
- Updated dependencies [390025c]
  - @cosmicdrift/kumiko-bundled-features@0.397.0
  - @cosmicdrift/kumiko-framework@0.397.0
  - @cosmicdrift/kumiko-types@0.397.0
  - @cosmicdrift/kumiko-testing@0.397.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.397.0
  - @cosmicdrift/kumiko-server-runtime@0.397.0
  - @cosmicdrift/kumiko-feature-ast@0.397.0
  - @cosmicdrift/kumiko-guards@0.397.0
  - @cosmicdrift/kumiko-renderer@0.397.0

## 0.396.0

### Patch Changes

- Updated dependencies [dd12c0d]
- Updated dependencies [5b24900]
- Updated dependencies [5b24900]
- Updated dependencies [5b24900]
  - @cosmicdrift/kumiko-framework@0.396.0
  - @cosmicdrift/kumiko-types@0.396.0
  - @cosmicdrift/kumiko-guards@0.396.0
  - @cosmicdrift/kumiko-bundled-features@0.396.0
  - @cosmicdrift/kumiko-feature-ast@0.396.0
  - @cosmicdrift/kumiko-renderer@0.396.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.396.0
  - @cosmicdrift/kumiko-server-runtime@0.396.0
  - @cosmicdrift/kumiko-testing@0.396.0

## 0.395.0

### Patch Changes

- 092c5d7: Live updates from a separate worker process now reach the dev-server browser.
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: Live updates from a separate worker process reach the dev-server browser
  detail: The dev server always used an in-memory SSE broker, so it never subscribed to Redis. When a separate worker process won the shared event cursor it published live signals to Redis, and they never reached the browser. The dev server now uses the Redis-backed broker when REDIS_URL is set, and setupTestStack accepts an optional sseBroker. Its channels are prefixed per boot (KUMIKO_REDIS_CHANNEL_PREFIX if set, otherwise derived from the dev DB mode), so parallel dev servers on one Redis stay apart; a separate worker must set the same KUMIKO_REDIS_CHANNEL_PREFIX (the handle exposes it as sseChannelPrefix).
  -->
- Updated dependencies [092c5d7]
- Updated dependencies [6599341]
- Updated dependencies [22ded17]
- Updated dependencies [092c5d7]
- Updated dependencies [6599341]
- Updated dependencies [9bce295]
- Updated dependencies [373a722]
  - @cosmicdrift/kumiko-testing@0.395.0
  - @cosmicdrift/kumiko-bundled-features@0.395.0
  - @cosmicdrift/kumiko-renderer@0.395.0
  - @cosmicdrift/kumiko-types@0.395.0
  - @cosmicdrift/kumiko-feature-ast@0.395.0
  - @cosmicdrift/kumiko-framework@0.395.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.395.0
  - @cosmicdrift/kumiko-server-runtime@0.395.0
  - @cosmicdrift/kumiko-guards@0.395.0

## 0.394.0

### Patch Changes

- a91f814: New `events prune` command removes whole aggregate types from the event log.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: events prune removes retired aggregate types from the event log
  detail: `@cosmicdrift/kumiko-framework/events-cli` exports `runEventsCli(argv, out, { features, rowLevelSecurity? })`. `events prune --aggregate-type <type> [--aggregate-type <type> ...]` reports events, aggregates and tenants per type; with `--apply` it deletes, in one transaction and in system scope, the events, snapshots, archive markers and dead letters of these types and empties the projections fed only by them. A projection that also reads other types makes the run refuse. Unknown or empty types fail without deleting anything. Use it when old events of a retired type break the rebuild of `schema apply`. Apps add `if (cmd === "events")` to `bin/kumiko.ts`; new scaffolds get it.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: Scaffolded bin/kumiko.ts dispatches events
  detail: The generated standalone CLI now forwards `events` to `runEventsCli` with the app's features and row level security mode.
  -->
- Updated dependencies [a91f814]
- Updated dependencies [6effc06]
- Updated dependencies [5760047]
- Updated dependencies [5760047]
- Updated dependencies [5760047]
- Updated dependencies [5760047]
- Updated dependencies [0a3288c]
- Updated dependencies [b638ec7]
- Updated dependencies [307f9cb]
- Updated dependencies [6831978]
- Updated dependencies [a91f814]
- Updated dependencies [9638cd4]
- Updated dependencies [ddfbdbb]
- Updated dependencies [9c4e277]
- Updated dependencies [9638cd4]
- Updated dependencies [9638cd4]
- Updated dependencies [9638cd4]
- Updated dependencies [d24b405]
- Updated dependencies [eecf6fa]
- Updated dependencies [9638cd4]
- Updated dependencies [d40dded]
- Updated dependencies [9c4e277]
- Updated dependencies [9c4e277]
- Updated dependencies [a91f814]
- Updated dependencies [a91f814]
- Updated dependencies [b638ec7]
- Updated dependencies [b638ec7]
- Updated dependencies [307f9cb]
  - @cosmicdrift/kumiko-bundled-features@0.394.0
  - @cosmicdrift/kumiko-framework@0.394.0
  - @cosmicdrift/kumiko-renderer@0.394.0
  - @cosmicdrift/kumiko-testing@0.394.0
  - @cosmicdrift/kumiko-types@0.394.0
  - @cosmicdrift/kumiko-feature-ast@0.394.0
  - @cosmicdrift/kumiko-guards@0.394.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.394.0
  - @cosmicdrift/kumiko-server-runtime@0.394.0

## 0.393.0

### Patch Changes

- Updated dependencies [c01eb22]
  - @cosmicdrift/kumiko-bundled-features@0.393.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.393.0
  - @cosmicdrift/kumiko-server-runtime@0.393.0
  - @cosmicdrift/kumiko-testing@0.393.0
  - @cosmicdrift/kumiko-renderer@0.393.0
  - @cosmicdrift/kumiko-feature-ast@0.393.0
  - @cosmicdrift/kumiko-framework@0.393.0
  - @cosmicdrift/kumiko-guards@0.393.0
  - @cosmicdrift/kumiko-types@0.393.0

## 0.392.2

### Patch Changes

- Updated dependencies [9bd6b78]
- Updated dependencies [970a751]
  - @cosmicdrift/kumiko-bundled-features@0.392.2
  - @cosmicdrift/kumiko-framework@0.392.2
  - @cosmicdrift/kumiko-renderer-mail-html@0.392.2
  - @cosmicdrift/kumiko-server-runtime@0.392.2
  - @cosmicdrift/kumiko-testing@0.392.2
  - @cosmicdrift/kumiko-feature-ast@0.392.2
  - @cosmicdrift/kumiko-guards@0.392.2
  - @cosmicdrift/kumiko-renderer@0.392.2
  - @cosmicdrift/kumiko-types@0.392.2

## 0.392.1

### Patch Changes

- 620832b: New apps are scaffolded with infra reusables v1.2.4, the first tag whose app-dockerfile guard accepts the BuildKit secret mount of the managed Dockerfile.
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: New apps start on infra reusables v1.2.4
  detail: kumiko-create wrote kumiko.deploy.infraRef reusables-v1.2.0. With the 0.392 Dockerfile template that tag runs the frozen app-dockerfile guard, which rejects the secret mount, so a fresh app failed its first CI run. Existing apps set infraRef to reusables-v1.2.4 and run kumiko sync-managed --write.
  -->
- Updated dependencies [51fc72c]
- Updated dependencies [1ded969]
  - @cosmicdrift/kumiko-bundled-features@0.392.1
  - @cosmicdrift/kumiko-renderer@0.392.1
  - @cosmicdrift/kumiko-renderer-mail-html@0.392.1
  - @cosmicdrift/kumiko-server-runtime@0.392.1
  - @cosmicdrift/kumiko-testing@0.392.1
  - @cosmicdrift/kumiko-feature-ast@0.392.1
  - @cosmicdrift/kumiko-framework@0.392.1
  - @cosmicdrift/kumiko-guards@0.392.1
  - @cosmicdrift/kumiko-types@0.392.1

## 0.392.0

### Minor Changes

- 99eea8a: The managed Dockerfile reads the registry token from a BuildKit secret
  
  <!-- kumiko-changes
  feature: dev-server
  type: breaking
  title: The managed Dockerfile reads the registry token from a BuildKit secret
  migration: |
    Image builds pass the token as a BuildKit secret instead of a build-arg: docker build --secret id=npm_auth_token,env=NPM_AUTH_TOKEN, or secrets: npm_auth_token=... in docker/build-push-action. The infra _docker-build-push workflow already sends both. Run kumiko-upgrade --apply to rewrite deploy/Dockerfile; a Dockerfile with a kumiko-managed: local override changes by hand: drop ARG NPM_AUTH_TOKEN and ENV GITHUB_TOKEN and start the build-stage install with RUN --mount=type=secret,id=npm_auth_token,env=GITHUB_TOKEN bun install.
  -->

### Patch Changes

- 383b6a8: meilisearch lands in dist-server dependencies only when the bundle imports it or the app declares it.
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: meilisearch lands in dist-server dependencies only when the bundle imports it or the app declares it
  detail: The package stays external in every server build, but apps without search no longer get it as a production dependency in dist-server/package.json. An app that imports createMeilisearchAdapter, or lists meilisearch in dependencies or optionalDependencies, keeps it with the framework's peer range.
  -->
- Updated dependencies [383b6a8]
- Updated dependencies [383b6a8]
- Updated dependencies [99eea8a]
- Updated dependencies [99eea8a]
- Updated dependencies [2d06eca]
- Updated dependencies [4810041]
- Updated dependencies [3cfb343]
- Updated dependencies [3d7f455]
- Updated dependencies [c22ca75]
- Updated dependencies [e92277d]
- Updated dependencies [05c9bef]
- Updated dependencies [c639de3]
- Updated dependencies [95227c3]
  - @cosmicdrift/kumiko-testing@0.392.0
  - @cosmicdrift/kumiko-feature-ast@0.392.0
  - @cosmicdrift/kumiko-framework@0.392.0
  - @cosmicdrift/kumiko-guards@0.392.0
  - @cosmicdrift/kumiko-bundled-features@0.392.0
  - @cosmicdrift/kumiko-types@0.392.0
  - @cosmicdrift/kumiko-renderer@0.392.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.392.0
  - @cosmicdrift/kumiko-server-runtime@0.392.0

## 0.391.1

### Patch Changes

- Updated dependencies [3e81444]
- Updated dependencies [70ceb25]
- Updated dependencies [20b9632]
  - @cosmicdrift/kumiko-feature-ast@0.391.1
  - @cosmicdrift/kumiko-framework@0.391.1
  - @cosmicdrift/kumiko-bundled-features@0.391.1
  - @cosmicdrift/kumiko-guards@0.391.1
  - @cosmicdrift/kumiko-renderer@0.391.1
  - @cosmicdrift/kumiko-renderer-mail-html@0.391.1
  - @cosmicdrift/kumiko-server-runtime@0.391.1
  - @cosmicdrift/kumiko-testing@0.391.1
  - @cosmicdrift/kumiko-types@0.391.1

## 0.391.0

### Patch Changes

- Updated dependencies [37dfda5]
- Updated dependencies [8e6d41e]
- Updated dependencies [c823c6f]
- Updated dependencies [6629d51]
- Updated dependencies [ffe0424]
  - @cosmicdrift/kumiko-feature-ast@0.391.0
  - @cosmicdrift/kumiko-framework@0.391.0
  - @cosmicdrift/kumiko-bundled-features@0.391.0
  - @cosmicdrift/kumiko-server-runtime@0.391.0
  - @cosmicdrift/kumiko-types@0.391.0
  - @cosmicdrift/kumiko-renderer@0.391.0
  - @cosmicdrift/kumiko-guards@0.391.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.391.0
  - @cosmicdrift/kumiko-testing@0.391.0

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
  - @cosmicdrift/kumiko-feature-ast@0.390.1
  - @cosmicdrift/kumiko-bundled-features@0.390.1
  - @cosmicdrift/kumiko-guards@0.390.1
  - @cosmicdrift/kumiko-renderer@0.390.1
  - @cosmicdrift/kumiko-server-runtime@0.390.1
  - @cosmicdrift/kumiko-testing@0.390.1
  - @cosmicdrift/kumiko-types@0.390.1
  - @cosmicdrift/kumiko-renderer-mail-html@0.390.1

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
- 454b49d: Feature AST, pattern library and codemods moved to the new package @cosmicdrift/kumiko-feature-ast; kumiko-upgrade heals stale open lines in CHANGELOG.md
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Feature AST, pattern library and codemods moved to @cosmicdrift/kumiko-feature-ast
  codemod: scripts/codemod/feature-ast-package.ts
  migration: |
    Import these names from @cosmicdrift/kumiko-feature-ast instead of @cosmicdrift/kumiko-framework/engine: AddEntityArgs, AddHookArgs, AddRelationArgs, AddWriteHandlerArgs, FeaturePatcher, FeaturePattern, FeaturePatternKind, FormFieldLabel, FormFieldSpec, FormInputType, HandlerHeaderUpdate, ParseError, ParseResult, PatternCategory, PatternChange, PatternChangeIssue, PatternChangesParseResult, PatternFormSchema, PatternId, RenderFeatureFileInput, SourceLocation, PATTERN_LIBRARY, VERSION_HEADER, addPattern, applyChanges, createFeaturePatcher, getPatternSchema, groupByCategory, parseFeatureFile, parsePatternChanges, parseSourceFile, removePattern, renderFeatureFile, renderPattern, replacePattern, updatePattern. Import CodemodOptions, CodemodReport, CodemodResult, FileAnalysis, ParsedHandlerInfo, analyzeFile, analyzeHandlerArrow, convertFile, generatePerformBlock, runCodemod, scanForCandidates from @cosmicdrift/kumiko-feature-ast/codemod instead of @cosmicdrift/kumiko-framework/engine/codemod. Add @cosmicdrift/kumiko-feature-ast to the dependencies of the importing package; the codemod does both. @cosmicdrift/kumiko-framework no longer installs ts-morph.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: kumiko-upgrade --apply and --resolve heal stale open lines in CHANGELOG.md
  migration: |
    Every manual migration the upgrade marker lists as resolved gets its status in CHANGELOG.md, including `- [open]` lines in older sections left behind by a resolve with an older CLI.
  -->
  
  <!-- kumiko-changes
  feature: feature-ast
  type: improvement
  title: New package @cosmicdrift/kumiko-feature-ast
  -->
  
  The feature-file AST (parse, patch, render), the pattern library and the upgrade codemods now live in their own package, so the framework and its production images no longer carry ts-morph. The package publishes `.` and the Bun-only `./codemod`.
- febcd93: meilisearch is an optional peer dependency
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: meilisearch is an optional peer dependency
  migration: |
    Apps that import @cosmicdrift/kumiko-framework/search/meilisearch add meilisearch to their own dependencies (bun add meilisearch@^0.58.0); without it that import fails at boot with a message that names the package. Apps without the Meilisearch adapter need nothing.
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

### Patch Changes

- bb6a947: The managed Dockerfile names the migrate-db initContainer of the infra app deployment as the migration step.
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: The managed Dockerfile names the real k3s migration step
  detail: The comment above the migrations COPY in the managed Dockerfile pointed at a release.yml InitContainer that does not exist. It now names the migrate-db initContainer of the infra _app-deploy.yml, and migrate-step.sh for compose hosts. Only the comment changes; the next kumiko-upgrade shows it as a managed-file diff.
  -->
- 21b70ba: New guard that fails when a consumer passes anything but FEATURES from kumiko/schema to runSchemaCli.
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: Guard for the runSchemaCli feature list
  detail: The Schema CLI Features guard fails when a consumer's `runSchemaCli` call does not get `features: FEATURES` imported from `kumiko/schema`. `allAppFeatures()` is raw, without the bundled foundation, so the projection rebuild after the migrations failed at deploy with "Feature X requires feature Y" (kumiko-studio, 2026-10-22). The message names the fix. Repos without `kumiko/schema.ts` are skipped, and a manifest exclude cannot hide `bin/kumiko.ts`.
  migration: Run `bun kumiko check` once on the bump. Measured on 2026-10-23: only show-pony fails (bin/kumiko.ts composes its own list); import `FEATURES` from `../kumiko/schema` there. publicstatus, offlot-app, solon, money-horse, phronexsis and kumiko-studio are clean.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: allAppFeatures documents that its list is raw
  detail: The JSDoc of allAppFeatures says the list has no bundled foundation and that tooling such as runSchemaCli takes FEATURES from kumiko/schema. Behavior is unchanged.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: Scaffolded bin/kumiko.ts passes FEATURES from kumiko/schema
  detail: The scaffolded standalone CLI handed allAppFeatures(appConfig) to runSchemaCli, a raw list without the bundled foundation. It now imports FEATURES from kumiko/schema, which the Schema CLI Features guard requires. Existing apps are not touched.
  -->
- 4d004e0: New apps from `create-kumiko-app` no longer write `emailVerified: true` for the dev admin in `bin/server.ts`.
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: Scaffolded dev admin leaves emailVerified to the boot seed
  detail: The boot seed marks the operator-created admin and the seed shortcut accounts as email-verified, so the scaffolded `bin/server.ts` no longer sets `emailVerified: true` on its own. Self-registered users still go through the verify flow.
  migration: Optional. Existing apps can drop `emailVerified: true` from `auth.admin` in `bin/server.ts` and `bin/main.ts`; an explicit value still wins over the default.
  -->
- 9e6de88: Integration tests change event-sourced rows through the event store or the real commands instead of writing projection tables.
  
  <!-- kumiko-changes
  feature: tenant
  type: improvement
  title: Tests no longer write event-sourced tables directly
  detail: Integration tests for users, memberships, tenants and user-data-rights change event-sourced rows through the event store or the real commands and reset them with resetTestTables. seedDestroyingTenant in tenant-lifecycle/testing now writes the status through the event store and throws when the tenant stream does not live on the seed SystemAdmin's tenant. Nothing changes for apps; the packages are only republished.
  -->
- Updated dependencies [c2fd4b3]
- Updated dependencies [38e816b]
- Updated dependencies [2376b07]
- Updated dependencies [1a7eebe]
- Updated dependencies [4d004e0]
- Updated dependencies [5d7dfe1]
- Updated dependencies [a01d30a]
- Updated dependencies [c2fd4b3]
- Updated dependencies [4f4ec30]
- Updated dependencies [86af2d0]
- Updated dependencies [22f792d]
- Updated dependencies [cd2937c]
- Updated dependencies [aa8319f]
- Updated dependencies [84e9d9c]
- Updated dependencies [c2fd4b3]
- Updated dependencies [454b49d]
- Updated dependencies [4b36bd9]
- Updated dependencies [21b70ba]
- Updated dependencies [620f2c2]
- Updated dependencies [21b70ba]
- Updated dependencies [c381fed]
- Updated dependencies [be576a7]
- Updated dependencies [5ee91c6]
- Updated dependencies [febcd93]
- Updated dependencies [c2fd4b3]
- Updated dependencies [febcd93]
- Updated dependencies [abef0e6]
- Updated dependencies [654a6c6]
- Updated dependencies [01a611f]
- Updated dependencies [c2fd4b3]
- Updated dependencies [3131c5c]
- Updated dependencies [8d06990]
- Updated dependencies [c2fd4b3]
- Updated dependencies [6d20414]
- Updated dependencies [f6d230f]
- Updated dependencies [e0e2dfe]
- Updated dependencies [058eb89]
- Updated dependencies [de84f0b]
- Updated dependencies [8c25e2f]
- Updated dependencies [d6c1dec]
- Updated dependencies [c2fd4b3]
- Updated dependencies [22f9f23]
- Updated dependencies [9cf6cc6]
- Updated dependencies [2376b07]
- Updated dependencies [6c1151a]
- Updated dependencies [54cda5b]
- Updated dependencies [9e6de88]
- Updated dependencies [a08fc93]
- Updated dependencies [78654fd]
- Updated dependencies [c64181f]
- Updated dependencies [1d392a4]
- Updated dependencies [276216d]
- Updated dependencies [5d38d3c]
- Updated dependencies [dd62f90]
- Updated dependencies [f5f2fe9]
- Updated dependencies [a01d30a]
  - @cosmicdrift/kumiko-server-runtime@0.390.0
  - @cosmicdrift/kumiko-bundled-features@0.390.0
  - @cosmicdrift/kumiko-framework@0.390.0
  - @cosmicdrift/kumiko-renderer@0.390.0
  - @cosmicdrift/kumiko-feature-ast@0.390.0
  - @cosmicdrift/kumiko-types@0.390.0
  - @cosmicdrift/kumiko-testing@0.390.0
  - @cosmicdrift/kumiko-guards@0.390.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.390.0

## 0.389.0

### Minor Changes

- c16fa0c: `bundledLists` sets one DataTable `table` block for every list screen and relatedList section of the bundled features.
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: bundledLists sets one table block for every bundled list
  detail: composeFeatures takes bundledLists with a table block and an optional pinFirstColumn flag. The block is mixed into every entityList, projectionList and relatedList section of the bundled features, the foundation features user and tenant as well as the features an app mounts from @cosmicdrift/kumiko-bundled-features, before the boot validator runs. A key the screen sets itself wins, export is left out on relatedList sections, and pinFirstColumn pins the first visible column left where no column is pinned yet. grouping and totals are rejected in the shared block. App screens stay untouched. Features opt in with the new registrar method r.adoptsBundledLists(), which every bundled feature with lists calls and which feature packages such as Enterprise can call for their own lists; app features never do. No migration for apps. The option lives in AppConfig.bundledLists for the managed kumiko/schema.ts and in the run options of runProdApp, runDevApp and runWorkerApp, so kumiko check and the running app see the same screens.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: validateBundledListsOptions and the BundledListsOptions type
  detail: BundledListsOptions is exported from the types package and the engine barrel. validateBundledListsOptions rejects unknown keys, grouping, totals and pinFirstColumn without table.pinning with a message that names the key, and checks the remaining keys like a screen's own table block.
  -->
  
  <!-- kumiko-changes
  feature: managed-pages
  type: improvement
  title: MANAGED_PAGES_FEATURE names the feature
  detail: The barrel exports the MANAGED_PAGES_FEATURE constant so other code can refer to the feature name without a string literal.
  -->
  
  <!-- kumiko-changes
  feature: user-data-rights
  type: improvement
  title: USER_DATA_RIGHTS_FEATURE is exported from the barrel
  detail: The feature name constant that lived in web/constants.ts is now part of the public barrel.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: r.adoptsBundledLists() marks features that take the bundledLists block
  detail: The registrar method r.adoptsBundledLists() marks a feature whose list screens take the app-wide bundledLists block; the flag appears as FeatureDefinition.adoptsBundledLists and in feature-manifest.json, and the feature-ast parser knows the call as an opaque singleton pattern.
  -->
- 2602c62: `deploy/migrate-step.sh` is no longer a managed file: `kumiko new app` does not write it and `kumiko check managed` / `sync-managed` ignore it, because managed apps migrate through the InitContainer of the k3s `release.yml`. Apps may delete an existing `deploy/migrate-step.sh`, sync no longer maintains it. `scaffoldDeploy` and `kumiko-init-deploy` still produce it for compose self-hosting.
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: migrate-step.sh leaves the managed file set
  detail: Managed apps run migrations as the k3s InitContainer from release.yml, so deploy/migrate-step.sh is neither scaffolded nor synced for them. Delete it if present. kumiko-init-deploy keeps generating it for compose self-hosting.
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
- ed98312: Settle and consume racing on a swept cap reservation book their units again, schema status and baseline use one connection, package lookups no longer auto-install from the registry, and fresh scaffolds build with `bun run build`.
  
  <!-- kumiko-changes
  feature: cap-counter
  type: fix
  title: Settle and consume racing on a swept reservation book their units
  detail: After the sweep deleted a reservation's row, a consume could commit its released tombstone between the two reads of a parallel settle or consume. That call took the released tombstone for a settled one, so settle reported success without booking its amount and a second consume was rejected with cap_reservation_settled. Only a settled tombstone counts as settled now; a released one runs into the insert conflict and the retry books against it.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: schema status and baseline use one connection, bun-types is a peer dependency
  detail: kumiko schema status and baseline open a pool of one connection instead of the default size, because Bun.SQL dials every pool connection on the first query. bun-types is now a peer dependency (^1.4.4) of framework, types, server-runtime and dev-server instead of a regular dependency, so install it next to the framework.
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: Package lookups no longer auto-install from the registry
  detail: The new @cosmicdrift/kumiko-server-runtime/resolve-installed-package export looks up node_modules before asking Bun.resolveSync, which installs missing packages from the registry since Bun 1.4.4. The prod build, the dev-server stylesheet lookup and the handbuch commands use it.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: Scaffolded docker-compose raises Postgres max_connections to 300
  detail: Bun.SQL dials its whole pool eagerly, so the default limit of 100 is too tight for an app plus its tests. Existing apps can add command postgres -c max_connections=300 to the postgres service.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: Fresh scaffolds build with bun run build
  detail: create-kumiko-app now writes public/index.html with the /styles.css and /client.js placeholders. Without it kumiko-build stopped with a missing-template error, so the scaffolded Dockerfile could not build either.
  -->
- fbae766: `runWorkerApp` and `runDevApp` accept `appOverrides`, merged exactly like in `runProdApp` (env bridge first, validated overrides on top). Before, an app that set tenant model, branding or SEO through `appOverrides` got those values in the API but env or default values in the mail layouts the worker renders and in the dev server. `runProdApp` with `runSingleInstance: false` now also warns to pass `appOverrides` to the worker.
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: appOverrides work in runWorkerApp and runDevApp
  detail: Both boot functions take the same appOverrides option as runProdApp and share its merge, so worker-rendered mails and the dev server resolve the same tenant model, branding and SEO values as the API. The runSingleInstance:false warning names appOverrides next to mail, fileStorage and featureToggles.
  -->
- 82aeb09: `resolveFrameworkVersion` returns the exact framework version without a caret, and `scaffoldApp` resolves it itself instead of falling back to `"*"`. Freshly scaffolded apps now pass the exact-pin check of `kumiko check managed`. `scaffoldApp` throws when the version cannot be resolved and none is passed.
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: Scaffolded apps get exact framework pins
  detail: resolveFrameworkVersion no longer prefixes ^ and scaffoldApp no longer falls back to "*", so a new app is green in kumiko check managed. Without a resolvable version and without an explicit frameworkVersion, scaffoldApp throws.
  -->
- 4be1e55: Boot seeds (admin, shortcut seeds, config and notification-template seeds) are retried with the database backoff when they fail with a transient connection error. Before, a database that dropped out briefly during seeding aborted the whole boot and sent the pod into a restart loop. The retry shares the 1 to 15 second backoff and 90 second deadline of the database wait; validation errors and every other failure stay fatal immediately.
  
  <!-- kumiko-changes
  feature: server-runtime
  type: fix
  title: Boot seeds survive a short database outage
  detail: applyStandardBootSeeds re-runs the idempotent seed sequence with the database backoff on transient connection errors (ECONNREFUSED, connection class 08, too_many_connections) until the 90 second deadline. Non-transient errors still abort the boot at once.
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
- Updated dependencies [d8f0b95]
- Updated dependencies [e2211ac]
- Updated dependencies [641f268]
- Updated dependencies [ffbb25e]
- Updated dependencies [ed0b92b]
- Updated dependencies [641f268]
- Updated dependencies [ffbb25e]
- Updated dependencies [ad0c891]
- Updated dependencies [947470b]
- Updated dependencies [1dc3182]
- Updated dependencies [dd5fd28]
- Updated dependencies [a50674e]
- Updated dependencies [8a6508a]
- Updated dependencies [53e2a0e]
- Updated dependencies [9253635]
- Updated dependencies [ab1ca17]
- Updated dependencies [f75a6dd]
- Updated dependencies [0fd0f44]
- Updated dependencies [5b72552]
- Updated dependencies [bd1b61a]
- Updated dependencies [5947ab0]
- Updated dependencies [7d5f95c]
- Updated dependencies [2dd1de3]
- Updated dependencies [4be1e55]
- Updated dependencies [7336a78]
- Updated dependencies [768a67e]
- Updated dependencies [f0c2983]
- Updated dependencies [ed57bf8]
- Updated dependencies [c14ccd3]
- Updated dependencies [ae805dd]
- Updated dependencies [203085b]
- Updated dependencies [6eb3960]
- Updated dependencies [2c33bac]
- Updated dependencies [6bb9d66]
- Updated dependencies [e83bcf4]
- Updated dependencies [a407a3c]
- Updated dependencies [9a72476]
- Updated dependencies [d8f9c73]
- Updated dependencies [91fb415]
- Updated dependencies [9253635]
- Updated dependencies [e5fe5f2]
- Updated dependencies [74d804f]
- Updated dependencies [fbae766]
- Updated dependencies [8628ea3]
- Updated dependencies [7e1bd28]
- Updated dependencies [bec6021]
- Updated dependencies [ae66401]
- Updated dependencies [bec6021]
- Updated dependencies [9253635]
- Updated dependencies [a50674e]
- Updated dependencies [59028a5]
- Updated dependencies [5b707a6]
- Updated dependencies [cee9e32]
- Updated dependencies [aa83c70]
- Updated dependencies [bec6021]
- Updated dependencies [a50674e]
- Updated dependencies [80399a2]
- Updated dependencies [59028a5]
- Updated dependencies [a50674e]
- Updated dependencies [c37831d]
- Updated dependencies [d6940f1]
- Updated dependencies [4be1e55]
- Updated dependencies [ff84ee4]
- Updated dependencies [2602c62]
- Updated dependencies [2602c62]
- Updated dependencies [2602c62]
- Updated dependencies [2602c62]
- Updated dependencies [2602c62]
- Updated dependencies [2602c62]
- Updated dependencies [2602c62]
- Updated dependencies [2602c62]
- Updated dependencies [2602c62]
- Updated dependencies [2602c62]
- Updated dependencies [8449190]
- Updated dependencies [080c5e7]
- Updated dependencies [76c95ae]
  - @cosmicdrift/kumiko-bundled-features@0.389.0
  - @cosmicdrift/kumiko-framework@0.389.0
  - @cosmicdrift/kumiko-types@0.389.0
  - @cosmicdrift/kumiko-testing@0.389.0
  - @cosmicdrift/kumiko-server-runtime@0.389.0
  - @cosmicdrift/kumiko-guards@0.389.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.389.0
  - @cosmicdrift/kumiko-renderer@0.389.0

## 0.388.0

### Patch Changes

- 7e54012: `runProdApp` passes `errorDocs` and `instanceId` to the server. `ApiEntrypointOptions` now carries both fields. Before, the entrypoint dropped them silently, so the `errorDocs` option of `runProdApp` had no effect, and a `KUMIKO_INSTANCE_ID` set only in a custom `envSource` never reached the server, which fell back to `process.env`. The boot-abort cleanup of `runProdApp` moved into a helper that also swallows synchronously throwing cleanups, and `wireDevAuth` now takes only the config fields it reads.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: runProdApp passes errorDocs and instanceId to the server
  detail: ApiEntrypointOptions now carries errorDocs and instanceId and createApiEntrypoint forwards them to the server. Before, runProdApp dropped its errorDocs option, and a KUMIKO_INSTANCE_ID set only in a custom envSource never reached the server, which fell back to process.env. The boot-abort cleanup of runProdApp also moved into a helper that swallows synchronously throwing cleanups.
  -->
- f81f639: The registry checks physical-table collisions against the table name the DDL creates, so two entities of different features with the same physical table now fail at boot. `WorkerEntrypointOptions` carries `instanceId`, and `runWorkerApp` reads `KUMIKO_INSTANCE_ID` from its `envSource`. The PII and retention validator, the cascade-delete hook, `computeListViewModel`, `applyFormatSpec` and the field projection of `buildAppSchema` are rule tables with unchanged messages and order, and the remaining German dev messages are English.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Physical-table collisions use the DDL table name
  detail: createRegistry compared entity tables under a feature-prefixed name that no DDL path creates, so an entity whose explicit table equals another feature's derived table name, or two entities with the same explicit table in different features, registered fine and then emitted the same CREATE TABLE twice. The check now uses the unprefixed physical name, the same as the store-table check and the migrate runner.
  migration: Apps where two entities share a physical table name fail at boot with "has physical table ... which collides with entity ...". Give one of them a different `table`.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Worker entrypoint takes instanceId
  detail: WorkerEntrypointOptions now carries instanceId (moved to BaseEntrypointOptions, so the API and all-in-one options keep it) and createWorkerEntrypoint forwards it to the server. runWorkerApp reads KUMIKO_INSTANCE_ID from its envSource like runProdApp, so with KUMIKO_INSTANCE_ID set, per-instance consumers in the worker and its app.started event use the same id. Before, the worker server only saw process.env.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: PII, retention and cascade-delete rules as tables, English dev messages
  detail: validatePiiAndRetention runs one checker per rule in a fixed order, and the cascade-delete hook dispatches each relation through a table of onDelete strategies. Error and warning texts, their order, transaction boundaries and event order are unchanged. buildAppSchema forwards field properties through an ordered table, and kumiko-upgrade and the pii-personal-migration codemod run one function per step; their output is byte-identical. The dev warnings of normalizeListColumn and buildAppSchema are now English.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: List view model and cell formats as tables
  detail: computeListViewModel resolves each column through an ordered list of resolvers and applyFormatSpec dispatches through a table of cell formatters. Output is unchanged; a format named like an Object.prototype member such as "toString" still takes the unknown-format path.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: English buildServerBundle errors
  detail: The errors for a missing bin/main.ts and a missing bin/kumiko.ts in buildServerBundle are now English.
  -->
- 0c73470: createKumikoServer is split into named boot phases in their own files next to create-kumiko-server.ts. Routes, responses, log output, start and stop order and the public exports are unchanged.
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: Named boot phases for the dev server
  detail: createKumikoServer now reads as a list of phases: client bundles, Tailwind stylesheet, HTML templates, stack boot, background runners, fetch handler, HTTP server, shutdown, file watchers and signal handlers. Each phase lives in its own create-kumiko-server-*.ts file. Request routing is a route table instead of one if chain, and the file watcher classifies changes through suffix and directory tables. Responses, headers, cookies, the reload stream, log lines, exit codes and the start and stop order stay the same. PROD_BUNDLES_ENV, STYLESHEET_WATCH_ENV and resolveStylesheet are still exported from the package index.
  -->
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
- 044428c: `kumiko-schema` and the standalone `kumiko schema apply` bundle print all of their messages in English now. The remaining German lines (missing schema file or migrations folder, unknown subcommand, the help text, the generate hints, the standalone apply progress lines) were translated. `runSchemaCli()` dispatches each subcommand through a table to its own handler, and `requiredKeysFromScreen()` collects keys through one collector per screen kind.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: kumiko-schema output in English, schema CLI and screen key collection split per kind
  detail: Visible change: kumiko-schema (and the dev `kumiko schema` command) now prints "is missing", "App convention", "No schema changes detected — no new migration file written.", "Review, hand-edit if needed, then git add + commit.", "is missing — run schema generate <name> first.", "No kumiko/migrations/ — the app is still on the legacy drizzle path.", "Unknown subcommand" / "Allowed", "must declare `export const ENTITY_METAS: EntityTableMeta[]`" and an English help text instead of the German lines. The standalone `kumiko schema apply` of production bundles prints "Creating framework infrastructure tables (idempotent)…", "Applying kumiko migrations (…)…", "… is missing — kumiko/migrations/ must be part of the image." and "Unknown command: kumiko … / The standalone bundle only supports 'kumiko schema apply'.". Scripts that matched the German text need the English one. Exit codes, the order of the output lines and which lines go to stderr are unchanged. runSchemaCli() keeps its signature; each subcommand lives in its own file under schema-cli/. requiredKeysFromScreen() returns the same keys in the same order; a screen with an unknown type (only reachable through a cast) yields just its title key.
  -->
- cecdf71: CLI and dev-server hardening: managed/scripts checks warn before adoption, sync-managed resolves the repo root, resources are released on boot failure, late-bound revokers unbind safely, server lockfile is verified.
  
  <!-- kumiko-changes
  feature: cli
  type: fix
  title: check, sync-managed and backfill-pii handle failure and subdirectories correctly
  detail: kumiko check only warns about unresolvable managed files or package.json scripts until kumiko.config.ts calls defineAppConfig. sync-managed resolves the repo root like check instead of using cwd. ops backfill-pii closes the KMS wiring when registry creation fails. The agent command reuses allAppFeatures from the framework config.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: runDevApp releases the KMS on any boot failure; server lockfile is verified
  detail: runDevApp closes the KMS wiring when a boot gate throws before the server is created. Stopping one app no longer replaces the session, MFA and PAT revokers a newer app bound on the same feature instances: the bind functions of sessions, auth-mfa and personal-access-tokens return an unbind that only clears its own binding. writeServerLockfile replays the frozen install the runtime image runs, so a lock that did not re-resolve fails in kumiko-build.
  -->
- 0528a2d: Fix managed-file sync, static config parsing and boot cleanup.
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: Managed CI, app jobs and static config parsing
  detail: The public ci.yml sets MEILI_URL and MEILI_MASTER_KEY for the Meilisearch service. App-owned workflow jobs with a trailing comment or a quoted name survive a sync. kumiko.config.ts with shorthand or spread siblings next to literal ports is read as defined instead of invalid.
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: fix
  title: runProdApp releases connections when the boot fails
  detail: A failing boot closes the database pools, the Redis client and the KMS adapter it already opened. The KMS health wait logs "KMS not reachable" instead of "database not reachable".
  -->
- Updated dependencies [7e54012]
- Updated dependencies [f81f639]
- Updated dependencies [bd38fdc]
- Updated dependencies [7447ac1]
- Updated dependencies [7e54012]
- Updated dependencies [b4be520]
- Updated dependencies [ff553d1]
- Updated dependencies [e1c01e4]
- Updated dependencies [2b49eb8]
- Updated dependencies [be79841]
- Updated dependencies [1adee91]
- Updated dependencies [9eec92b]
- Updated dependencies [d4dde3f]
- Updated dependencies [044428c]
- Updated dependencies [9ba9cf4]
- Updated dependencies [f81f639]
- Updated dependencies [7e54012]
- Updated dependencies [7e54012]
- Updated dependencies [4e3bb2c]
- Updated dependencies [ff553d1]
- Updated dependencies [6262122]
- Updated dependencies [453b3f0]
- Updated dependencies [4ce85cd]
- Updated dependencies [ee0aaf9]
- Updated dependencies [ed4e21b]
- Updated dependencies [374a12b]
- Updated dependencies [cecdf71]
- Updated dependencies [014b9ab]
- Updated dependencies [0528a2d]
- Updated dependencies [37db191]
- Updated dependencies [b62c381]
- Updated dependencies [a10796c]
- Updated dependencies [70f0718]
- Updated dependencies [ab7c4ee]
- Updated dependencies [5520352]
- Updated dependencies [a0a8204]
- Updated dependencies [7ef7e6c]
- Updated dependencies [006f789]
- Updated dependencies [2924949]
- Updated dependencies [73258c0]
- Updated dependencies [c52702e]
- Updated dependencies [b62e6cd]
- Updated dependencies [1e3e94d]
- Updated dependencies [084c9c0]
- Updated dependencies [c5b197e]
- Updated dependencies [c2a97fd]
- Updated dependencies [669cd2e]
- Updated dependencies [3c57f8f]
- Updated dependencies [2fb7e2b]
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
- Updated dependencies [1425622]
  - @cosmicdrift/kumiko-framework@0.388.0
  - @cosmicdrift/kumiko-server-runtime@0.388.0
  - @cosmicdrift/kumiko-renderer@0.388.0
  - @cosmicdrift/kumiko-bundled-features@0.388.0
  - @cosmicdrift/kumiko-types@0.388.0
  - @cosmicdrift/kumiko-testing@0.388.0
  - @cosmicdrift/kumiko-guards@0.388.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.388.0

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
  - @cosmicdrift/kumiko-bundled-features@0.387.0
  - @cosmicdrift/kumiko-renderer@0.387.0
  - @cosmicdrift/kumiko-guards@0.387.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.387.0
  - @cosmicdrift/kumiko-server-runtime@0.387.0
  - @cosmicdrift/kumiko-testing@0.387.0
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
- Updated dependencies [f0a9e8f]
- Updated dependencies [5759e39]
- Updated dependencies [36cc135]
  - @cosmicdrift/kumiko-framework@0.386.0
  - @cosmicdrift/kumiko-types@0.386.0
  - @cosmicdrift/kumiko-renderer@0.386.0
  - @cosmicdrift/kumiko-bundled-features@0.386.0
  - @cosmicdrift/kumiko-testing@0.386.0
  - @cosmicdrift/kumiko-guards@0.386.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.386.0
  - @cosmicdrift/kumiko-server-runtime@0.386.0

## 0.385.0

### Patch Changes

- Updated dependencies [3b011a8]
- Updated dependencies [9950dd0]
- Updated dependencies [e345be5]
  - @cosmicdrift/kumiko-framework@0.385.0
  - @cosmicdrift/kumiko-bundled-features@0.385.0
  - @cosmicdrift/kumiko-types@0.385.0
  - @cosmicdrift/kumiko-renderer@0.385.0
  - @cosmicdrift/kumiko-guards@0.385.0
  - @cosmicdrift/kumiko-server-runtime@0.385.0
  - @cosmicdrift/kumiko-testing@0.385.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.385.0

## 0.384.0

### Minor Changes

- 26cd745: Security, performance and auth defaults: CSP script hashes for hostDispatch pages, a batched file-meta route, lazy editors and pickers, a per-tenant override count in the template overview, and forgot-password and account-unlock wired by default.
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: hostDispatch pages get the build's CSP script hashes
  detail: The deps passed to hostDispatch now carry cspScriptHashes (the inline-script hashes from csp-hashes.json). Build the page CSP with buildDefaultCsp(deps.cspScriptHashes), now exported, so per-host pages keep script-src without unsafe-inline. runDevApp passes an empty list because dev serves no per-host CSP.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: GET /files/meta?ids= returns file metadata in one request
  detail: Up to 100 comma-separated file ids per call (more answers 400 too_many_ids). The same tenant and access checks as /files/:id/meta apply per id; unknown, foreign and invalid ids are left out of the answer. The renderer's file thumbnails and file names batch their lookups through it, so a list of N files no longer issues N meta requests.
  -->
  
  <!-- kumiko-changes
  feature: template-resolver
  type: improvement
  title: Template overview reports tenant overrides per template
  detail: template-resolver has a SystemAdmin query tenant-override-counts, and the overview rows for system templates carry overriddenBy { active, total } for SystemAdmins. The designer's overview reads it instead of issuing one tenant-overrides query per row. Reading it uses a declared unsafeRaw escape hatch because it counts across tenants.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: DayPicker and QR code load on demand
  detail: The calendar popover and the QR secret value import react-day-picker and qrcode lazily, so screens without a date input or an MFA setup no longer ship them. Date popovers render their grid one tick later; tests should use findBy queries.
  -->
  
  <!-- kumiko-changes
  feature: document-designer
  type: improvement
  title: Layout, mail and PDF template editors load lazily
  detail: The editors are split into their own chunks and show a loading state while they load. The PdfTemplateEditor export of the web barrel is unchanged.
  -->
  
  <!-- kumiko-changes
  feature: auth-email-password
  type: improvement
  title: Forgot-password and account-unlock work without app wiring
  detail: With auth.mail and SMTP configured, runProdApp and runDevApp now also wire the account-unlock flow (POST /api/auth/request-account-unlock and /api/auth/confirm-account-unlock, mail link to /unlock-account) because the login lockout is always on. emailPasswordClient serves ForgotPasswordScreen, ResetPasswordScreen (with token) and the unlock screens at /forgot-password, /reset-password and /unlock-account; gates registered earlier by the app win, and defaultAuthPages: false turns it off. LoginScreen reads the new anonymous login-options query and shows the forgot and unlock links when the flows exist; explicit forgotPasswordHref and unlockAccountHref still win and null hides a link. The query needs anonymousAccess on the app, otherwise no link appears.
  -->
  
  <!-- kumiko-changes
  feature: user-data-rights
  type: improvement
  title: Privacy center subtitle no longer mentions deletion when it is hidden
  detail: With privacyCenterShowDeletion false the screen description uses the new key userDataRights.privacyCenter.subtitleWithoutDeletion (English, German, French, Spanish and Italian provided) instead of the text that names Art. 17.
  -->

### Patch Changes

- Updated dependencies [c28119a]
- Updated dependencies [f516b5d]
- Updated dependencies [26cd745]
- Updated dependencies [26cd745]
- Updated dependencies [26cd745]
  - @cosmicdrift/kumiko-framework@0.384.0
  - @cosmicdrift/kumiko-bundled-features@0.384.0
  - @cosmicdrift/kumiko-guards@0.384.0
  - @cosmicdrift/kumiko-testing@0.384.0
  - @cosmicdrift/kumiko-types@0.384.0
  - @cosmicdrift/kumiko-renderer@0.384.0
  - @cosmicdrift/kumiko-server-runtime@0.384.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.384.0

## 0.383.1

### Patch Changes

- Updated dependencies [4ea38e1]
  - @cosmicdrift/kumiko-framework@0.383.1
  - @cosmicdrift/kumiko-bundled-features@0.383.1
  - @cosmicdrift/kumiko-guards@0.383.1
  - @cosmicdrift/kumiko-renderer@0.383.1
  - @cosmicdrift/kumiko-renderer-mail-html@0.383.1
  - @cosmicdrift/kumiko-server-runtime@0.383.1
  - @cosmicdrift/kumiko-testing@0.383.1
  - @cosmicdrift/kumiko-types@0.383.1

## 0.383.0

### Minor Changes

- 9ef4b39: Production logging and shutdown hardening: one process logger with redaction and request context, a client-error endpoint, a required trusted-proxy setting, fatal-error handlers, a graceful server stop, fail-open rate limits during a Redis outage and masked delivery-log addresses.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Process logger, request context fields and redaction
  detail: runProdApp and runWorkerApp install a pino process logger (JSON in production) that every createFallbackLogger without an explicit logger resolves lazily, with a component field. Log lines carry requestId, correlationId, tenantId, userId, feature and handler from the request context; jobs carry tenantId and userId too. Keys such as password, token, secret, apiKey, authorization, cookie, set-cookie, x-api-key, sessionToken, privateKey, credentials, otp, iban and email are redacted to [redacted] up to depth 2. New scrubLogText masks e-mail addresses, JWTs, bearer tokens and Postgres key details in server-fault, job-failure and client-error logs.
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: Production logs are plain JSON without the [runProdApp] prefix
  detail: Behavior change for log parsers and alert rules: runProdApp and runWorkerApp now write one JSON object per line from the process logger, without the former "[runProdApp]" text prefix. Match on the component field instead of the prefix.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: POST /api/client-errors collects browser error reports
  detail: Anonymous endpoint with a strict body (errorId, kind, message, stack, screen, path, buildVersion), an 8 KB cap (413), 400 without echo, a per-IP limit of 10 per minute (429, in memory per process when Redis is absent) and 204 on success. The report is logged as a scrubbed warning; the query and hash of the path are cut. With a session the report carries tenantId and userId.
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: breaking
  title: runProdApp requires trustedProxyHops in production
  detail: In production runProdApp refuses to boot when neither the trustedProxyHops option, the auth option nor KUMIKO_TRUSTED_PROXY_HOPS is set. An explicit 0 is allowed. create-kumiko-app templates write KUMIKO_TRUSTED_PROXY_HOPS=0 into .env.example.
  migration: set KUMIKO_TRUSTED_PROXY_HOPS=<hops> (0 when the app is exposed directly) or pass trustedProxyHops
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: Fatal-error handlers and graceful server stop
  detail: New installFatalErrorHandlers logs uncaughtException and unhandledRejection, stops the app and exits 1 (hard exit after 10 s). runProdApp and runWorkerApp install it. The HTTP server stop is awaited against a 10 s grace period and then forced before the database closes.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Global IP and http-route limits fail open when Redis is down
  detail: Behavior change: previously a Redis error answered 503 on these two limits. The l1-global-ip and http-route limits let the request through on a Redis error instead of answering 503, count it in kumiko_rate_limit_fail_open_total{label} and log a warning at most every 30 s. The l2-auth-endpoints and login/MFA limits stay fail-closed. A Redis client that is not ready fails fast instead of waiting for the command timeout. Redis connection loss and recovery are logged once per state change.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: globalIpRateLimit and httpRouteRateLimit option onFailClosed is now onFailOpen
  detail: The option is renamed because both limits now let the request through on a Redis error; the callback receives the error and is throttled to one warning per 30 s. Both limits also accept a meter for kumiko_rate_limit_fail_open_total.
  migration: rename onFailClosed to onFailOpen in globalIpRateLimit and httpRouteRateLimit options; the callback no longer implies a 503, the request continues
  -->
  
  <!-- kumiko-changes
  feature: auth-email-password
  type: improvement
  title: Warning when the login limiter falls back to memory in production
  detail: The in-memory login and MFA rate limiter logs one warning per process in production, because its limits are per replica.
  -->
  
  <!-- kumiko-changes
  feature: delivery
  type: fix
  title: delivery-log projection masks the recipient address
  detail: The inline projection now masks the address with the same helper as the write path, also on rebuild, so legacy events with a full address no longer reach the attempt log. Already masked addresses and connection-name channels stay unchanged. Swallowed errors in the snapshot save, queue-depth poll and channel pre-resolve now log a scrubbed warning.
  -->

### Patch Changes

- Updated dependencies [72ac4b1]
- Updated dependencies [9ef4b39]
- Updated dependencies [9ef4b39]
- Updated dependencies [9ef4b39]
  - @cosmicdrift/kumiko-framework@0.383.0
  - @cosmicdrift/kumiko-types@0.383.0
  - @cosmicdrift/kumiko-renderer@0.383.0
  - @cosmicdrift/kumiko-guards@0.383.0
  - @cosmicdrift/kumiko-testing@0.383.0
  - @cosmicdrift/kumiko-server-runtime@0.383.0
  - @cosmicdrift/kumiko-bundled-features@0.383.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.383.0

## 0.382.0

### Patch Changes

- Updated dependencies [7548064]
  - @cosmicdrift/kumiko-testing@0.382.0
  - @cosmicdrift/kumiko-bundled-features@0.382.0
  - @cosmicdrift/kumiko-framework@0.382.0
  - @cosmicdrift/kumiko-renderer@0.382.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.382.0
  - @cosmicdrift/kumiko-server-runtime@0.382.0
  - @cosmicdrift/kumiko-guards@0.382.0
  - @cosmicdrift/kumiko-types@0.382.0

## 0.381.0

### Patch Changes

- Updated dependencies [0d2692f]
- Updated dependencies [5470b13]
  - @cosmicdrift/kumiko-renderer@0.381.0
  - @cosmicdrift/kumiko-testing@0.381.0
  - @cosmicdrift/kumiko-bundled-features@0.381.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.381.0
  - @cosmicdrift/kumiko-server-runtime@0.381.0
  - @cosmicdrift/kumiko-framework@0.381.0
  - @cosmicdrift/kumiko-guards@0.381.0
  - @cosmicdrift/kumiko-types@0.381.0

## 0.380.0

### Patch Changes

- Updated dependencies [07ccdc9]
  - @cosmicdrift/kumiko-framework@0.380.0
  - @cosmicdrift/kumiko-types@0.380.0
  - @cosmicdrift/kumiko-testing@0.380.0
  - @cosmicdrift/kumiko-bundled-features@0.380.0
  - @cosmicdrift/kumiko-guards@0.380.0
  - @cosmicdrift/kumiko-renderer@0.380.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.380.0
  - @cosmicdrift/kumiko-server-runtime@0.380.0

## 0.379.0

### Minor Changes

- aa886cc: Fixes for the gaps the attack tests found: form drafts are encrypted per owner, SSE entity signals follow the read access of the connection, late Stripe events no longer roll a subscription back, unknown e-mail addresses count towards the login lockout, and cause details no longer leak when NODE_ENV is missing.
  
  <!-- kumiko-changes
  feature: form-draft
  type: breaking
  title: Form draft content is encrypted per owner
  detail: The jsonb field draft carries personal: { of: "ownerId" }, so its content is stored as ciphertext in events and in read_form_drafts; the delete event no longer keeps the plaintext in previous. The PII event backfill (jsonb-objects-v3) encrypts existing events once on the next boot and rebuilds the table. The column type stays jsonb, so there is no schema change.
  migration: Nothing to run; the backfill happens on boot. Code that reads read_form_drafts.draft with raw SQL must decrypt it (decryptPiiFieldValues) or use the form-draft lookup helpers; the get and list queries are unchanged for clients.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: PII backfill encrypts jsonb object and array fields
  detail: runPiiEventBackfill and backfillEventPiiEncryption now retro-encrypt plaintext jsonb objects and arrays of personal fields and personal jsonb scalars, and createPiiBackfillStateTable bootstraps under an advisory lock so concurrent first boots no longer skip the ALTER. Completed backfill states rerun once because the transform version changed.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: applyEntityEvent is exported from the db barrel, extension sources accept auto-verbs
  detail: applyEntityEvent can be used by extendEntityProjection apply handlers to project stored entity events of a foreign aggregate type. validateProjectionApplyKeys accepts the entity auto-verbs for an extension source that is not a registered entity.
  -->
  
  <!-- kumiko-changes
  feature: document-ingest-foundation
  type: fix
  title: documentExtract projection survives a rebuild
  detail: DOCUMENT_EXTRACT_AGGREGATE_TYPE is exported, and the documentExtract entity projection applies the stored document-extract.* events, so rebuildProjection restores the rows. No event is rewritten.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: SSE entity signals follow the read access of the connection
  detail: A signed-in connection receives an entity signal only when a query reading that entity lets one of its roles in (SseRouteOptions.entityReadAccess, built by collectEntityReadAccess). Entities without a reading query no longer go on the channel. When the reading access depends on a row or owner filter, the signal goes out without id and version, so a client refetches its query instead of learning which row changed.
  migration: Apps that rely on a signal for an entity no query exposes to the user must add a query for that entity with a matching access rule. Custom buildServer callers that build SseRouteOptions themselves must pass entityReadAccess.
  -->
  
  <!-- kumiko-changes
  feature: billing-foundation
  type: fix
  title: Late Stripe events are dropped
  detail: The Stripe plugin passes event.created as providerEventAt, process-event stores it as providerEventAtIso in the subscription event and drops a created, updated or canceled event that is older than one already stored (result stale: true). A canceled subscription is no longer reactivated by a late delivery. Providers without a timestamp are unaffected; no migration.
  -->
  
  <!-- kumiko-changes
  feature: tags
  type: fix
  title: assign-tag and delete-tag no longer race
  detail: Re-assigning a tag after it was deleted no longer restores the assignment of a gone tag. assign-tag and delete-tag now take the same per-tag advisory lock, so a parallel assign can no longer leave an assignment for a deleted tag.
  -->
  
  <!-- kumiko-changes
  feature: auth-email-password
  type: fix
  title: Unknown e-mail addresses count towards the login lockout
  detail: Failed logins for unknown or deleted addresses are counted under a keyed digest of the normalized address (ctx.rateLimitDigest, derived from the JWT secret), so after the threshold they answer account_locked like a registered address and the lock no longer reveals which addresses exist. Without a digest key the old invalid_credentials answer stays.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Cause details only with NODE_ENV development or test
  detail: internal_error responses and write error infos carry the cause snapshot (name, message, stack) only when NODE_ENV is explicitly development or test. A missing or misspelled NODE_ENV no longer exposes stack traces, paths or upstream URLs. kumiko-dev starts the server with NODE_ENV=development when none is set, so local dev keeps the details; a dev script that runs the server directly (bun --watch bin/server.ts) must set NODE_ENV=development itself to see them.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Global IP rate-limit middleware default matches runProdApp
  detail: globalIpRateLimit defaults to 600 requests per 60 seconds (was 1000). DEFAULT_GLOBAL_RATE_LIMIT is exported from the api barrel and shared with server-runtime. authEndpointRateLimit keeps its default of 5 per 60 seconds.
  migration: Apps that use globalIpRateLimit directly and relied on 1000 pass limit explicitly. runProdApp users see no change.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Boot warning when /metrics is off in production
  detail: buildServer logs a warning in production when no metrics option is set, which happens when PROMETHEUS_METRICS_TOKEN is unset.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Empty list with an active default filter offers "Show all"
  detail: A list that is empty only because its defaultFilters are on says so and offers a Show all button instead of the "create the first one" text. The hard-coded Loading… banners use the kumiko.widget.loading key, so they follow the locale.
  -->
  
  <!-- kumiko-changes
  feature: locale-de
  type: improvement
  title: Translations for the default-filter empty state
  detail: kumiko.list.empty.defaultFiltered and kumiko.list.empty.showAll are translated in de, es, fr and it.
  -->
  
  <!-- kumiko-changes
  feature: renderer-puppeteer-client
  type: improvement
  title: Retry documentation matches the client
  detail: The client retries 502, 503 and network errors; other 5xx and client timeouts fail at once because the render already ran. The feature description no longer promises a retry for every 5xx.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Count messages use singular and plural forms
  detail: Nine count messages (template usage, mail preview entries, layout origin and footer, tag delete confirmation, embedded-list paste warnings) now come as .one and .other keys in en, de, es, fr and it, so "1 template" no longer reads "1 templates". Apps that override these keys must rename them to .one and .other.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: runDevApp stop releases the late-bound revokers
  detail: stop() swaps the session and PAT revokers that boot bound onto the auth-mfa, sessions and personal-access-tokens feature instances for inert ones, and those features now accept a new binding on a second boot instead of keeping the first. A later app or test stack on the same feature instances no longer reaches the closed database connection.
  -->
- ece210b: setupAppTestStack accepts featureToggles.
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: setupAppTestStack featureToggles option
  detail: featureToggles true mounts the feature-toggles feature and binds it, so a disabled feature is unreachable in the test stack. It cannot be combined with effectiveFeatures.
  -->
- 7b01b0d: `kumiko check` fails on non-exact Kumiko dependency pins and on a private app without `kumiko.deploy.infraRef`. The guards gain the subpath-exports and guards-doc-drift checks, and the direct-fetch guard honors `kumiko-lint-ignore direct-fetch` instead of `guard-allow`.
  
  <!-- kumiko-changes
  feature: dev-server
  type: breaking
  title: kumiko check managed rejects loose Kumiko pins and a missing infraRef
  detail: In an app, all @cosmicdrift/kumiko-*, create-kumiko-app and @cosmicdriftgamestudio/kumiko-* dependencies must be exact versions (workspace specs are allowed) on one version per scope. A private app without kumiko.deploy.infraRef is an error instead of a warning. In @cosmicdrift/kumiko-dev-server, listManagedWarnings is now listManagedErrors and ManagedCheckResult.warnings is now errors.
  migration: Pin the Kumiko dependencies without ^ or ~ and to one version per scope. Set kumiko.deploy.infraRef to an infra tag (reusables-vX.Y.Z) in package.json. Programmatic callers: rename listManagedWarnings to listManagedErrors and ManagedCheckResult.warnings to errors.
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: direct-fetch guard uses kumiko-lint-ignore
  detail: The guard-allow direct-fetch marker is no longer parsed. The guard now honors kumiko-lint-ignore direct-fetch with a specific reason, like the other guards.
  migration: Replace guard-allow direct-fetch comments with kumiko-lint-ignore direct-fetch followed by the reason.
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: Subpath-exports and guards-doc-drift checks
  detail: The subpath-exports check fails when a published package ships src/<feature>/web.ts without the matching exports key. The guards-doc-drift check keeps docs/reference/guards.md in sync with the guard sources, and a registry test fails when a guard file is not registered.
  -->

### Patch Changes

- Updated dependencies [ba1a10e]
- Updated dependencies [ba1a10e]
- Updated dependencies [aa886cc]
- Updated dependencies [ba1a10e]
- Updated dependencies [2a057b1]
- Updated dependencies [5876d7b]
- Updated dependencies [ba1a10e]
- Updated dependencies [ba1a10e]
- Updated dependencies [ba1a10e]
- Updated dependencies [632da48]
- Updated dependencies [632da48]
- Updated dependencies [94d55c0]
- Updated dependencies [d72e1fc]
- Updated dependencies [ba1a10e]
- Updated dependencies [632da48]
- Updated dependencies [e71d63f]
- Updated dependencies [ba1a10e]
- Updated dependencies [ba1a10e]
- Updated dependencies [9d81e04]
- Updated dependencies [ba1a10e]
- Updated dependencies [7b01b0d]
- Updated dependencies [7b01b0d]
- Updated dependencies [ece210b]
- Updated dependencies [7b01b0d]
- Updated dependencies [7b01b0d]
- Updated dependencies [ece210b]
- Updated dependencies [ece210b]
- Updated dependencies [ece210b]
- Updated dependencies [ece210b]
- Updated dependencies [ece210b]
- Updated dependencies [ece210b]
- Updated dependencies [ece210b]
- Updated dependencies [ece210b]
- Updated dependencies [ece210b]
- Updated dependencies [ece210b]
- Updated dependencies [434be6e]
  - @cosmicdrift/kumiko-renderer@0.379.0
  - @cosmicdrift/kumiko-framework@0.379.0
  - @cosmicdrift/kumiko-types@0.379.0
  - @cosmicdrift/kumiko-bundled-features@0.379.0
  - @cosmicdrift/kumiko-server-runtime@0.379.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.379.0
  - @cosmicdrift/kumiko-testing@0.379.0
  - @cosmicdrift/kumiko-guards@0.379.0

## 0.378.0

### Minor Changes

- a08f6d6: Only the SystemAdmin edits templates by default. An app unlocks TenantAdmins per kind and slug with `createTemplateResolverFeature({ tenantEditable: [{ kind, slug, access }] })`; reading and delivery are unchanged. Template collections without an `access` rule are SystemAdmin-only. The document designer takes `createDocumentDesignerFeature({ access })` for its editor screens, and `composeRendererStack` passes `templateResolver` options through.
  
  <!-- kumiko-changes
  feature: template-resolver
  type: breaking
  title: Template editing is SystemAdmin-only unless the app unlocks it
  detail: Every tenant write handler, the overview and resource upload accept SystemAdmin only, plus the roles of the tenantEditable entries. A write on a template that is not unlocked fails with templateNotTenantEditable. The test send follows the same rule. For a non-SystemAdmin an unknown template id answers 403 like a locked one, so the response does not reveal whether it exists. Collections without an access rule default to SystemAdmin.
  migration: Where TenantAdmins must keep editing a template, pass tenantEditable to createTemplateResolverFeature, for example tenantEditable: [{ kind: "mail", slug: "billing:notify:invoice-issued", access: { roles: ["TenantAdmin"] } }]. Give template collections an explicit access rule if tenants should manage them.
  -->
  
  <!-- kumiko-changes
  feature: document-designer
  type: breaking
  title: Designer screens are SystemAdmin-only unless the app passes access
  detail: The templates screen, layout, PDF and mail editors are visible to SystemAdmin only by default. createDocumentDesignerFeature takes an optional access rule whose roles are added.
  migration: Pass createDocumentDesignerFeature({ access: templateEditAccess(tenantEditable) }) with the same entries given to the template resolver when TenantAdmins edit templates.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: composeRendererStack forwards templateResolver options
  detail: RendererStackOptions.templateResolver is passed to createTemplateResolverFeature, so an app can set tenantEditable.
  -->

### Patch Changes

- 6352d97: The pre-push shim no longer executes a `kumiko-pre-push` from an untrusted ancestor. The upward walk ends at `$HOME` (inclusive) and skips ancestors owned by another user or writable by group or others, such as `/tmp`.
  
  `@cosmicdrift/kumiko-framework/search` exports `collectSearchableFieldNames` and `configureTenantSearchIndex`, so apps stop copying the per-tenant index setup. `@cosmicdrift/kumiko-server-runtime` exports `diskFileRoute`, an anonymous GET route that serves allowlisted disk files with ETag and 304. `@cosmicdrift/kumiko-renderer/flow-diagram` exports `renderFlow` and the `FlowSpec` types for static animated SVG flow diagrams.
  
  Stock caps reserve atomically under a per-tenant advisory lock, so two parallel writes can no longer both pass the cap. The document designer ships its own stylesheet, disables Upload when the files feature is not mounted, and disables the test mail with a hint when the server cannot resolve an address (new `send-test-status` query).
  
  <!-- kumiko-changes
  feature: guards
  type: fix
  title: Pre-push shim skips untrusted ancestors and stops at $HOME
  detail: The shim walked up to / and could exec a kumiko-pre-push planted in /tmp or another shared directory. The walk now ends at $HOME and skips ancestors that another user owns or that group or others can write to.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Search index setup helpers
  detail: collectSearchableFieldNames(registry) returns the deduplicated searchable fields of all entities and configureTenantSearchIndex(adapter, registry, tenantId) configures a tenant index with them, both exported from the search entry.
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: diskFileRoute for allowlisted disk files
  detail: diskFileRoute({ path, resolveFile }) returns an anonymous GET extra route with a :file parameter. resolveFile maps the raw name to a disk path or null for 404; the file is served with mime type, ETag and 304 handling.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: flow-diagram subpath
  detail: "@cosmicdrift/kumiko-renderer/flow-diagram" exports renderFlow(spec) and the FlowSpec, FlowNode, FlowEdge, FlowIcon types, a pure string function that renders an animated SVG flow diagram.
  -->
  
  <!-- kumiko-changes
  feature: cap-counter
  type: fix
  title: Stock caps are atomic under parallel writes
  detail: withStockCap now takes a transaction-scoped advisory lock per tenant and cap, so concurrent creates cannot both pass the check and exceed the cap.
  -->
  
  <!-- kumiko-changes
  feature: template-resolver
  type: improvement
  title: send-test-status query for the template test mail
  detail: template-resolver:query:send-test-status answers whether a test mail can be sent (canSend) and, if not, why (no_channel or no_address), so clients can disable the action instead of failing on send.
  -->
  
  <!-- kumiko-changes
  feature: document-designer
  type: improvement
  title: Stylesheet export for the designer
  detail: "@cosmicdrift/kumiko-document-designer/web/styles.css" registers the designer's own Tailwind sources. Apps that embed the designer import it after the renderer stylesheet.
  -->
  
  <!-- kumiko-changes
  feature: document-designer
  type: fix
  title: Upload and test mail follow the server's capabilities
  detail: Upload is disabled with a hint when the files feature is not mounted, and the test mail button is disabled with a hint when the server has no email channel or no address for the user.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: Renderer stylesheet no longer scans the document designer
  detail: The renderer stylesheet stopped scanning the document designer sources by relative path, which broke in isolated installs.
  migration: Apps that embed the document designer add `@import "@cosmicdrift/kumiko-document-designer/web/styles.css";` after the renderer stylesheet import in their styles.css.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: TenantDb.advisoryXactLock
  detail: ctx.db.advisoryXactLock(namespace, key) takes a transaction-scoped pg_advisory_xact_lock keyed on the handle's own tenantId plus key, so tenants never contend and the caller cannot pick another tenant. It needs no unsafeRaw grant.
  -->
  
  <!-- kumiko-changes
  feature: cap-counter
  type: improvement
  title: withStockCap no longer widens the handler's grants
  detail: withStockCap serialises through TenantDb.advisoryXactLock instead of ctx.db.unsafeRaw(), so wrapped handlers no longer receive an implicit unsafeRaw grant.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Boot check for projectionList writeHandler actions
  detail: Boot now rejects projectionList rowActions and toolbarActions of kind writeHandler whose handler is not a registered write-handler QN. Such actions only failed on click before.
  migration: Fix the handler QN to "<feature>:write:<short>" of a handler declared via r.writeHandler(...), or remove the action. Apps that fail to boot name the screen and action id in the error.
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: fix
  title: Pre-push shim also vets node_modules/.bin
  detail: The shim now requires node_modules/.bin itself to be owned by the user and not group or world writable before executing kumiko-pre-push from it, in the guards hook and the dev-server husky template.
  -->
- Updated dependencies [2d7ee3e]
- Updated dependencies [ebdac5c]
- Updated dependencies [f47cbd1]
- Updated dependencies [0250376]
- Updated dependencies [bde6050]
- Updated dependencies [b029d91]
- Updated dependencies [b029d91]
- Updated dependencies [a08f6d6]
- Updated dependencies [e75268c]
- Updated dependencies [a08f6d6]
- Updated dependencies [a08f6d6]
- Updated dependencies [6352d97]
  - @cosmicdrift/kumiko-types@0.378.0
  - @cosmicdrift/kumiko-framework@0.378.0
  - @cosmicdrift/kumiko-bundled-features@0.378.0
  - @cosmicdrift/kumiko-renderer@0.378.0
  - @cosmicdrift/kumiko-guards@0.378.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.378.0
  - @cosmicdrift/kumiko-server-runtime@0.378.0
  - @cosmicdrift/kumiko-testing@0.378.0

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
- c00af64: kumiko-headless moves into kumiko-renderer as `@cosmicdrift/kumiko-renderer/headless` and kumiko-dispatcher-live as `@cosmicdrift/kumiko-renderer/live`. The old packages stay as deprecated re-export shims until the consumer pass of wave 4. The `package-merge` codemod rewrites imports and package.json dependencies for both moves.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: headless and the live dispatcher moved into renderer
  detail: The headless UI logic is exported from @cosmicdrift/kumiko-renderer/headless (with /headless/apex, /headless/dispatcher and /headless/locale-routing), the HTTP dispatcher from @cosmicdrift/kumiko-renderer/live. @cosmicdrift/kumiko-headless and @cosmicdrift/kumiko-dispatcher-live now only re-export these subpaths and are removed after the consumer pass of wave 4.
  migration: Run bun kumiko-upgrade --apply, or bun kumiko codemod package-merge . --write. It rewrites imports of @cosmicdrift/kumiko-headless (and its subpaths) to @cosmicdrift/kumiko-renderer/headless and imports of @cosmicdrift/kumiko-dispatcher-live to @cosmicdrift/kumiko-renderer/live, and replaces both dependencies in package.json with kumiko-renderer.
  codemod: scripts/codemod/package-merge.ts
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: package-merge codemod covers headless and dispatcher-live
  detail: The mapping table of the package-merge codemod gained the headless and dispatcher-live moves into kumiko-renderer.
  codemod: scripts/codemod/package-merge.ts
  -->
  
  <!-- kumiko-changes
  feature: headless
  type: improvement
  title: kumiko-headless is a deprecated shim over kumiko-renderer/headless
  detail: The package only re-exports @cosmicdrift/kumiko-renderer/headless and its subpaths and is removed after the consumer pass of wave 4.
  migration: Import from @cosmicdrift/kumiko-renderer/headless, or run bun kumiko codemod package-merge . --write.
  -->
  
  <!-- kumiko-changes
  feature: dispatcher-live
  type: improvement
  title: kumiko-dispatcher-live is a deprecated shim over kumiko-renderer/live
  detail: The package only re-exports @cosmicdrift/kumiko-renderer/live and is removed after the consumer pass of wave 4.
  migration: Import from @cosmicdrift/kumiko-renderer/live, or run bun kumiko codemod package-merge . --write.
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: renderer-boundaries guard scans headless and live for imports only
  detail: The headless and live subtrees of kumiko-renderer must not import react-dom, jsdom or renderer-web; the symbol and JSX rules of the shared layer no longer apply to them. The section-fields-raw scope follows the moved headless sources.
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
- Updated dependencies [ae10fa6]
- Updated dependencies [e552c13]
- Updated dependencies [e3ecf83]
- Updated dependencies [c00af64]
- Updated dependencies [60a29a8]
- Updated dependencies [9400d43]
- Updated dependencies [c00af64]
- Updated dependencies [c00af64]
- Updated dependencies [fd450c2]
  - @cosmicdrift/kumiko-bundled-features@0.377.0
  - @cosmicdrift/kumiko-renderer@0.377.0
  - @cosmicdrift/kumiko-framework@0.377.0
  - @cosmicdrift/kumiko-types@0.377.0
  - @cosmicdrift/kumiko-guards@0.377.0
  - @cosmicdrift/kumiko-testing@0.377.0
  - @cosmicdrift/kumiko-server-runtime@0.377.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.377.0

## 0.376.0

### Minor Changes

- 05ba6c5: runDevApp and runWorkerApp understand the declarative boot options of runProdApp, and the default mail resolver stops reaching users outside the notifying tenant.
  
  `runDevApp` takes `mail`, `fileStorage`, `kmsMode`, `billing`, `seeds` (shortcuts plus free seeds that get the test stack), `demoMode`, `envSchema` and `featureToggles`; `runWorkerApp` takes `mail`, `fileStorage`, `kmsMode`, `billing`, `featureToggles` and `envSchema` and understands every `KUMIKO_DRY_RUN_ENV` mode. All of them resolve through the same functions as `runProdApp`. `featureToggles: true` mounts feature-toggles and layers the global operator switches over the tier resolver; `composeSaasStack({ featureToggles: true })` expects it. `runProdApp` seeds and `extraContext` factories receive `masterKeyProvider` and `configEncryption`; `appOverrides` overrides tenant-model, branding and seo defaults.
  
  <!-- kumiko-changes
  feature: server-runtime
  type: breaking
  title: effectiveFeatures is gone from runProdApp, runDevApp and runWorkerApp
  detail: The effectiveFeatures option of the boot functions is removed. Global operator switches come from the featureToggles option, tier gating from the tier-engine feature, which the boot functions wire themselves.
  migration: Replace a hand-built effectiveFeatures resolver with featureToggles true (global switches) and mount createTierEngineFeature for tier gating. A custom resolver that did neither has no replacement on the boot functions; wire it through createKumikoServer or setupTestStack in tests. The boot functions now abort when the option is still passed, because an ignored option would drop an operator kill-switch silently; the same goes for a feature-toggles feature in features without the featureToggles option, or with it set (the option mounts the feature).
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: breaking
  title: The default mail resolver only reaches members of the notifying tenant
  detail: The default resolveEmail of the mail boot option returns an address for a notification from a tenant other than the system tenant only if the user is a member of that tenant or holds the SystemAdmin role in the stored user row. Everyone else resolves to null and the mail is skipped. The new option mail.recipientScope takes "membership" (default) or "any", which restores the old behaviour of reaching every user. EmailChannelOptions resolveEmail now receives the tenant database as TenantDb instead of unknown.
  migration: Apps that notify users outside the notifying tenant on purpose, for example merchants reached from a SystemAdmin context, set mail recipientScope to "any" or keep their own resolveEmail. Apps whose notifications go to members of the active tenant need no change. Known consumers on the default: offlot-app (main.ts) reaches merchants and SystemAdmins across tenants and needs recipientScope any; publicstatus (main.ts), show-pony, solon (main.ts) and kumiko-studio (main.ts) take the default, which fits notifications to members of the active tenant. money-horse and phronexsis keep their own resolveEmail. Per-app resolvers that only copied the membership check can be deleted. A custom resolveEmail that cast ctx.db can drop the cast.
  -->
  
  <!-- kumiko-changes
  feature: channel-email
  type: improvement
  title: resolveEmail receives a typed tenant database
  detail: The context of EmailChannelOptions resolveEmail types db as TenantDb, so resolvers read tables without a cast.
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: runDevApp and runWorkerApp take the declarative boot options
  detail: mail, fileStorage, kmsMode, billing, seeds, demoMode, envSchema and featureToggles work in runDevApp, and mail, fileStorage, kmsMode, billing, featureToggles and envSchema in runWorkerApp, through the same resolve functions as runProdApp. The worker honours KUMIKO_DRY_RUN_ENV with an env schema. A stack that sets runSingleInstance false only warns when no worker mounts the features.
  migration: RunDevAppOptions.seeds is now `readonly SeedFn[] | RunDevAppSeedsConfig`. Code that spreads `seeds` from an object typed as RunDevAppOptions no longer type-checks; declare that object with `satisfies RunDevAppOptions` so the array type survives, or build the seed list separately. An app that lists createFeatureTogglesFeature() in the features passed to runDevApp or runProdApp removes it there and sets `featureToggles: true`.
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: featureToggles, appOverrides and secrets in boot deps
  detail: featureToggles true mounts feature-toggles and layers the global switches over the tier resolver in runProdApp, runDevApp and runWorkerApp. appOverrides sets tenant-model, branding and seo defaults. masterKeyProvider and configEncryption reach extraContext factories, system wiring and seed functions, so an app no longer resolves its KEK a second time.
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: Boot errors for removed and half-wired feature toggles
  detail: runProdApp, runDevApp and runWorkerApp abort when the removed effectiveFeatures option is still passed, and when feature-toggles sits in features without the featureToggles option. runWorkerApp now enforces a stack that expects featureToggles, so a worker cannot keep running jobs and event handlers of features an operator switched off.
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: Named S3 provider names are validated at boot
  detail: fileStorage.providers refuses the names s3-env, s3 and inmemory, which the bundled providers register, and a name listed twice. A tenant admin can still select any mounted provider through the file-foundation provider config, so name a provider only if every tenant may use its bucket.
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: Named S3 providers and a corrected SMTP_HOST description
  detail: fileStorage.providers takes entries with name, envPrefix and lazy, each validated through createS3EnvSchema with its own prefix. The SMTP_HOST description in the env schema of mail smtp-env now says the variable is required.
  -->
  
  <!-- kumiko-changes
  feature: file-provider-s3
  type: improvement
  title: Named S3 provider feature
  detail: createFileProviderS3NamedEnvFeature mounts an additional S3 provider under its own name with an env prefix, next to the default one, so a second bucket needs no hand-written wiring.
  -->
  
  <!-- kumiko-changes
  feature: auth-foundation
  type: improvement
  title: authEnvSchema for auth.admin and auth.mail
  detail: authEnvSchema declares APP_BASE_URL, AUTH_ADMIN_EMAIL and AUTH_ADMIN_PASSWORD with descriptions and the pulumi secret marker; an app spreads its shape into its env schema.
  -->
  
  <!-- kumiko-changes
  feature: user-data-rights
  type: improvement
  title: DELETION_TOKEN_SECRET is part of the env schema
  detail: The feature declares DELETION_TOKEN_SECRET through its env schema, so the dry run and the pulumi inventory list it. Unset, it is derived from JWT_SECRET as before.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: composeSaasStack with stripe warns instead of requiring billing
  detail: A stripe stack without the billing option logs a boot warning instead of aborting, and composeSaasStack takes featureToggles to require that option.
  -->
  
  <!-- kumiko-changes
  feature: types
  type: improvement
  title: StackBootRequirement severity and the featureToggles option name
  detail: StackBootRequirement takes severity "warn" for requirements that only log, and BootOptionName lists featureToggles.
  -->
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

- Updated dependencies [05ba6c5]
- Updated dependencies [5274ebc]
- Updated dependencies [6a15526]
- Updated dependencies [e3e3faa]
  - @cosmicdrift/kumiko-server-runtime@0.376.0
  - @cosmicdrift/kumiko-bundled-features@0.376.0
  - @cosmicdrift/kumiko-types@0.376.0
  - @cosmicdrift/kumiko-framework@0.376.0
  - @cosmicdrift/kumiko-repo-manifest@0.376.0
  - @cosmicdrift/kumiko-testing@0.376.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.376.0
  - @cosmicdrift/kumiko-headless@0.376.0
  - @cosmicdrift/kumiko-renderer-web@0.376.0

## 0.375.0

### Patch Changes

- Updated dependencies [4ca58ad]
- Updated dependencies [5c7b19e]
  - @cosmicdrift/kumiko-bundled-features@0.375.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.375.0
  - @cosmicdrift/kumiko-server-runtime@0.375.0
  - @cosmicdrift/kumiko-testing@0.375.0
  - @cosmicdrift/kumiko-renderer-web@0.375.0
  - @cosmicdrift/kumiko-framework@0.375.0
  - @cosmicdrift/kumiko-headless@0.375.0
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
  - @cosmicdrift/kumiko-headless@0.374.0
  - @cosmicdrift/kumiko-renderer-web@0.374.0
  - @cosmicdrift/kumiko-bundled-features@0.374.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.374.0
  - @cosmicdrift/kumiko-server-runtime@0.374.0
  - @cosmicdrift/kumiko-testing@0.374.0

## 0.373.0

### Minor Changes

- 6913834: `kumiko-build` writes `dist-server/bun.lock`
  
  The server bundle's `package.json` only carries version ranges, so the runtime image installed whatever was newest at image-build time. `kumiko-build` now copies the nearest `bun.lock` above the app into `dist-server/` and runs `bun install --lockfile-only` there with the Bun that runs the build. Packages the app lock already pins keep their versions; the rest resolve fresh. Without a `bun.lock` above the app the lockfile is resolved fresh and the build prints a warning. A failing `bun install --lockfile-only` fails the build. `buildServerBundle` itself stays offline; `writeServerLockfile` is exported from `@cosmicdrift/kumiko-dev-server/cli`.
  
  The deploy template installs with `bun install --production --frozen-lockfile`.
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: kumiko-build pins dist-server dependencies with a bun.lock seeded from the app's bun.lock
  detail: The lock is written by writeServerLockfile after the bundle build and needs network or a warm Bun cache. The scaffolded Dockerfile runs bun install --production --frozen-lockfile in the runtime stage.
  migration: Apps with their own Dockerfile should run `bun install --production --frozen-lockfile` in dist-server instead of `bun install --production`.
  -->

### Patch Changes

- Updated dependencies [6913834]
- Updated dependencies [6913834]
  - @cosmicdrift/kumiko-framework@0.373.0
  - @cosmicdrift/kumiko-types@0.373.0
  - @cosmicdrift/kumiko-bundled-features@0.373.0
  - @cosmicdrift/kumiko-headless@0.373.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.373.0
  - @cosmicdrift/kumiko-renderer-web@0.373.0
  - @cosmicdrift/kumiko-server-runtime@0.373.0
  - @cosmicdrift/kumiko-testing@0.373.0

## 0.372.0

### Minor Changes

- 67238d2: `buildServerBundle` and `kumiko-build` can bundle extra server entry points
  
  Scripts such as a remote probe next to `bin/main.ts` can now ship in the same `dist-server/` image. Pass `extraEntries: ["bin/remote-probe.ts"]` to `buildServerBundle`, or `--entry bin/remote-probe.ts` (repeatable) to `kumiko-build`. Each file is emitted as `dist-server/<basename>.js` and shares the framework chunks. A missing file, or a basename that collides with `server`, `kumiko`, `worker`, `bootstrap` or another extra entry, fails the build before `dist-server/` is touched. `kumiko-build` now rejects unknown options instead of ignoring them.
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: kumiko-build --entry and buildServerBundle extraEntries bundle additional server entry points as dist-server/<basename>.js
  detail: Opt-in per file, not every bin/ helper module; the output shares the chunk files with server.js. Unknown kumiko-build options now fail the build.
  -->
- a4401ab: `kumiko check` honours the boot-validator options declared in kumiko.config.ts
  
  The boot step of `kumiko check` ran `validateBoot` without the options the app passes to `runProdApp`, so allowlisted or exempted navs still warned there. `defineAppConfig` now takes an optional `validateBootOptions` (`navAllowlist`, `navAllowlistExempt`, `warnOnUniqueAccessRoles`; `env` and the cipher stay runner-owned). The managed `kumiko/schema.ts` exports it as `VALIDATE_BOOT_OPTIONS`, `kumiko check` and `kumiko-schema validate` hand it to `validateBoot`, and a wrong shape fails the boot step with a clear message. New apps pass the same options from their `bin/main.ts` and `bin/server.ts` to `runProdApp` and `runDevApp`.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: kumiko check validates the boot configuration with the validateBootOptions from kumiko.config.ts
  detail: Set validateBootOptions in defineAppConfig (navAllowlist, navAllowlistExempt, warnOnUniqueAccessRoles); the managed kumiko/schema.ts exports it as VALIDATE_BOOT_OPTIONS and kumiko check validates with it. Apps with a hand-written kumiko/schema.ts can export VALIDATE_BOOT_OPTIONS themselves.
  migration: Existing apps get the new line in kumiko/schema.ts through `kumiko-upgrade --apply` (managed file). The bin files belong to the app: pass `...(appConfig.validateBootOptions && { validateBootOptions: appConfig.validateBootOptions })` to runProdApp in bin/main.ts and to runDevApp in bin/server.ts (import appConfig from "../kumiko.config") so runtime and kumiko check agree.
  -->
- 2cb8b4f: `resolvePageHead` receives the request's preferred locales
  
  The resolver input gains `preferredLocales`: an ordered, canonicalized, deduplicated list with a valid `?lang=` first, then every Accept-Language tag by q (q=0 and malformed tags dropped, header order breaks ties). A resolver can walk it and use the first locale it has content for, instead of parsing the header itself. `runProdApp`, `runDevApp` and `hostDispatch` pages all pass it. `@cosmicdrift/kumiko-framework/i18n` exports `rankAcceptLanguage` and `rankPreferredLocales`; `pickAcceptLanguage` behaves as before. With a page-head resolver configured, `runProdApp` HTML responses send `Vary: Host, Accept-Language`, so a shared cache keeps the locale variants apart.
  
  <!-- kumiko-changes
  feature: headless
  type: improvement
  title: resolvePageHead gets preferredLocales (?lang= first, then Accept-Language by q) so resolvers can pick a content locale
  detail: Callers constructing PageHeadResolveInput themselves must now pass preferredLocales (an empty array when no preference is known).
  -->

### Patch Changes

- 7c04d2a: App unsubscribe pages can wear the tenant's mail look
  
  <!-- kumiko-changes
  feature: delivery
  type: improvement
  title: createUnsubscribePageChromeReader gives app routes the tenant branding for unsubscribe pages
  detail: The JSDoc of renderUnsubscribeResultPage pointed to a chrome read that only works for SystemAdmin, so app routes for legacy unsubscribe links rendered without branding. The new `createUnsubscribePageChromeReader({ dispatchSystemQuery })` returns `(tenantId, locale) => MailChrome | null`, failing soft to null. Build it once in the `wire` hook, whose deps now also carry `dispatchSystemQuery` (runProdApp, runWorkerApp.wireComponents, createKumikoServer), and call it with a tenant the route resolved itself, for example from the Host, never with a tenantId from the query string or body. The chrome query itself stays SystemAdmin-only; anonymous `/api/query` callers are still rejected for every tenant.
  -->
- Updated dependencies [a4401ab]
- Updated dependencies [de53a14]
- Updated dependencies [16ab9fe]
- Updated dependencies [7c04d2a]
- Updated dependencies [7c04d2a]
- Updated dependencies [7c04d2a]
- Updated dependencies [a45b3ee]
- Updated dependencies [5cd8710]
- Updated dependencies [236858e]
- Updated dependencies [5cd8710]
- Updated dependencies [5cd8710]
- Updated dependencies [27b759f]
- Updated dependencies [5cd8710]
- Updated dependencies [5cd8710]
- Updated dependencies [221f81c]
- Updated dependencies [dca222d]
- Updated dependencies [2cb8b4f]
- Updated dependencies [5cd8710]
- Updated dependencies [7c04d2a]
- Updated dependencies [4224023]
- Updated dependencies [9bc4bc4]
- Updated dependencies [7c04d2a]
  - @cosmicdrift/kumiko-framework@0.372.0
  - @cosmicdrift/kumiko-bundled-features@0.372.0
  - @cosmicdrift/kumiko-server-runtime@0.372.0
  - @cosmicdrift/kumiko-headless@0.372.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.372.0
  - @cosmicdrift/kumiko-testing@0.372.0
  - @cosmicdrift/kumiko-renderer-web@0.372.0
  - @cosmicdrift/kumiko-types@0.372.0

## 0.371.1

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.371.1
  - @cosmicdrift/kumiko-framework@0.371.1
  - @cosmicdrift/kumiko-headless@0.371.1
  - @cosmicdrift/kumiko-renderer-mail-html@0.371.1
  - @cosmicdrift/kumiko-renderer-web@0.371.1
  - @cosmicdrift/kumiko-server-runtime@0.371.1
  - @cosmicdrift/kumiko-testing@0.371.1
  - @cosmicdrift/kumiko-types@0.371.1

## 0.371.0

### Minor Changes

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

### Patch Changes

- Updated dependencies [5a822b2]
  - @cosmicdrift/kumiko-bundled-features@0.371.0
  - @cosmicdrift/kumiko-server-runtime@0.371.0
  - @cosmicdrift/kumiko-framework@0.371.0
  - @cosmicdrift/kumiko-testing@0.371.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.371.0
  - @cosmicdrift/kumiko-headless@0.371.0
  - @cosmicdrift/kumiko-renderer-web@0.371.0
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
- a02e354: New bundled feature host-routing
  
  <!-- kumiko-changes
  feature: host-routing
  type: improvement
  title: createHostRoutingFeature and createHostDispatch route tenants by host or path
  detail: One HostRoutingOptions object ({ tenantBy: "host" } or { tenantBy: "path", tenantPathPrefix }, plus baseDomain, apex, tenant, unknownTenant?, hosts?, locales?) drives both halves. createHostRoutingFeature registers an authoritative Host-header tenant resolver in host mode and, in both modes, an existence check that admits only enabled, active tenants. apexAnonymousTenantId gives anonymous apex calls a tenant (e.g. SYSTEM_TENANT_ID); without it the apex answers tenant_required. createHostDispatch is a runProdApp hostDispatch: HTML file and optional CSP per surface (without csp the runProdApp default applies), a 301 from the default-locale prefix to the unprefixed path, and 404 for unknown tenants and hosts. toDevHostDispatch(dispatch, { entries, staticDir }) from @cosmicdrift/kumiko-dev-server plugs the same decision into the dev server. Apps with their own routing feature and hostDispatch move to these; app-specific redirects or custom domains wrap the dispatch function.
  -->
- 79a0aa6: Stacks name the runProdApp option they need, plus auth, SaaS and security stacks
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: runProdApp names the stack and the boot option it is missing
  detail: Features returned by the compose*Stack helpers carry bootRequires ({ stack, options }), a new optional FeatureDefinition field; BootOptionName and StackBootRequirement are exported from @cosmicdrift/kumiko-framework/engine. runProdApp checks them before it wires the boot options and fails with "[runProdApp] stacks in `features` need boot options that are not set:" followed by one line per gap, for example "composeSaasStack needs the boot option `billing`: set billing: { stripe: { priceToTier }, defaultTier }". composeMailStack and composeUserDataRightsStack need mail (or a mounted channel-email), composeFileStack without providers needs fileStorage (or a mounted file provider), composeGdprStack and composeSecurityStack need kmsMode (or kms / allowPlaintextPii), composeSecurityStack also fails with rateLimit: false, composeSaasStack with billing "stripe" needs billing (or a mounted subscription provider). composeFileStack takes providers as optional now. The renderer, pages, ops and identity stacks need no option. resolveBillingOption is exported from @cosmicdrift/kumiko-server-runtime/boot-options/billing for tests that mount the billing wiring on a test stack.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: composeAuthStack, composeSaasStack and composeSecurityStack
  detail: composeAuthStack({ sessions?, mfa?, accountSecurity? }) mounts auth-foundation and sessions, with mfa also auth-mfa and account-security; the password login still comes from the auth option or composeFeatures. composeSaasStack({ billing: "stripe" | "mollie", tiers, caps?, waitlist?, billingFoundation? }) mounts billing-foundation and tier-engine, cap-counter plus cap-overview with caps, waitlist with waitlist. With "stripe" the runProdApp billing option mounts subscription-stripe and the tier-sync webhook route; with "mollie" the stack mounts subscription-mollie from the mollie options and the app adds the webhook route. composeSecurityStack({ includeSessions? }) mounts sessions, crypto-shredding, rate-limiting and audit. composeGdprStack({ selfService: { userDataRights? } }) adds sessions, user-data-rights and user-profile in the order dsgvoSelfServiceFeatures used. billing-foundation requires tenant-lifecycle and compliance-profiles, which composeGdprStack({ tenantLifecycle: true }) mounts. user-profile in selfService requires user-data-rights-defaults and auth-email-password; composeUserDataRightsStack mounts the defaults, and the login comes from the auth option. Recipe: samples/recipes/compose-stacks.
  -->
  
  <!-- kumiko-changes
  feature: presets
  type: improvement
  title: securityBaselineFeatures and dsgvoSelfServiceFeatures are deprecated
  detail: Both presets stay for one release. Replace securityBaselineFeatures({ includeSessions }) with composeSecurityStack({ includeSessions }) and dsgvoSelfServiceFeatures({ userDataRights }) with composeGdprStack({ selfService: { userDataRights } }), both from @cosmicdrift/kumiko-dev-server/compose-stacks. The stacks mount the same features in the same order.
  -->
  
  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: runProdApp effectiveFeatures is deprecated
  detail: effectiveFeatures stays for one release. createTierEngineFeature({ tierMap }), or composeSaasStack, builds the per-tenant feature resolver at boot, and the prod-only features come from the mail, fileStorage and billing options.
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

### Patch Changes

- Updated dependencies [8ff5d19]
- Updated dependencies [a02e354]
- Updated dependencies [a02e354]
- Updated dependencies [79a0aa6]
- Updated dependencies [2930518]
- Updated dependencies [8ff5d19]
- Updated dependencies [4a6e151]
- Updated dependencies [a02e354]
- Updated dependencies [c051152]
- Updated dependencies [8ff5d19]
- Updated dependencies [75c45e4]
- Updated dependencies [2930518]
- Updated dependencies [cbaaeb8]
- Updated dependencies [2930518]
- Updated dependencies [2930518]
- Updated dependencies [7fa8420]
- Updated dependencies [8ff5d19]
  - @cosmicdrift/kumiko-server-runtime@0.370.0
  - @cosmicdrift/kumiko-framework@0.370.0
  - @cosmicdrift/kumiko-testing@0.370.0
  - @cosmicdrift/kumiko-bundled-features@0.370.0
  - @cosmicdrift/kumiko-types@0.370.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.370.0
  - @cosmicdrift/kumiko-headless@0.370.0
  - @cosmicdrift/kumiko-renderer-web@0.370.0

## 0.369.0

### Minor Changes

- 57c0cff: runDevApp takes the unsubscribe option, and the unsubscribe result page is exported
  
  <!-- kumiko-changes
  feature: delivery
  type: improvement
  title: Unsubscribe links in dev and a reusable result page
  detail: runDevApp accepts unsubscribe: { secret, tenantOrigin? } like runProdApp, mounts the unsubscribe routes and signs the links (base URL from auth.mail.baseUrl or APP_BASE_URL). Both share resolveUnsubscribeWiring from server-runtime. delivery exports renderUnsubscribeResultPage({ kind: "unsubscribed" | "resubscribed" | "failed", locale, resubscribeToken? }), the page the unsubscribe routes answer with, for apps that serve their own (e.g. legacy) unsubscribe links; without a resubscribeToken it offers no undo button.
  -->

### Patch Changes

- Updated dependencies [57c0cff]
- Updated dependencies [57c0cff]
- Updated dependencies [57c0cff]
- Updated dependencies [57c0cff]
- Updated dependencies [57c0cff]
- Updated dependencies [a4cab24]
  - @cosmicdrift/kumiko-bundled-features@0.369.0
  - @cosmicdrift/kumiko-types@0.369.0
  - @cosmicdrift/kumiko-framework@0.369.0
  - @cosmicdrift/kumiko-server-runtime@0.369.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.369.0
  - @cosmicdrift/kumiko-testing@0.369.0
  - @cosmicdrift/kumiko-headless@0.369.0
  - @cosmicdrift/kumiko-renderer-web@0.369.0

## 0.368.0

### Minor Changes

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

### Patch Changes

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
- 541adc0: Scaffolded apps get their AGENTS.md from a template with placeholders
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: Scaffolded apps get AGENTS.md from a template with placeholders
  detail: The scaffold renders AGENTS.md from templates/AGENTS.app.md instead of a fixed string. It fills in the app name, the mounted features and the commands that exist in the generated package.json. Purpose, production URL and app-specific rules stay as visible TODO(app owner) placeholders. CLAUDE.md is unchanged: it imports the framework guide and AGENTS.md.
  -->
- 478ee1f: createTenantDb takes one options object, and HandlerContext/AppContext drop the internal _userId and _handlerType fields
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: createTenantDb({ db, tenantId, ... }) takes one options object
  detail: |
    createTenantDb takes one CreateTenantDbOptions object ({ db, tenantId, mode?, tracer?, meter?, signal?, grants? }); mode still defaults to "tenant". The positional form createTenantDb(db, tenantId, mode, tracer, meter, signal, grants) keeps working as a deprecated overload and is removed in the first release after 2026-10-29.
  
    old -> new:
      createTenantDb(db, tenantId) -> createTenantDb({ db, tenantId })
      createTenantDb(db, tenantId, "system", tracer, meter, signal, grants) -> createTenantDb({ db, tenantId, mode: "system", tracer, meter, signal, grants })
  migration: Run `bun kumiko-upgrade --apply`. It rewrites positional calls (literal undefined arguments are dropped) and reports spread arguments, calls with more than seven arguments and uses of createTenantDb as a value (callback, .bind/.call/.apply) with file and line.
  codemod: scripts/codemod/tenant-db-options.ts
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: HandlerContext and AppContext no longer expose _userId and _handlerType
  detail: |
    The dispatcher no longer sets _userId and _handlerType on the context of write handlers, query handlers and hooks. The caller identity is ctx.user.id. requireSecretsContext reads ctx._userId first and falls back to ctx.user.id, so passing a handler context to it keeps the same audit identity. Provider contexts (FileProviderContext, MailTransportContext, InboundMailContext) keep their own _userId. JobContext._userId is unchanged.
  migration: Replace ctx._userId with ctx.user.id in write/query handlers and hooks. Known sites: one file each in money-horse, offlot-app, phronexsis and kumiko-enterprise. _handlerType had no readers.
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
- Updated dependencies [133ef08]
- Updated dependencies [39b5de4]
- Updated dependencies [1a1b772]
- Updated dependencies [fbc0759]
- Updated dependencies [7949df2]
- Updated dependencies [39b5de4]
- Updated dependencies [39b5de4]
- Updated dependencies [be3c6eb]
- Updated dependencies [be3c6eb]
- Updated dependencies [39b5de4]
- Updated dependencies [39b5de4]
- Updated dependencies [478ee1f]
- Updated dependencies [1404b33]
  - @cosmicdrift/kumiko-framework@0.368.0
  - @cosmicdrift/kumiko-bundled-features@0.368.0
  - @cosmicdrift/kumiko-testing@0.368.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.368.0
  - @cosmicdrift/kumiko-server-runtime@0.368.0
  - @cosmicdrift/kumiko-types@0.368.0
  - @cosmicdrift/kumiko-renderer-web@0.368.0
  - @cosmicdrift/kumiko-headless@0.368.0

## 0.367.0

### Patch Changes

- Updated dependencies [f6b1803]
- Updated dependencies [10de2c0]
- Updated dependencies [a0db2ac]
- Updated dependencies [f6b1803]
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
  - @cosmicdrift/kumiko-renderer-web@0.367.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.367.0
  - @cosmicdrift/kumiko-types@0.367.0
  - @cosmicdrift/kumiko-framework@0.367.0
  - @cosmicdrift/kumiko-server-runtime@0.367.0
  - @cosmicdrift/kumiko-headless@0.367.0

## 0.366.0

### Minor Changes

- 22b7f6e: InboundMailContext exposes metricsFor to provider plugins
  
  <!-- kumiko-changes
  feature: inbound-mail-foundation
  type: breaking
  title: InboundMailContext exposes metricsFor to provider plugins
  detail: InboundMailContext gains an optional metricsFor(featureName) returning a MetricsHandle. runProdApp, the worker app and the dev server wire it from the observability meter, so provider plugins can emit their own metrics through the same pipeline.
  migration: Code that builds SystemWireDeps itself adds metricsFor (createMetricsForFactory(meter)).
  -->

### Patch Changes

- 7053800: The registrar takes one object per call: r.writeHandler, r.queryHandler, r.entity, r.requires and r.hook lose their positional forms
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Registrar methods take a single object, positional calls throw at registration
  detail: |
    r.writeHandler, r.queryHandler, r.entity, r.requires and r.hook now take one object. The positional overloads are gone from the types and throw when the feature is defined, with a message that points at the codemod. The throw is removed in the first release after 2026-10-29.
  
    writeHandler (queryHandler is the same shape):
      before: r.writeHandler("order:archive", schema, handler, { access });
      after:  r.writeHandler({ name: "order:archive", schema, handler, access });
  
    hook (type picks the handler shape, target is a name, a list or { allOf }):
      before: r.hook("postSave", "order", handler, { escapeHatch });
      after:  r.hook({ type: "postSave", target: "order", handler, escapeHatch });
  
    entity and requires:
      before: r.entity("order", definition, { table: ordersTable });  r.requires("auth", "tenant");
      after:  r.entity({ name: "order", ...definition, backingTable: ordersTable });  r.requires({ features: ["auth", "tenant"] });
  
    registerEntityCrud is no longer exported from @cosmicdrift/kumiko-framework/engine; call r.crud(name, entity, options) instead. The entity option { table } is now backingTable on the r.entity object and lands in the feature's entityTables, not in its entities. HookDefinition and EntityObjectDefinition are exported from @cosmicdrift/kumiko-types. Hook definitions are checked per type: validation takes no escapeHatch, phase only exists on postSave and postDelete, and { allOf } is not accepted on preSave.
  migration: Run `bun kumiko-upgrade --apply`. It rewrites every positional r.writeHandler, r.queryHandler, r.entity, r.requires, r.hook and registerEntityCrud call to the object form. Calls it cannot resolve statically (a spread argument, a registrar that is not typed as FeatureRegistrar) are listed as manual work with file and line; rewrite those by hand.
  codemod: scripts/codemod/object-form.ts
  manualAfterCodemod: true
  -->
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
- Updated dependencies [49b3f10]
- Updated dependencies [5df8e3a]
- Updated dependencies [22b7f6e]
- Updated dependencies [7053800]
  - @cosmicdrift/kumiko-bundled-features@0.366.0
  - @cosmicdrift/kumiko-framework@0.366.0
  - @cosmicdrift/kumiko-types@0.366.0
  - @cosmicdrift/kumiko-server-runtime@0.366.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.366.0
  - @cosmicdrift/kumiko-renderer-web@0.366.0
  - @cosmicdrift/kumiko-headless@0.366.0

## 0.365.1

### Patch Changes

- Updated dependencies [93e1a7d]
- Updated dependencies [9a8abc9]
- Updated dependencies [34530bf]
- Updated dependencies [8633239]
- Updated dependencies [34530bf]
- Updated dependencies [34530bf]
  - @cosmicdrift/kumiko-framework@0.365.1
  - @cosmicdrift/kumiko-server-runtime@0.365.1
  - @cosmicdrift/kumiko-bundled-features@0.365.1
  - @cosmicdrift/kumiko-types@0.365.1
  - @cosmicdrift/kumiko-headless@0.365.1
  - @cosmicdrift/kumiko-renderer-mail-html@0.365.1
  - @cosmicdrift/kumiko-renderer-web@0.365.1

## 0.365.0

### Patch Changes

- 8a59aa4: New projects read the prod admin password from DEMO_ADMIN_PASSWORD
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: New projects read the prod admin password from DEMO_ADMIN_PASSWORD
  detail: The scaffolded bin/main.ts no longer seeds the prod admin with a fixed password. It reads DEMO_ADMIN_PASSWORD (declared in the env schema, min 12 chars), and boot fails without it. Existing apps are untouched; apps from an older scaffold should change bin/main.ts the same way.
  -->
- 9424924: A freshly scaffolded app passes `bun run lint` without rework
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: A freshly scaffolded app passes bun run lint without rework
  detail: New projects now get a .gitignore, an exactly pinned @biomejs/biome and lint-clean generated files (import order, formatting). Existing apps are untouched.
  -->
- 82dc9a4: createAuthRoutes requires the switch-tenant MFA gate when MFA verify is wired
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: MFA verify without a switch-tenant gate fails at boot, and the gate result carries the session roles
  detail: createAuthRoutes throws when mfaVerifyHandler is set without switchTenantMfaGateHandler, and runDevApp and runProdApp check that the gate handler is registered before wiring, so a missing gate can no longer let switch-tenant skip MFA. The gate handler returns the roles with its clear result and the route mints the target session from them. assertRetiredCookieDomains is no longer exported, and the auth-session signup variant is composed from SignupOutcome. Setups that set mfaVerifyHandler must also register the switch-tenant gate handler.
  -->
- 45abe9d: Structured mails render as a card with a brand row, a toned chip and top line, a steps block and a footer band
  
  <!-- kumiko-changes
  feature: renderer-mail-html
  type: improvement
  title: Structured mail layouts render as a card with a footer band
  detail: The structured frame now draws a rounded white card with a border on the outer background. The top line sits inside the card, the footer region goes into a grey band at the bottom of the card, and the platform line from the footer resolver sits below the card. The in-code layout uses 640 px width and #ecedea as outer background and shows the tenant logo at 28 px height beside the tenant name, or an initial tile in the accent colour when no logo is set. Mail headings carry inline sizes (h1 30 px bold) and small text renders at 13 px. Existing structured layouts change their look accordingly; mjml layouts are unchanged.
  -->
  
  <!-- kumiko-changes
  feature: renderer-mail-html
  type: improvement
  title: Mail meta headerChip, tone and footerNote
  detail: A mail template can set meta.headerChip (a chip right of the brand row), meta.tone (accent, info, success, warning, danger or neutral; colours the chip, the top line of the card and the steps block) and meta.footerNote (a line above the site and unsubscribe links in the card band). All three accept placeholders and are rendered escaped; an unknown tone falls back to the accent colour. The band links the tenant site from the branding siteUrl next to the unsubscribe link. createRendererMailHtmlFeature({ brandSuffix }) adds a word after the tenant name in the brand row.
  -->
  
  <!-- kumiko-changes
  feature: template-resolver
  type: improvement
  title: Steps block in mail and PDF templates
  detail: The document editor offers a steps block in the toolbar block menu. It stores a fixed list of stages (value=label, at most 8) and the variable that names the current stage. Mail and PDF render it as a row of bars and labels; stages up to the current one are coloured, the current label is bold. Invalid blocks are dropped by the sanitizer and render nothing. Layout regions do not offer the block.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: composeRendererStack passes a mail brand suffix resolver
  detail: composeRendererStack({ mailBrandSuffix }) hands the resolver to createRendererMailHtmlFeature as brandSuffix.
  -->
  
  <!-- kumiko-changes
  feature: document-designer
  type: improvement
  title: Mail editor rail edits header chip, tone and footer note
  detail: The properties rail of the mail editor has a section "Kopf und Fuß" with the header chip and the footer note as placeholder lines and the tone as a select (accent, info, success, warning, danger, neutral). The values are saved in the mail meta and show in the preview right away. A tone stored as placeholder stays as its own option; the accent tone is stored as no tone. template-resolver/web exports MAIL_TONES and MailTone.
  -->
  
  <!-- kumiko-changes
  feature: renderer-puppeteer-client
  type: improvement
  title: PDF steps block uses the branding accent colour
  detail: The steps block in a PDF document is coloured with the accent colour from the tenant branding, like in mails, and falls back to #1f5468 when no branding colour is set.
  -->
- 45abe9d: Mails carry the tenant logo, the accent colour and a platform footer a tenant layout cannot remove
  
  <!-- kumiko-changes
  feature: renderer-mail-html
  type: improvement
  title: createRendererMailHtmlFeature takes a footer resolver for imprint, privacy and platform line
  detail: createRendererMailHtmlFeature({ footer }) resolves a footer per mail from locale and renderer context: an optional text line plus imprint and privacy links. The renderer appends it below every layout, the in-code one, mjml layouts and structured tenant layouts, so a tenant cannot edit or delete it. Values are escaped and only http(s) and mailto links are kept. The imprint URL also fills the {{imprint}} system placeholder, and a layout region that already links {{imprint}} or {{unsubscribeUrl}} is not doubled. The unsubscribe link is labelled in the mail language (de, en, es, English otherwise). Without a resolver only the unsubscribe link is added, as before.
  -->
  
  <!-- kumiko-changes
  feature: renderer-mail-html
  type: improvement
  title: Without a stored layout mails use the tenant branding logo and accent colour
  detail: When no tenant or system layout exists, the renderer no longer falls back to a bare MJML frame. It renders the structured frame with the branding logo in the header (or the tenant name when no logo is set), the accent line and buttons in the branding accent colour, and the platform footer. Layout HTML now carries lang from the mail locale instead of lang="und".
  -->
  
  <!-- kumiko-changes
  feature: template-resolver
  type: fix
  title: A paragraph or heading that only holds an empty placeholder is left out of the rendered document
  detail: compileDocumentBodyToHandlebars wraps a p or h1 to h4 whose only content is one placeholder in an if block, so an empty optional value no longer leaves a blank line in mails and PDFs. Zero numbers and money values still render. Blocks with static text, images or several placeholders are unchanged.
  -->
  
  <!-- kumiko-changes
  feature: template-resolver
  type: improvement
  title: Mail layout buttons follow the branding accent colour
  detail: mailLayoutAppearance takes the tenant branding accent colour. When the layout uses the branding accent line, buttons in the mail body use that colour instead of the fixed dark teal. Invalid colours fall back to the previous default.
  -->
  
  <!-- kumiko-changes
  feature: channel-email
  type: fix
  title: List-Unsubscribe accepts an app-owned unsubscribe URL
  detail: When unsubscribeUrl in the mail data points to an http(s) URL outside the framework unsubscribe route, the email channel sets List-Unsubscribe to that URL without the one-click List-Unsubscribe-Post header, because the framework cannot vouch for a foreign endpoint accepting POST. Other schemes set no header.
  -->
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: composeRendererStack passes a mail footer resolver to the mail renderer
  detail: composeRendererStack({ mailFooter }) hands the resolver to createRendererMailHtmlFeature, so apps on the composed stack set imprint, privacy and platform line in one place.
  -->
  
  <!-- kumiko-changes
  feature: template-resolver
  type: fix
  title: A placeholder inside a button label is kept
  detail: The document schema allows placeholder chips inside a button label. Before, saving or seeding a body such as a button reading "View {{pageName}}" split the button: the label stopped at the placeholder and the rest landed in a new paragraph outside the button.
  -->
  
  <!-- kumiko-changes
  feature: template-resolver
  type: improvement
  title: compileDocumentBodyToHandlebars takes a height cap for resource images
  detail: The new resourceImageMaxHeightPx option adds max-height and width:auto to resource images. The mail renderer caps images in a layout header at 64 px, so a square logo stays small while a wide wordmark keeps its 180 px width cap.
  -->
- 26854dd: Remove the kumiko-schema-check bin
  
  <!-- kumiko-changes
  feature: dev-server
  type: breaking
  title: The kumiko-schema-check bin and the resolveGeneratePath, usesDerivedSchemaLayout and implicitAuthModeFeatureNames exports are removed
  detail: kumiko-schema-check diffed APP_FEATURES against a hand-kept FEATURE_IMPORT_REGISTRY. Apps with kumiko/schema.ts derive their entities from the mounted features and have no registry that could drift, so the check was a no-op there. The helpers resolveGeneratePath, usesDerivedSchemaLayout and implicitAuthModeFeatureNames are no longer exported from @cosmicdrift/kumiko-dev-server/cli.
  migration: Apps with kumiko/schema.ts need nothing. Run kumiko-schema validate to check migrations against the mounted features, and remove kumiko-schema-check from package scripts and CI. Apps that keep a FEATURE_IMPORT_REGISTRY diff it against APP_FEATURES in their own coverage script.
  -->
- b6b75fa: Server bundle finds worker.js and bootstrap.js next to a bin/main.js, and the dev PII restore keeps an app-supplied blind-index key
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: buildServerBundle resolves worker and bootstrap entries as .ts or .js; runDevApp stop keeps an explicit blindIndexKey
  detail: An app with bin/main.js and bin/worker.js used to get no dist-server/worker.js without any warning, because only worker.ts and bootstrap.ts were looked up. Siblings now resolve like the server entry, .ts first and then .js. In the ephemeral PII default, stopping runDevApp unset a blindIndexKey that the app passed itself; it now unsets only the key the default generated.
  -->
- 0f8bff5: kumiko-schema status reports connection errors; kumiko-schema-check knows the scaffold layout
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: kumiko-schema status reports connection errors; kumiko-schema-check knows the scaffold layout
  detail: schema status now prints a one-line error with a hint and exits 1 when the database is unreachable or missing, instead of an uncaught stacktrace (the URL is never printed). kumiko-schema-check exits 0 with a pointer to kumiko-schema validate for apps whose kumiko/schema.ts derives ENTITY_METAS from APP_FEATURES. New scaffolds create the app database in docker-compose.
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
- Updated dependencies [72a5c9c]
- Updated dependencies [a546703]
- Updated dependencies [84d7f1a]
- Updated dependencies [72a5c9c]
- Updated dependencies [efa6253]
- Updated dependencies [5c276e6]
- Updated dependencies [21c5cbc]
- Updated dependencies [82dc9a4]
- Updated dependencies [fbc6938]
- Updated dependencies [efa6253]
- Updated dependencies [72a5c9c]
- Updated dependencies [efa6253]
- Updated dependencies [b6b75fa]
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
  - @cosmicdrift/kumiko-server-runtime@0.365.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.365.0
  - @cosmicdrift/kumiko-renderer-web@0.365.0
  - @cosmicdrift/kumiko-headless@0.365.0

## 0.364.0

### Minor Changes

- dfb2523: Agent guide and generated indexes ship in the framework package
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Agent guide and generated indexes ship in the framework package
  detail: The framework package now contains AGENTS.md plus an agents/ directory with generated feature, widget and example indexes, built from feature-manifest.json, the renderer-web exports and samples/recipes. The new agent-docs-drift guard in kumiko check fails when the committed files differ from the generator output. New apps get an AGENTS.md and a CLAUDE.md that point at the packaged guide.
  -->

### Patch Changes

- 15039ce: runDevApp resolves the masterKey provider before boot validation
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: runDevApp resolves the masterKey provider before boot validation
  detail: runDevApp validated encrypted fields before building the boot cipher, so an app that supplies masterKey and has no KUMIKO_SECRETS_MASTER_KEY_V1 in the environment booted in production but failed locally with no usable master key. The provider now reaches validateBoot like in runProdApp and runWorkerApp.
  -->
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
- Updated dependencies [c181b3f]
- Updated dependencies [15039ce]
- Updated dependencies [8be3807]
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
- Updated dependencies [7482ee2]
- Updated dependencies [8e81d73]
- Updated dependencies [baf641a]
- Updated dependencies [8e81d73]
- Updated dependencies [92a9c52]
- Updated dependencies [15039ce]
- Updated dependencies [fd5009a]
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
  - @cosmicdrift/kumiko-server-runtime@0.364.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.364.0
  - @cosmicdrift/kumiko-renderer-web@0.364.0
  - @cosmicdrift/kumiko-headless@0.364.0

## 0.363.0

### Minor Changes

- ef689d8: composeRendererStack mounts renderer-mail-html

  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: composeRendererStack includes renderer-mail-html
  detail: The renderer stack now also mounts createRendererMailHtmlFeature, which the auth mails need. Apps that already list renderer-mail-html next to composeRendererStack() drop their own copy, createRegistry rejects duplicate features.
  -->

- 9120f65: composeRendererStack drops renderer-simple

  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: composeRendererStack no longer mounts renderer-simple
  detail: renderer-simple is removed, so the renderer stack is template-resolver, renderer-foundation and renderer-mail-html.
  -->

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
- Updated dependencies [a12e094]
- Updated dependencies [3c6b3da]
- Updated dependencies [09a4aa2]
- Updated dependencies [0a79504]
- Updated dependencies [b022cca]
- Updated dependencies [fcd6eb4]
- Updated dependencies [2972bc2]
- Updated dependencies [2972bc2]
- Updated dependencies [2972bc2]
- Updated dependencies [ef689d8]
- Updated dependencies [4a748c3]
- Updated dependencies [0a79504]
- Updated dependencies [0a79504]
- Updated dependencies [2972bc2]
- Updated dependencies [2972bc2]
- Updated dependencies [f7da271]
- Updated dependencies [6b8d89b]
- Updated dependencies [9120f65]
- Updated dependencies [ef689d8]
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
  - @cosmicdrift/kumiko-server-runtime@0.363.0
  - @cosmicdrift/kumiko-types@0.363.0
  - @cosmicdrift/kumiko-renderer-web@0.363.0
  - @cosmicdrift/kumiko-renderer-mail-html@0.363.0
  - @cosmicdrift/kumiko-headless@0.363.0

## 0.362.0

### Patch Changes

- Updated dependencies [e5c2657]
- Updated dependencies [c455a6c]
- Updated dependencies [61f7dd2]
- Updated dependencies [b6870d9]
- Updated dependencies [e5c2657]
- Updated dependencies [e5c2657]
- Updated dependencies [e5c2657]
- Updated dependencies [e5c2657]
- Updated dependencies [75d3e38]
- Updated dependencies [0a70684]
- Updated dependencies [e5c2657]
- Updated dependencies [e5c2657]
- Updated dependencies [ef14b5a]
  - @cosmicdrift/kumiko-bundled-features@0.362.0
  - @cosmicdrift/kumiko-framework@0.362.0
  - @cosmicdrift/kumiko-renderer-web@0.362.0
  - @cosmicdrift/kumiko-server-runtime@0.362.0
  - @cosmicdrift/kumiko-headless@0.362.0

## 0.361.0

### Patch Changes

- 4bf01ba: runDevApp encrypts PII by default on an ephemeral dev DB, with an in-memory KMS and a throwaway blind-index key. A persistent dev DB (KUMIKO_DEV_DB_NAME) stays plaintext with the boot warning, and `kms: false` opts out.

  <!-- kumiko-changes
  feature: dev-server
  type: breaking
  title: runDevApp encrypts PII on ephemeral dev DBs by default
  detail: Without a kms option, runDevApp now configures an InMemoryKmsAdapter and a random blind-index key when KUMIKO_DEV_DB_NAME is unset. With a persistent dev DB nothing changes (plaintext plus warning, pass createPgKmsAdapter to encrypt). RunDevAppOptions.kms also accepts false for explicit plaintext. An app-provided kms keeps its previous behavior, including the boot abort for lookupable fields without a blindIndexKey.
  migration: e2e or dev scripts that read PII columns raw must decrypt them or pass kms false to runDevApp. Apps that pass their own kms are unaffected.
  -->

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
  - @cosmicdrift/kumiko-server-runtime@0.361.0
  - @cosmicdrift/kumiko-framework@0.361.0
  - @cosmicdrift/kumiko-headless@0.361.0
  - @cosmicdrift/kumiko-renderer-web@0.361.0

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
  - @cosmicdrift/kumiko-bundled-features@0.360.0
  - @cosmicdrift/kumiko-server-runtime@0.360.0
  - @cosmicdrift/kumiko-headless@0.360.0
  - @cosmicdrift/kumiko-renderer-web@0.360.0

## 0.359.0

### Patch Changes

- Updated dependencies [dacda2f]
  - @cosmicdrift/kumiko-framework@0.359.0
  - @cosmicdrift/kumiko-bundled-features@0.359.0
  - @cosmicdrift/kumiko-headless@0.359.0
  - @cosmicdrift/kumiko-renderer-web@0.359.0
  - @cosmicdrift/kumiko-server-runtime@0.359.0

## 0.358.0

### Patch Changes

- Updated dependencies [bea04fb]
- Updated dependencies [5037fe8]
- Updated dependencies [b182c6c]
- Updated dependencies [0f10302]
- Updated dependencies [067bc4c]
- Updated dependencies [eec3b6b]
- Updated dependencies [e028f23]
- Updated dependencies [716b837]
  - @cosmicdrift/kumiko-bundled-features@0.358.0
  - @cosmicdrift/kumiko-renderer-web@0.358.0
  - @cosmicdrift/kumiko-framework@0.358.0
  - @cosmicdrift/kumiko-server-runtime@0.358.0
  - @cosmicdrift/kumiko-headless@0.358.0

## 0.357.0

### Patch Changes

- Updated dependencies [03b6438]
- Updated dependencies [774c60c]
- Updated dependencies [1ed997b]
- Updated dependencies [06e8ad8]
- Updated dependencies [d7872bd]
- Updated dependencies [b1a40a1]
- Updated dependencies [eb71a72]
- Updated dependencies [f49e849]
- Updated dependencies [7d830ab]
- Updated dependencies [91501d3]
- Updated dependencies [da74267]
  - @cosmicdrift/kumiko-bundled-features@0.357.0
  - @cosmicdrift/kumiko-framework@0.357.0
  - @cosmicdrift/kumiko-headless@0.357.0
  - @cosmicdrift/kumiko-renderer-web@0.357.0
  - @cosmicdrift/kumiko-server-runtime@0.357.0

## 0.356.0

### Patch Changes

- Updated dependencies [4e110c4]
- Updated dependencies [4c06248]
- Updated dependencies [77c6851]
- Updated dependencies [93aca05]
  - @cosmicdrift/kumiko-framework@0.356.0
  - @cosmicdrift/kumiko-server-runtime@0.356.0
  - @cosmicdrift/kumiko-bundled-features@0.356.0
  - @cosmicdrift/kumiko-headless@0.356.0
  - @cosmicdrift/kumiko-renderer-web@0.356.0

## 0.355.0

### Patch Changes

- Updated dependencies [17496fd]
- Updated dependencies [326bfb5]
- Updated dependencies [c40ac62]
- Updated dependencies [32d725c]
- Updated dependencies [44650be]
  - @cosmicdrift/kumiko-framework@0.355.0
  - @cosmicdrift/kumiko-bundled-features@0.355.0
  - @cosmicdrift/kumiko-headless@0.355.0
  - @cosmicdrift/kumiko-renderer-web@0.355.0
  - @cosmicdrift/kumiko-server-runtime@0.355.0

## 0.354.1

### Patch Changes

- Updated dependencies [a5f13a7]
- Updated dependencies [a7b381b]
  - @cosmicdrift/kumiko-framework@0.354.1
  - @cosmicdrift/kumiko-bundled-features@0.354.1
  - @cosmicdrift/kumiko-headless@0.354.1
  - @cosmicdrift/kumiko-renderer-web@0.354.1
  - @cosmicdrift/kumiko-server-runtime@0.354.1

## 0.354.0

### Minor Changes

- beab610: Review batch H2: framework parts of consumer-app findings.

  - `file-derivatives`: the `isPublic` predicate args carry `fileRefId`, so a predicate can reject a client-spoofed FileRef that claims another entity's `entityId`/`fieldName`.
  - `sessions`: `createSessionsFeature({ adminAccess: "systemAdmin" })` narrows the admin list/detail queries and both admin screens together (default `"admin"`, unchanged).
  - `user-profile`: `change-email` is open to every signed-in user (`openToAll`), so a tenant member whose only role is `TenantAdmin` can change their own email; the handler still re-checks the password.
  - `notes-history`: composite index on `(tenantId, entityType, entityId)` for note entries. Apps run `kumiko-schema generate` after the bump.
  - guards: `// kumiko-lint-ignore a,b reason` suppresses several guards on one line (`lineHasIgnoreTag`); `primitives-discipline` and `no-custom-primitives` honour it.
  - dev-server: `kumiko-build --check` verifies `.kumiko/` is current without writing (exit 1 on drift); `runCodegen` takes `checkOnly`.

  <!-- kumiko-changes
  feature: notes-history
  type: breaking
  title: notes-history adds a composite index on (tenantId, entityType, entityId) for note entries, so the schema-drift check fails until the app regenerates
  migration: Run `kumiko-schema generate` in apps that mount notes-history and commit the generated migration.
  -->

### Patch Changes

- f060e44: Review hardening: confirmed SSE publish awaited by consumers, feature-toggle cache invalidation over the cache-sync bus, stream expiry timer, page-head resolver abort signal, PII backfill `failed_event_ids`, preSave output validation, read-only proxy `then`/symbol guard, no orphan-row delete in event-consumer state, exported `DEFAULT_HTML` of dev-server and server-runtime

  <!-- kumiko-changes
  feature: framework
  type: fix
  title: SSE broadcasts, toggle sync, stream expiry, page-head abort, PII backfill failures and preSave output are now handled strictly instead of failing silently
  -->

- 67d8d41: Final review batch F: renderer, renderer-web, types

  The boot validator rejects a `listScreenId` that matches no mounted screen, a `sortable` column that the list cannot sort (entityList: any value; projectionList: `true`) and an authored `urlPrefillFields`. `TreeAction` is a union: exactly one of `screen` or `target`. `Button` without children needs `icon` and `ariaLabel`. `RenderEditControls` gains `next` and `back`, and `controls.submit()` saves on an intermediate wizard step. An actionForm money field with a tenant currency that cannot be loaded shows an error instead of submitting with a guessed EUR. The MFA setup and recovery-code buttons sit below the content. The boot context passes Redis to the delivery service, so `notify` with an `idempotencyKey` dedupes. `user:query:user:detail` skips the tenants label when the tenant feature is not mounted.

  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: Grid columns is number | "auto"
  migration: Pass a number or "auto" to Grid columns; other values no longer type-check.
  -->

  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: Button without children requires icon and ariaLabel
  migration: A custom wrapper that forwards ButtonProps must pass either children or both icon and ariaLabel.
  -->

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: RenderEditControls has next and back; submit saves on an intermediate wizard step
  migration: No action needed. A host that renders its own wizard buttons with hideActions can call controls.next(), controls.back() and controls.submit().
  -->

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: actionForm money fields with a tenant currency block the form when the currency cannot be loaded
  migration: No action needed. secretMint and the reference create dialog keep their fallback currency.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: breaking
  title: MFA setup and recovery-code buttons moved from Section actions to the section body
  migration: Section actions always render in the title row. Put a footer button into the section children instead of Section actions.
  -->

  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Boot validator rejects inert sortable, authored urlPrefillFields and an unknown listScreenId
  migration: Remove sortable from entityList columns and sortable true from projectionList columns (declare sorting on the entity field), remove urlPrefillFields from form screens (buildAppSchema derives it from navigate params), and point listScreenId at a mounted screen short id.
  -->

  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: TreeAction is screen XOR target at the type level
  migration: Give every createAction and actions[] entry either screen or target, not both and not neither; the boot validator already rejected the other forms.
  -->

  <!-- kumiko-changes
  feature: user
  type: fix
  title: user:query:user:detail skips the tenants label when the tenant feature is not mounted
  -->

  <!-- kumiko-changes
  feature: server-runtime
  type: fix
  title: Boot context passes Redis to the delivery service
  detail: notify with an idempotencyKey used to throw because the delivery service had no idempotencyRedis. Production boot, dev boot and the worker boot now hand over the existing Redis.
  migration: No action needed.
  -->

  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: Dev boot passes Redis to the delivery service so notify idempotencyKey dedupes
  migration: No action needed.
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
- Updated dependencies [a7bbfc3]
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
  - @cosmicdrift/kumiko-headless@0.354.0
  - @cosmicdrift/kumiko-server-runtime@0.354.0
  - @cosmicdrift/kumiko-renderer-web@0.354.0

## 0.353.0

### Patch Changes

- 8310091: init-deploy rejects private GitHub packages without a registry config

  An app with `@cosmicdriftgamestudio/*` dependencies but no `bunfig.toml`/`.npmrc` used to get a Dockerfile whose `bun install` failed with a 404 only inside the image build. `scaffoldDeploy`, `renderDeployFiles` and `checkDeployDrift` now throw with a hint to add the scope entry.

  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: init-deploy fails early when private GitHub packages have no bunfig.toml or .npmrc
  -->

- 649b512: Shared request-bound systemQuery wiring and clearer deploy scaffold warnings

  `@cosmicdrift/kumiko-server-runtime/request-bound-system-query` exports the systemQuery wiring that the prod static-file path and the dev server previously each copied. `scaffoldDeploy` now tells a broken `package.json` (deploy settings fall back to defaults) apart from an unexpected `dependencies`/`workspaces` shape in its warning.

  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: Prod static files and the dev server share one request-bound systemQuery wiring
  -->

  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: Deploy scaffold warnings distinguish broken package.json from unexpected dependency shapes
  -->

- Updated dependencies [4d6ce00]
- Updated dependencies [8be6e6e]
- Updated dependencies [e1862ae]
- Updated dependencies [e1862ae]
- Updated dependencies [3932e47]
- Updated dependencies [8310091]
- Updated dependencies [f05c4e7]
- Updated dependencies [4ec1c59]
- Updated dependencies [4ec1c59]
- Updated dependencies [0609d09]
- Updated dependencies [4c9cf19]
- Updated dependencies [50f6ccb]
- Updated dependencies [649b512]
- Updated dependencies [d32c9b3]
- Updated dependencies [a9ab2be]
- Updated dependencies [b5466a7]
  - @cosmicdrift/kumiko-bundled-features@0.353.0
  - @cosmicdrift/kumiko-renderer-web@0.353.0
  - @cosmicdrift/kumiko-framework@0.353.0
  - @cosmicdrift/kumiko-server-runtime@0.353.0
  - @cosmicdrift/kumiko-headless@0.353.0

## 0.352.0

### Patch Changes

- Updated dependencies [9fb0657]
- Updated dependencies [c0be608]
- Updated dependencies [9fb0657]
- Updated dependencies [b905d4b]
- Updated dependencies [9fb0657]
- Updated dependencies [e05c143]
- Updated dependencies [fd0a878]
- Updated dependencies [9fb0657]
- Updated dependencies [9fb0657]
- Updated dependencies [9fb0657]
- Updated dependencies [9fb0657]
  - @cosmicdrift/kumiko-framework@0.352.0
  - @cosmicdrift/kumiko-bundled-features@0.352.0
  - @cosmicdrift/kumiko-renderer-web@0.352.0
  - @cosmicdrift/kumiko-headless@0.352.0
  - @cosmicdrift/kumiko-server-runtime@0.352.0

## 0.351.0

### Patch Changes

- 44be746: `--help` prints usage on every bin

  `kumiko-init-deploy --help` used to write the deploy files, and `kumiko-testing integration --help` crashed while parsing its arguments. Both now print their usage and exit 0, as do `kumiko-build`, `kumiko-dev`, `kumiko-schema-check` and `create-kumiko-app`.

  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: --help prints usage instead of running the command (init-deploy, build, dev, schema-check, kumiko-testing integration)
  -->

- Updated dependencies [44be746]
- Updated dependencies [b3ea111]
- Updated dependencies [44be746]
- Updated dependencies [44be746]
  - @cosmicdrift/kumiko-framework@0.351.0
  - @cosmicdrift/kumiko-renderer-web@0.351.0
  - @cosmicdrift/kumiko-bundled-features@0.351.0
  - @cosmicdrift/kumiko-headless@0.351.0
  - @cosmicdrift/kumiko-server-runtime@0.351.0

## 0.350.0

### Patch Changes

- Updated dependencies [80ca7d3]
- Updated dependencies [80ca7d3]
  - @cosmicdrift/kumiko-bundled-features@0.350.0
  - @cosmicdrift/kumiko-renderer-web@0.350.0
  - @cosmicdrift/kumiko-server-runtime@0.350.0
  - @cosmicdrift/kumiko-framework@0.350.0
  - @cosmicdrift/kumiko-headless@0.350.0

## 0.349.0

### Minor Changes

- 6e850b8: init-deploy: `package.json#kumiko.deploy.dbName`

  `migrate-step.sh` builds `DATABASE_URL` with `kumiko.deploy.dbName` as the database (default: appName), validated like `dbUser`. Apps without the key render byte-identical output.

  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: init-deploy reads kumiko.deploy.dbName for the migrate step's DATABASE_URL
  -->

### Patch Changes

- Updated dependencies [6e850b8]
- Updated dependencies [6e850b8]
- Updated dependencies [6e850b8]
  - @cosmicdrift/kumiko-framework@0.349.0
  - @cosmicdrift/kumiko-renderer-web@0.349.0
  - @cosmicdrift/kumiko-bundled-features@0.349.0
  - @cosmicdrift/kumiko-headless@0.349.0
  - @cosmicdrift/kumiko-server-runtime@0.349.0

## 0.348.1

### Patch Changes

- Updated dependencies [f047a97]
  - @cosmicdrift/kumiko-bundled-features@0.348.1
  - @cosmicdrift/kumiko-server-runtime@0.348.1
  - @cosmicdrift/kumiko-framework@0.348.1
  - @cosmicdrift/kumiko-headless@0.348.1
  - @cosmicdrift/kumiko-renderer-web@0.348.1

## 0.348.0

### Patch Changes

- Updated dependencies [400490e]
- Updated dependencies [400490e]
- Updated dependencies [d7fd7e0]
- Updated dependencies [0c0c4d2]
- Updated dependencies [0c0c4d2]
  - @cosmicdrift/kumiko-bundled-features@0.348.0
  - @cosmicdrift/kumiko-framework@0.348.0
  - @cosmicdrift/kumiko-renderer-web@0.348.0
  - @cosmicdrift/kumiko-server-runtime@0.348.0
  - @cosmicdrift/kumiko-headless@0.348.0

## 0.347.0

### Patch Changes

- 69c182c: Dev-server file watchers accept an injected event source

  `watchAndRegenerate` takes `watchDirectory` and `createKumikoServer` takes `_watchDirectory`. Production behavior is unchanged (native `fs.watch`); the hot-reload and codegen-watch tests drive changes through the seam instead of macOS FSEvents, which starts asynchronously and drops early writes.

  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: Dev-server file watchers take an injectable event source so watcher tests no longer depend on FSEvents timing
  -->

- a35ad24: runProdApp and runDevApp pass retiredCookieDomains through

  `auth.retiredCookieDomains` is now accepted by both runners and reaches the auth routes. Before, the option existed only on the lower-level route config, so apps starting through the runners could not clear a retired cookie domain.

  <!-- kumiko-changes
  feature: server-runtime
  type: fix
  title: runProdApp and runDevApp forward auth.retiredCookieDomains to the auth routes
  -->

- Updated dependencies [a35ad24]
- Updated dependencies [a35ad24]
- Updated dependencies [a35ad24]
- Updated dependencies [a35ad24]
- Updated dependencies [a35ad24]
- Updated dependencies [a35ad24]
- Updated dependencies [a35ad24]
- Updated dependencies [69c182c]
- Updated dependencies [69c182c]
  - @cosmicdrift/kumiko-bundled-features@0.347.0
  - @cosmicdrift/kumiko-framework@0.347.0
  - @cosmicdrift/kumiko-renderer-web@0.347.0
  - @cosmicdrift/kumiko-server-runtime@0.347.0
  - @cosmicdrift/kumiko-headless@0.347.0

## 0.346.0

### Patch Changes

- Updated dependencies [eb9dfef]
- Updated dependencies [7bade44]
- Updated dependencies [c4a4bba]
- Updated dependencies [d83aa55]
- Updated dependencies [695d47c]
- Updated dependencies [0207a6e]
- Updated dependencies [6b8dde4]
  - @cosmicdrift/kumiko-server-runtime@0.346.0
  - @cosmicdrift/kumiko-bundled-features@0.346.0
  - @cosmicdrift/kumiko-framework@0.346.0
  - @cosmicdrift/kumiko-headless@0.346.0
  - @cosmicdrift/kumiko-renderer-web@0.346.0

## 0.345.0

### Patch Changes

- 07495cf: The `migrate-step.sh` that `kumiko-init-deploy` generates now reads `.env` before it picks the stack network. Before, a `COMPOSE_PROJECT_NAME` set only in `.env` was ignored and the script fell back to the directory name, so on a shared host it could run the migration against another app's network and Postgres. The project name, from `.env` or the directory, is lowercased and stripped to `[a-z0-9_-]` as Compose does, and the script still stops when the network does not exist. Regenerate the script in existing apps to pick this up.

  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: generated migrate-step.sh honours COMPOSE_PROJECT_NAME from .env
  -->

- c325eb2: Editing a client entry file hot-reloads instead of restarting the dev server

  On macOS the recursive file watcher reports paths relative to the watched directory. A change to a client entry such as `client.tsx` or a custom-named entry was therefore classified as a server change and restarted the process. The watcher now resolves the path and treats every configured entry source file as hot-reload.

  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: Client entry edits hot-reload instead of restarting
  -->

- 07495cf: `POST /auth/switch-tenant` now runs the same MFA gate as login before it issues the new session. A user who is a plain member in one tenant and an admin in another can no longer reach an admin session without a second factor by switching. When the target tenant requires MFA the route answers with the login contract (`mfaRequired` plus `challengeToken`, or `mfaSetupRequired` plus `preauthSetupToken`) and sets no cookies. The gate runs in a new system-only handler, `auth-email-password:write:switch-tenant-mfa-gate`, which resolves the membership and roles itself; `runDevApp` and `runProdApp` wire it as `switchTenantMfaGateHandler` whenever auth-mfa is mounted.

  <!-- kumiko-changes
  feature: auth-email-password
  type: fix
  title: switch-tenant enforces the MFA gate before issuing a session
  -->

- Updated dependencies [cef5fa0]
- Updated dependencies [c325eb2]
- Updated dependencies [07495cf]
- Updated dependencies [07495cf]
- Updated dependencies [07495cf]
- Updated dependencies [c325eb2]
- Updated dependencies [c325eb2]
- Updated dependencies [db68d67]
  - @cosmicdrift/kumiko-server-runtime@0.345.0
  - @cosmicdrift/kumiko-framework@0.345.0
  - @cosmicdrift/kumiko-bundled-features@0.345.0
  - @cosmicdrift/kumiko-headless@0.345.0
  - @cosmicdrift/kumiko-renderer-web@0.345.0

## 0.344.0

### Patch Changes

- Updated dependencies [2a07102]
- Updated dependencies [2a07102]
- Updated dependencies [2a07102]
  - @cosmicdrift/kumiko-bundled-features@0.344.0
  - @cosmicdrift/kumiko-server-runtime@0.344.0
  - @cosmicdrift/kumiko-framework@0.344.0
  - @cosmicdrift/kumiko-headless@0.344.0
  - @cosmicdrift/kumiko-renderer-web@0.344.0

## 0.343.0

### Patch Changes

- Updated dependencies [23b0bec]
- Updated dependencies [446b714]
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
- Updated dependencies [446b714]
- Updated dependencies [d32e123]
- Updated dependencies [6adca33]
- Updated dependencies [cf6d31b]
- Updated dependencies [446b714]
- Updated dependencies [cf6d31b]
- Updated dependencies [446b714]
  - @cosmicdrift/kumiko-framework@0.343.0
  - @cosmicdrift/kumiko-bundled-features@0.343.0
  - @cosmicdrift/kumiko-server-runtime@0.343.0
  - @cosmicdrift/kumiko-renderer-web@0.343.0
  - @cosmicdrift/kumiko-headless@0.343.0

## 0.342.0

### Minor Changes

- e7f2d36: `kumiko check` fails a kind "app" without uiRoots

  A repo with `kind: "app"` and no `uiRoots` used to skip the UI guards silently. `kumiko check` (also with `--explain`) now prints an error and exits 1 before any step runs. Declare `uiRoots`, or set `uiRoots: []` for an app without UI; the step list then shows that the UI guards are skipped on purpose. A repo that relies on the derived manifest also gets the hint to add a `kumiko.json`. Other kinds are unchanged. `kumiko new app` now writes a `kumiko.json` with `uiRoots: ["src/features/*/web"]`.

  <!-- kumiko-changes
  feature: cli
  type: breaking
  title: kumiko check requires uiRoots for kind "app"
  migration: |
    Add `uiRoots` to the `kumiko.json` of every `kind: "app"` repo, for example `["src/app", "src/features/*/web"]`, or `[]` for an app without UI. A repo without a `kumiko.json` needs one first, since the derived manifest cannot declare uiRoots.
    Workspace state at release: kumiko-platform, offlot-app, phronexsis and show-pony declare `kind: "app"` without `uiRoots`.
  -->

- e7f2d36: Key Manager slots are required: no more LEGACY_SLOTS default

  `resolvePlatformKeks`, `resolveKmsWiringAsync` and `requireKmsWiringAsync` no longer fall back to the three platform slots; `slots` is a required option. `runSchemaCli` called with `features` now requires `kmsSlots` and exits 1 with a hint before any DB connect or migration apply when it is missing. `kmsSlots: []` stays valid for apps that wire no Key Manager slots. The scaffolded `bin/kumiko.ts` passes `kmsSlots` derived from the composed env schema.

  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Key Manager slots are required, LEGACY_SLOTS default removed
  migration: |
    Pass `slots` (for example `kmsSlotsOf(<app>ComposedEnv.schema)`) to `resolvePlatformKeks`, `resolveKmsWiringAsync` and `requireKmsWiringAsync`. In `bin/kumiko.ts`, `runSchemaCli(..., { features })` needs `kmsSlots: kmsSlotsOf(<app>ComposedEnv.schema)` (or `[]` when the app wires no Key Manager slots. With `[]` every `*_CIPHERTEXT` env var is ignored, so an app that ships a ciphertext must pass its slots); without it the CLI exits 1 before applying migrations.
    Workspace state at release: show-pony `bin/kumiko.ts` and its docs copy `kumiko-platform/apps/docs/_samples/show-pony/bin/kumiko.ts` still call `runSchemaCli` with `features` only. publicstatus, solon, offlot-app, money-horse, phronexsis and kumiko-studio already pass `kmsSlots` / `slots`.
  -->

### Patch Changes

- Updated dependencies [e7f2d36]
- Updated dependencies [e7f2d36]
- Updated dependencies [5733150]
- Updated dependencies [e7f2d36]
- Updated dependencies [0978e85]
- Updated dependencies [e7f2d36]
- Updated dependencies [e7f2d36]
- Updated dependencies [0978e85]
- Updated dependencies [0978e85]
- Updated dependencies [bb89ab6]
  - @cosmicdrift/kumiko-bundled-features@0.342.0
  - @cosmicdrift/kumiko-renderer-web@0.342.0
  - @cosmicdrift/kumiko-framework@0.342.0
  - @cosmicdrift/kumiko-server-runtime@0.342.0
  - @cosmicdrift/kumiko-headless@0.342.0

## 0.341.0

### Minor Changes

- 9bc1069: buildServerBundle bundles bin/bootstrap.ts to dist-server/bootstrap.js when present

  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: buildServerBundle bundles bin/bootstrap.ts to dist-server/bootstrap.js when present
  -->

- 1feae69: Deploy migrate-step.sh always uses the exact stack network

  The discover variant (docker network ls | head -1) could pick another compose project's network on a shared host. The script now uses COMPOSE_PROJECT_NAME or the directory name plus \_stack.

  <!-- kumiko-changes
  feature: dev-server
  type: breaking
  title: Deploy migrate-step.sh always uses the exact stack network
  migration: |
    Remove package.json kumiko.deploy.stackNetwork (or set it to "directory"), then re-run scaffoldDeploy. If the deploy directory name differs from the compose project, set COMPOSE_PROJECT_NAME for migrate-step.sh.
  -->

- 610201f: CacheSyncBus keeps tier assignments and file providers in sync across pods

  A Redis-backed CacheSyncBus (one channel, envelope with origin id, echo dropped, malformed messages ignored) now carries typed invalidation topics between pods and fires a debounced resync after a Redis reconnect. Tier assignments are published after commit and reloaded on the other pods with a per-tenant out-of-order guard; the tier cache is swapped atomically on resync. The file provider resolver drops cached providers when tenant config or secrets change on any pod. Prod, worker and dev entrypoints wire one bus per process, and TierResolverPlugin.build accepts an optional cacheSync.

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: CacheSyncBus keeps tier assignments and file providers in sync across pods
  -->

### Patch Changes

- 465e14c: Codegen watcher change filter is a tested pure predicate

  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: Codegen watcher change filter is a tested pure predicate
  -->

- Updated dependencies [9bc1069]
- Updated dependencies [e7dbdb6]
- Updated dependencies [37c0974]
- Updated dependencies [e7dbdb6]
- Updated dependencies [610201f]
- Updated dependencies [c5a7dc2]
- Updated dependencies [82309a5]
- Updated dependencies [fcd9081]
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
- Updated dependencies [995c089]
- Updated dependencies [0600763]
- Updated dependencies [9bc1069]
- Updated dependencies [e7dbdb6]
- Updated dependencies [37c0974]
- Updated dependencies [610201f]
- Updated dependencies [e0c2320]
- Updated dependencies [4b01c83]
- Updated dependencies [37c0974]
  - @cosmicdrift/kumiko-bundled-features@0.341.0
  - @cosmicdrift/kumiko-framework@0.341.0
  - @cosmicdrift/kumiko-server-runtime@0.341.0
  - @cosmicdrift/kumiko-renderer-web@0.341.0
  - @cosmicdrift/kumiko-headless@0.341.0

## 0.340.0

### Minor Changes

- b71234a: `buildServerBundle` bundles an optional `bin/worker.ts` (next to `bin/main.ts`) as `dist-server/worker.js`, sharing chunks with the server entry.

  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: Server bundle includes an optional worker entry
  detail: |
    When `bin/worker.ts` sits next to `bin/main.ts`, `buildServerBundle` builds it in the same split build as `dist-server/worker.js`. Start a separate worker process from the same image with `exec bun run worker.js`.
  -->

### Patch Changes

- Updated dependencies [483bb16]
- Updated dependencies [483bb16]
  - @cosmicdrift/kumiko-framework@0.340.0
  - @cosmicdrift/kumiko-bundled-features@0.340.0
  - @cosmicdrift/kumiko-headless@0.340.0
  - @cosmicdrift/kumiko-renderer-web@0.340.0
  - @cosmicdrift/kumiko-server-runtime@0.340.0

## 0.339.0

### Patch Changes

- Updated dependencies [8b3228a]
- Updated dependencies [d4872a8]
- Updated dependencies [0e065d2]
- Updated dependencies [80ecf93]
- Updated dependencies [5b6e5f7]
- Updated dependencies [4495f98]
- Updated dependencies [c1e6186]
- Updated dependencies [58dd1cb]
- Updated dependencies [fcbf184]
- Updated dependencies [d5b87a1]
- Updated dependencies [1eef322]
- Updated dependencies [53efdc7]
- Updated dependencies [8389938]
- Updated dependencies [b4c15f6]
- Updated dependencies [e3adda3]
- Updated dependencies [10e84fb]
- Updated dependencies [1a3ec61]
- Updated dependencies [1954386]
- Updated dependencies [b040ca7]
- Updated dependencies [252f749]
  - @cosmicdrift/kumiko-bundled-features@0.339.0
  - @cosmicdrift/kumiko-framework@0.339.0
  - @cosmicdrift/kumiko-renderer-web@0.339.0
  - @cosmicdrift/kumiko-headless@0.339.0
  - @cosmicdrift/kumiko-server-runtime@0.339.0

## 0.338.0

### Minor Changes

- a71189f: `hostDispatch` can answer `{ kind: "not-found" }` with a custom page. Prod takes `file` and optional `csp`, dev takes `file` or `entryName`. The page is served with status 404 instead of the plain "Not Found" text. Without those fields nothing changes.

  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: hostDispatch not-found can serve a custom 404 page
  detail: |
    `HostDispatchResult` `{ kind: "not-found" }` accepts `file` (relative to `staticDir`) and `csp`. The page goes through the same delivery as `kind: "html"` (page head, `Vary: Host`, CSP) with status 404. A missing file answers 500 with the same message as `html`.
  migration: |
    No code change needed.
  -->

  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: dev hostDispatch not-found can serve a custom 404 page
  detail: |
    `DevHostDispatchResult` `{ kind: "not-found" }` accepts `file` (served like `static-html`) or `entryName` (that entry's shell), both with status 404. A missing file answers 500 with `hostDispatch: file not found`. Without fields the plain "Not Found" 404 stays.
  migration: |
    No code change needed.
  -->

- b036209: New package with the sample recipes, sample apps and bundled-features sources

  `@cosmicdrift/kumiko-samples` ships the sample recipes, sample apps and bundled-features sources in the repository layout. Tools such as the few-shot corpus build can run against a pinned version of it and get the same entry ids and source paths as in the monorepo.

  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: New package @cosmicdrift/kumiko-samples with the corpus sources
  -->

### Patch Changes

- c8ca453: Scaffolded migrate step percent-encodes DB_PASSWORD

  dev-server: the scaffolded `deploy/migrate-step.sh` percent-encodes `DB_PASSWORD` in `DATABASE_URL`, so passwords with `@`, `:`, `/`, `#`, `%` or non-ASCII characters no longer break the URL. Re-run `kumiko init-deploy` to pick it up; apps with a hand-written `urlencode` should take the new version, which also encodes bytes >= 0x80 correctly.

  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: Scaffolded migrate step percent-encodes DB_PASSWORD
  -->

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
- Updated dependencies [3451156]
- Updated dependencies [4a13a0e]
- Updated dependencies [7042edb]
- Updated dependencies [57467b5]
- Updated dependencies [a71189f]
- Updated dependencies [43dfcf4]
- Updated dependencies [f093d93]
- Updated dependencies [e8e5e2f]
- Updated dependencies [bac056f]
- Updated dependencies [f4f3d4a]
- Updated dependencies [87938e0]
- Updated dependencies [51b4867]
- Updated dependencies [4c168d6]
- Updated dependencies [d1bba78]
  - @cosmicdrift/kumiko-bundled-features@0.338.0
  - @cosmicdrift/kumiko-framework@0.338.0
  - @cosmicdrift/kumiko-server-runtime@0.338.0
  - @cosmicdrift/kumiko-renderer-web@0.338.0
  - @cosmicdrift/kumiko-headless@0.338.0

## 0.337.1

### Patch Changes

- 9074b71: dev-server: `createKumikoServer()` returns the boot's `jobQueueNamePrefix` on its handle, so callers sharing a Redis can address exactly that boot's `bull:<prefix>-*` keys.

  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: createKumikoServer handle exposes the boot's jobQueueNamePrefix
  migration: |
    No action needed: purely additive handle field.
  -->

- Updated dependencies [b1b01b8]
- Updated dependencies [6c1c1d4]
  - @cosmicdrift/kumiko-framework@0.337.1
  - @cosmicdrift/kumiko-bundled-features@0.337.1
  - @cosmicdrift/kumiko-headless@0.337.1
  - @cosmicdrift/kumiko-renderer-web@0.337.1
  - @cosmicdrift/kumiko-server-runtime@0.337.1

## 0.337.0

### Patch Changes

- d25d363: The dev server serves `public/` files from the symlink-resolved path (realpath check before the read) and works when `public/` itself is a symlink. Ephemeral dev boots delete their per-boot BullMQ keys from the shared Redis on `stop()`. `kumiko-init-deploy --out <dir>` defaults the app name from that directory's `package.json`. The generated `migrate-step.sh` with `stackNetwork: "directory"` derives the network name like Docker Compose (lowercased, sanitised, `COMPOSE_PROJECT_NAME` wins). `setupTestStackFromFeatures` with the `config` preset throws a clear error when `extraContext.configResolver` is not a resolver. The runtime-isolation guard reports each regression at its own import line, and the upgrade-state guard no longer hangs on a stuck `kumiko-upgrade` (stdin ignored, timeout).

  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: public/ served via realpath incl. symlinked public/, ephemeral dev queues cleaned on stop, init-deploy --out app name, compose-style migrate-step network name, config preset validates configResolver; guards report correct isolation lines and time out kumiko-upgrade
  -->

- Updated dependencies [9237bbc]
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
- Updated dependencies [acde687]
- Updated dependencies [3ad5398]
- Updated dependencies [4224359]
- Updated dependencies [c55370a]
- Updated dependencies [2bd9f3d]
- Updated dependencies [dbf6a5f]
- Updated dependencies [e889f3f]
  - @cosmicdrift/kumiko-headless@0.337.0
  - @cosmicdrift/kumiko-framework@0.337.0
  - @cosmicdrift/kumiko-bundled-features@0.337.0
  - @cosmicdrift/kumiko-renderer-web@0.337.0
  - @cosmicdrift/kumiko-server-runtime@0.337.0

## 0.336.1

### Patch Changes

- Updated dependencies [ad3999e]
- Updated dependencies [0dd3b1e]
- Updated dependencies [4554270]
  - @cosmicdrift/kumiko-framework@0.336.1
  - @cosmicdrift/kumiko-bundled-features@0.336.1
  - @cosmicdrift/kumiko-headless@0.336.1
  - @cosmicdrift/kumiko-renderer-web@0.336.1
  - @cosmicdrift/kumiko-server-runtime@0.336.1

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
- Updated dependencies [47e769d]
  - @cosmicdrift/kumiko-framework@0.336.0
  - @cosmicdrift/kumiko-bundled-features@0.336.0
  - @cosmicdrift/kumiko-renderer-web@0.336.0
  - @cosmicdrift/kumiko-headless@0.336.0
  - @cosmicdrift/kumiko-server-runtime@0.336.0

## 0.335.0

### Patch Changes

- 44c5898: `POST /api/auth/switch-tenant` answers 400 `invalid_tenant` for a missing or non-string `tenantId` instead of feeding it into the membership lookup. A non-string `type` in a request body no longer turns a 4xx into a 500 inside the fault logger. The PII ciphertext response guard now matches the full ciphertext shape, so user text containing the bare `kumiko-pii:v` marker no longer 500s reads. `kumiko upgrade --apply` records `pendingManual` in the marker when no codemod runs.

  <!-- kumiko-changes
  feature: framework
  type: fix
  title: switch-tenant validates tenantId, fault logger tolerates non-string type, PII guard matches full ciphertext shape
  -->

- c97a39a: The `FILE_STORAGE_PROVIDER` boot gate now reads the `env` passed to `validateBoot` (falling back to `process.env`), so an `envSource` handed to `runProdApp` with an empty `process.env` no longer fails the gate. `runDevApp` stops mutating `process.env` for an explicitly wired file provider. The derivative-key recognizer used by forget and tenant-destroy now matches the hash segment case-sensitively.

  <!-- kumiko-changes
  feature: framework
  type: fix
  title: File-storage boot gate reads the injected env, derivative erasure matches lowercase hashes only
  -->

- 0ae79d4: `kumiko-build` codegen now validates `feature-manifest.json`. A valid manifest that lists no write handlers removes the generated `WriteHandlerQn` and typed-dispatcher block instead of keeping a stale one. A broken manifest keeps the block and warns with its own "feature-manifest.json invalid" message.

  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: Codegen validates feature-manifest.json and only keeps the stale handler block when it is missing or invalid
  -->

- 6fee777: Generated `schemas.generated.ts` and `types.generated.d.ts` now import zod as a namespace (`import * as z from "zod"`), matching the framework's own convention. Regenerate with `kumiko build` to pick it up.

  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: Codegen emits namespace zod imports
  -->

- 9061d9e: The dev-server public-file fallback answers a request path containing an encoded NUL byte (`%00`) or an over-long file name with the normal 404 instead of a 500. The scaffold deploy step now names `appName` as the cause when it is too long to serve as the default DB user.

  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: Dev public-file fallback returns 404 for NUL or over-long paths, deploy scaffold blames appName for an invalid default DB user
  -->

- Updated dependencies [ff1dea2]
- Updated dependencies [d973444]
- Updated dependencies [a4fa088]
- Updated dependencies [ed072dc]
- Updated dependencies [827da80]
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
- Updated dependencies [1da9e2c]
- Updated dependencies [57f0e78]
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
- Updated dependencies [1e25ae5]
- Updated dependencies [9acf185]
- Updated dependencies [d7d5bd7]
- Updated dependencies [e4171a0]
- Updated dependencies [ca8c8e0]
- Updated dependencies [96443f1]
- Updated dependencies [6990b9b]
- Updated dependencies [57f0e78]
- Updated dependencies [292b11e]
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
  - @cosmicdrift/kumiko-renderer-web@0.335.0
  - @cosmicdrift/kumiko-headless@0.335.0
  - @cosmicdrift/kumiko-server-runtime@0.335.0

## 0.334.0

### Patch Changes

- Updated dependencies [6633f59]
- Updated dependencies [6633f59]
- Updated dependencies [b35fe6b]
- Updated dependencies [bc0172a]
  - @cosmicdrift/kumiko-framework@0.334.0
  - @cosmicdrift/kumiko-bundled-features@0.334.0
  - @cosmicdrift/kumiko-headless@0.334.0
  - @cosmicdrift/kumiko-renderer-web@0.334.0
  - @cosmicdrift/kumiko-server-runtime@0.334.0

## 0.333.0

### Patch Changes

- Updated dependencies [2d7f76f]
- Updated dependencies [90420cb]
- Updated dependencies [75bd427]
  - @cosmicdrift/kumiko-framework@0.333.0
  - @cosmicdrift/kumiko-bundled-features@0.333.0
  - @cosmicdrift/kumiko-server-runtime@0.333.0
  - @cosmicdrift/kumiko-headless@0.333.0
  - @cosmicdrift/kumiko-renderer-web@0.333.0

## 0.332.0

### Patch Changes

- Updated dependencies [991ed87]
- Updated dependencies [dcf135e]
- Updated dependencies [ae6d506]
- Updated dependencies [3917e63]
- Updated dependencies [b81f794]
- Updated dependencies [541d24b]
- Updated dependencies [e82b023]
- Updated dependencies [dcf135e]
- Updated dependencies [14c0fb8]
- Updated dependencies [b4e827d]
- Updated dependencies [dcf135e]
- Updated dependencies [dcf135e]
- Updated dependencies [dcf135e]
- Updated dependencies [dcf135e]
  - @cosmicdrift/kumiko-framework@0.332.0
  - @cosmicdrift/kumiko-renderer-web@0.332.0
  - @cosmicdrift/kumiko-bundled-features@0.332.0
  - @cosmicdrift/kumiko-headless@0.332.0
  - @cosmicdrift/kumiko-server-runtime@0.332.0

## 0.331.0

### Patch Changes

- Updated dependencies [c398ed1]
- Updated dependencies [d22049b]
- Updated dependencies [16797a4]
- Updated dependencies [6b95958]
- Updated dependencies [e6b971c]
- Updated dependencies [50ddb3c]
- Updated dependencies [3ea4ffc]
- Updated dependencies [0dc0b1f]
- Updated dependencies [e4ea9f0]
- Updated dependencies [d22049b]
  - @cosmicdrift/kumiko-renderer-web@0.331.0
  - @cosmicdrift/kumiko-framework@0.331.0
  - @cosmicdrift/kumiko-headless@0.331.0
  - @cosmicdrift/kumiko-bundled-features@0.331.0
  - @cosmicdrift/kumiko-server-runtime@0.331.0

## 0.330.2

### Patch Changes

- Updated dependencies [32a6102]
  - @cosmicdrift/kumiko-framework@0.330.2
  - @cosmicdrift/kumiko-bundled-features@0.330.2
  - @cosmicdrift/kumiko-headless@0.330.2
  - @cosmicdrift/kumiko-renderer-web@0.330.2
  - @cosmicdrift/kumiko-server-runtime@0.330.2

## 0.330.1

### Patch Changes

- Updated dependencies [d064b0d]
- Updated dependencies [5bc2a13]
- Updated dependencies [63a63d6]
- Updated dependencies [39c2fbd]
- Updated dependencies [03ad4bc]
  - @cosmicdrift/kumiko-renderer-web@0.330.1
  - @cosmicdrift/kumiko-framework@0.330.1
  - @cosmicdrift/kumiko-bundled-features@0.330.1
  - @cosmicdrift/kumiko-server-runtime@0.330.1
  - @cosmicdrift/kumiko-headless@0.330.1

## 0.330.0

### Patch Changes

- 7a886f1: Published `.d.ts` resolve without extra setup; READMEs ship; renderer-web is a declared dependency

  The emitted declarations that mention `Temporal` or `Bun` now carry a preserved `/// <reference types>` for `temporal-polyfill/global` and `bun-types`, so a consumer without `bun-types` in its tsconfig no longer gets unresolved `Temporal`/`Bun` errors from our declarations. `kumiko-server-runtime` and `kumiko-dev-server` declare `@cosmicdrift/kumiko-renderer-web` as a dependency (they resolve its `styles.css`; it was already installed through bundled-features) and `bun-types` as a dependency. `bundled-features`, `server-runtime`, `dev-server`, `dispatcher-live`, `headless`, `renderer`, `renderer-web` and `cli` ship the README.md their `files` list already named. `bun run check:dist` now typechecks the packed install, checks README shipping, runtime-resolved package declarations and the `styles.css` resolve.

  <!-- kumiko-changes
  feature: server-runtime
  type: fix
  title: server-runtime and dev-server declare their renderer-web dependency and their .d.ts resolve Bun and Temporal types without consumer setup
  -->

- 48f36df: kumiko-server-runtime and kumiko-dev-server are published as compiled JavaScript plus .d.ts

  Both packages now ship `dist` (`.js` and `.d.ts`) instead of TypeScript source. Export keys are unchanged; only the targets behind them move to `dist`. `kumiko-dev-server` keeps its `bin/*.ts` entrypoints (they still need Bun) and ships them together with `templates`; they now import through the new `@cosmicdrift/kumiko-dev-server/cli` export instead of reaching into `src`. `kumiko-server-runtime` now declares `ioredis` and `kumiko-dev-server` declares `zod` as dependencies, which their code already imported. `ioredis` is imported as a named `{ Redis }` so the class resolves under Node's ESM loader.

  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: kumiko-server-runtime and kumiko-dev-server are published as compiled JavaScript plus .d.ts
  -->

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
- Updated dependencies [1e18129]
- Updated dependencies [48f36df]
- Updated dependencies [89e32ce]
- Updated dependencies [f0dabdf]
  - @cosmicdrift/kumiko-bundled-features@0.330.0
  - @cosmicdrift/kumiko-framework@0.330.0
  - @cosmicdrift/kumiko-renderer-web@0.330.0
  - @cosmicdrift/kumiko-server-runtime@0.330.0
  - @cosmicdrift/kumiko-headless@0.330.0

## 0.329.0

### Patch Changes

- Updated dependencies [80ccc38]
- Updated dependencies [9bbdb64]
  - @cosmicdrift/kumiko-bundled-features@0.329.0
  - @cosmicdrift/kumiko-framework@0.329.0
  - @cosmicdrift/kumiko-server-runtime@0.329.0
  - @cosmicdrift/kumiko-headless@0.329.0

## 0.328.1

### Patch Changes

- Updated dependencies [51a6a91]
- Updated dependencies [863e8e4]
- Updated dependencies [86451dd]
  - @cosmicdrift/kumiko-headless@0.328.1
  - @cosmicdrift/kumiko-framework@0.328.1
  - @cosmicdrift/kumiko-bundled-features@0.328.1
  - @cosmicdrift/kumiko-server-runtime@0.328.1

## 0.328.0

### Minor Changes

- c3fbe54: setupTestStack can wire job run-logger callbacks, and setupTestStackFromFeatures does so by default

  `TestStackOptions.jobs.runLogger` receives `{ registry, db }` and returns `onJobStart`/`onJobComplete`/`onJobFailed`. The stack awaits them before drainJobs() observes the outcome, so a log row is always written before drainJobs() resolves or rejects. `setupTestStackFromFeatures` (and with it `setupAppTestStack`) defaults to the same `jobRunLoggerCallbacks` prod uses whenever `jobs` is set and the jobs feature is mounted, so `tenantVisibleFailure` rows and `jobs:query:failures` work in tests without a hand-built harness. Such suites now write `job_runs` and tenant failure rows for every job run; a suite that counts those rows, or that wants the old behavior, passes its own `jobs.runLogger` (for example one returning `undefined`).

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: setupTestStack can wire job run-logger callbacks, and setupTestStackFromFeatures does so by default
  -->

- 822928f: UI design defaults: fixed-height screens, warm-neutral tokens, IBM Plex

  Declarative screens now follow the Kumiko design refresh. List, detail, form, action form and wizard screens fill the shell height by default (`fillHeight`, opt out with `fillHeight: false` on the screen to get page scrolling back). The renderer ships IBM Plex Sans and Mono instead of hard-wiring Inter (apps that expect Inter set `--font-sans`), uses warm-neutral light and dark tokens with 6px radius, and redesigns pager, row actions, select presentation, form and wizard footers and the detail layout. New optional schema fields (`createLabel`, `searchPlaceholder`, option tones, `description`, `itemNoun`, `valueType`, `summary`, `hideOnNarrow`) and widgets (`PageHeader`, `MetricBand`, `SideBySideTable`) are additive. See docs/reference/theming.md and docs/reference/screen-layout.md.

  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: Screens fill the shell height by default
  detail: |
    entityList, projectionList, projectionDetail, entityEdit, actionForm and wizard screens now fill the height of the shell content. The table or the form body scrolls inside, the toolbar stays on top and the pager or action bar stays pinned at the bottom (`scrollBody`, `stickyActions`). The shell header is 56px. Custom screens and direct DataTable or Form usage are unchanged.
  migration: |
    Set `fillHeight: false` on a screen to restore the old page scrolling (table grows with its rows, pager below the last row, form footer in the flow). Apps with e2e or screenshot tests that scroll the page to reach the pager or the form footer need to adjust them or opt out per screen.
  -->

  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: Pager shows a status line, page size select and Page X of Y instead of page numbers
  detail: |
    The numbered page list is gone. The list footer shows "1-19 of 19 <entities>" (with the entity plural label when known), "Page X of Y", previous and next buttons and a page size select (25, 50, 100). Lists without a pager show a plain entry count. The chosen size is kept in the URL under `<screen>.size`.
  migration: |
    Remove code and tests that click numbered page buttons (`-page-N` test ids); use the next and previous buttons. The screen's declared `pageSize` stays the default, `<screen>.size` in the URL overrides it. The new keys `kumiko.pager.pageOf`, `kumiko.pager.status.noun`, `kumiko.pager.pageSize`, `kumiko.pager.pageSizeLabel`, `kumiko.list.count.*` exist in en, de and es; apps with their own locale need them too.
  -->

  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: rowActionMode adaptive has new semantics and mobile rows lose the kebab for plain navigation
  detail: |
    With `rowActionMode: "adaptive"` (the default), a table with `onRowClick` renders the first cell as a keyboard-operable link and puts all row actions into the kebab. Without `onRowClick` the primary row action is a link-button and the remaining actions go into the kebab (a single action gets no kebab). Below the md breakpoint a row that only navigates shows a chevron and no kebab.
  migration: |
    Code or tests that expect up to two inline row action buttons must open the kebab or use `rowActionMode: "inline"`, which is unchanged. To keep a visible action next to the row link, drop `onRowClick` and declare the action as the primary row action.
  -->

  <!-- kumiko-changes
  feature: renderer
  type: breaking
  title: Form, wizard and detail screens use the board layout
  detail: |
    Screen forms have no card, sections are separated by lines, fields flow in rows with widths by type (text 240px, number 96px, money 160px, date and select 200px, textarea full row) and the page title lives in the shell header. Delete and Copy link move into the header kebab, the footer reads status, Cancel, Save, and the wizard footer has no Cancel. Wizard steps sit in a vertical rail from the lg breakpoint. The first detail header action is a button, further ones sit in the kebab. Detail screens have no header card and use the full width: metrics render as a dl band, tabs are underlined only when active, related lists are full-bleed with a count footer. Required-field asterisks are omitted when every field is required and "All fields are required." is shown instead.
  migration: |
    Adjust screenshots and DOM tests that pin the old card layout. `fillHeight: false` restores page scrolling only; the footer order, the moved actions and the new field layout apply in both modes. Empty list cells render a dash.
  -->

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: PageHeader slot, MetricBand, wizard Save and close, drawer row actions with unsaved-input guard
  detail: |
    Core primitives `PageHeader` (status and actions portalled into the shell header when a shell provides the slot, otherwise the caller keeps its placement) and `MetricBand` (borderless dl of metrics) are new and optional. Wizards on an existing record show "Save and close". Row actions and related list row actions with `kind: "drawer"` open the action form in a flush drawer. Closing it with unsaved input (X, Escape, overlay, Cancel) asks for confirmation first; nothing is asked after a successful submit. Row action drawers are prefilled from the row through `params`. The action form `summary` renders a context box above the fields.
  -->

  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Related list no longer claims "showing the first N entries" for a complete list
  detail: |
    The hint "Zeigt die ersten 1 Einträge. Es gibt weitere, die hier nicht angezeigt werden." appeared for a single row even when nothing else existed. It now appears only when more rows exist than were loaded.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: breaking
  title: IBM Plex replaces Inter as the default typeface
  detail: |
    renderer-web ships IBM Plex Sans (400, 500, 600) and IBM Plex Mono (400, 500) as self-hosted woff2 files under the SIL Open Font License. `--font-sans` and `--font-mono` default to Plex. Inter is no longer wired in.
  migration: |
    Apps that expect Inter set `--font-sans` (and load the font themselves) in their styles.css or through the theme plugin. Nothing else is needed for apps happy with Plex. Custom server setups that do not use the dev server or the prod build of server-runtime must serve `/assets/kumiko/fonts/*.woff2` from the renderer-web `fonts` folder with the MIME type `font/woff2`, and `font-src 'self'` covers it.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: breaking
  title: Warm-neutral design tokens, 6px radius, content on the surface color
  detail: |
    Light and dark themes were rebuilt. Light: surface #FFFFFF, page #F3F2EE, sunken #F6F5F1, line #E2E0D9, strong line #CFCCC3, row line #ECEAE4, control border #908D85, text #1A1C1E, text 2 #474B50, text 3 #5F6368, disabled #8A8E93. New tokens: `--color-foreground-secondary`, `--color-foreground-disabled`, `--color-border-strong`, `--color-border-row`, `--color-status-*-surface` (ok, warn, bad, critical), `--color-status-neutral` and `--color-status-neutral-surface`, `--color-sidebar-muted`, `--color-sidebar-input`. `--radius` is 0.5rem so controls use 6px. The shell content, header and toolbars sit on the card surface, the sidebar (232px wide) takes the page color. Buttons: the secondary variant is a surface with a border, a ghost variant was added. Controls are 36px high (32px small), at least 44px below md.
  migration: |
    Apps that override tokens keep working, but check contrast pairs for the new roles and add overrides for the new tokens if the brand needs them. Apps with hard-coded colors that relied on the page color behind content, on grey secondary buttons or on the 10px radius must adjust. Screenshot tests need new baselines.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: breaking
  title: Field presentation follows option count, label length and type
  detail: |
    A select without an explicit `display` renders as a segmented control for up to 3 options with labels of at most 16 characters, as a vertical radio list for up to 3 longer options and as a dropdown for 4 or more. MoneyInput has no stepper, right-aligns its value and shows the currency as a suffix. Number inputs are left-aligned. Fields get a control width by type (number 96px, money 160px, date 200px, select at least 200px, text 240px), labels never wrap, radio lists and textareas take their own row.
  migration: |
    Set `display: "radio"` or `display: "dropdown"` on the select field to pin a presentation. Selects with 4 options no longer render as radio groups by default. Tests that spin a money value with the stepper buttons must type the value instead.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: breaking
  title: Drawer widget defaults to the flush variant, Link with target _blank sets rel
  detail: |
    The `Drawer` widget renders flush against the right edge with full height, no margin, no radius and a strong left border unless `variant="floating"` is passed. Every `<Drawer>` without `variant` changes its look. `Link` now forwards `rel` and `target`; with `target="_blank"` the default `rel` is `noopener noreferrer`.
  migration: |
    Pass `variant="floating"` to keep the detached panel look. Tests that assert a missing `rel` on `target="_blank"` links need updating.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: StatusBadge accent tone, ModeSwitch counts, radio cards, SideBySideTable, InfinityList selection
  detail: |
    `StatusBadge` gets an `accent` tone (primary tint with dot). `ModeSwitch` options take `count`, shown as a muted tabular counter. A select input takes `radioVariant: "card"` and each option a `description` for card-style radio choices. `SideBySideTable` renders a semantic table (th scope, ReactNode cells) for comparisons. `InfinityList` takes `selectedId` and `onSelectionChange({ index, total, prevId, nextId })`. `ProgressBar` takes `ariaLabel` and `size: "thin"`. `Button` has a `ghost` variant, DataTable rows take `DataTableRowAction.rowClick`, columns take `hideOnNarrow`. Tables and wizard steps use the new flush layout, tabs show counters.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: Shell: user menu holds tenant, language and theme controls
  detail: |
    The sidebar user block sits in the sidebar footer and its menu contains the tenant, language and theme controls (`LanguageMenuItems` and `ThemeMenuItem` are exported). Sidebar items are 32px high on desktop, at least 44px below md.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: fix
  title: Floating user block no longer overlaps the toolbar
  detail: |
    The "Admin" block hovered at the top left over the content below the header and covered the search field. The user block is part of the sidebar footer now.
  -->

  <!-- kumiko-changes
  feature: types
  type: improvement
  title: Screen schema gains fillHeight, createLabel, searchPlaceholder, optionTones, statusTones, description, itemNoun, valueType, summary, hideOnNarrow
  detail: |
    `fillHeight` (default true) on entityList, projectionList, projectionDetail, entityEdit and actionForm. `createLabel` and `searchPlaceholder` (i18n keys) on lists. `optionTones` on select fields and `statusTones` on projectionDetail map values to ok, warn, bad or neutral (`SelectOptionTone`). `description` and `itemNoun` on relatedList sections. `valueType` on relatedList columns (numbers and money align right), `hideOnNarrow` on list columns. `summary: { title, subtitle }` on actionForm with `{name}` placeholders from the drawer prefill. New nav icon `chevron-left`.
  -->

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: build-app-schema carries optionTones and collects the new screen i18n keys
  detail: |
    Select `optionTones` reach the client schema. `createLabel`, `searchPlaceholder`, `summary`, related list `description` and `itemNoun` are collected as i18n keys of the screen, so they are translated like other screen text.
  -->

  <!-- kumiko-changes
  feature: headless
  type: breaking
  title: Dates format with two-digit day and month
  detail: |
    `formatValue` for date values passes `day: "2-digit"` and `month: "2-digit"`, so German output is 01.10.2026 instead of 1.10.2026 in lists, details and related lists. List view models carry `hideOnNarrow` onto columns.
  migration: |
    Update tests and snapshots that expect single-digit day or month.
  -->

  <!-- kumiko-changes
  feature: locale-de
  type: improvement
  title: New pager, list, form, wizard and drawer strings
  detail: |
    Adds the keys for the pager, list counts, sort label, form changed marker, unsaved counter, "All fields are required.", the on-this-page nav, wizard "Save and close" and "Next: {title}" and the drawer discard dialog.
  -->

  <!-- kumiko-changes
  feature: locale-es
  type: improvement
  title: New pager, list, form, wizard and drawer strings
  detail: |
    Adds the keys for the pager, list counts, sort label, form changed marker, unsaved counter, "All fields are required.", the on-this-page nav, wizard "Save and close" and "Next: {title}" and the drawer discard dialog.
  -->

  <!-- kumiko-changes
  feature: server-runtime
  type: improvement
  title: Production build copies the renderer-web fonts
  detail: |
    `buildProdBundle` copies the IBM Plex woff2 files to `dist/assets/kumiko/fonts/`, where the compiled CSS expects them. The new export `@cosmicdrift/kumiko-server-runtime/renderer-web-fonts` holds the URL prefix, the file name allowlist and the resolver, and the woff2 MIME type is known to the static file server.
  -->

  <!-- kumiko-changes
  feature: auth-email-password
  type: improvement
  title: User menu and tenant menu items fit the new shell
  detail: |
    The web user menu and tenant menu items are adapted to the sidebar footer user block, which now hosts the tenant, language and theme controls.
  -->

  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: Dev server serves the renderer-web fonts
  detail: |
    GET `/assets/kumiko/fonts/<file>.woff2` streams the packaged IBM Plex files with `font/woff2` and a one day cache header. Names outside the allowlist answer 404.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: breaking
  title: Money field shows the currency symbol as a suffix inside the field, date field has its calendar button inside the input
  detail: |
    MoneyInput renders the value right-aligned with the currency symbol as a separate muted adornment (`<id>-currency`), placed before the number for locales that put it there. The input text no longer contains the symbol ("1.234,56", not "1.234,56 €"); parsing and the stored minor-unit value are unchanged. DateField and TimestampInput draw the calendar button as an icon inside the right edge of the input instead of a separate square button; the button keeps its aria-label and keyboard operation.
  migration: |
    Tests that read the money input value and expect the symbol must read the `<id>-currency` element or drop the symbol from the expected text. Selectors that find the calendar button by role and label keep working.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: Mobile list cards keep the status badge top right, pager page size select uses the shared chevron
  detail: |
    On narrow viewports the status badge sits in the title row (top aligned) and the meta line runs across the full card width up to the chevron. The page size select in the pager hides the native arrow and shows the same chevron icon as the other selects.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: Sidebar marks the list while an existing record is edited
  detail: |
    When the route carries an `entityId`, the nav entry of the screen's parent list is active instead of the edit screen's own nav entry (for example "Add vehicle"), the same rule the shell breadcrumb already applies.
  -->

  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: writeForm section Save button without icon, parity with entityEdit
  detail: |
    The Save button of a writeForm section no longer shows a check icon; it matches the entityEdit submit button. Tests that look for the icon inside the section Save button need updating.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: Money input keeps the currency symbol beside the value and survives an invalid locale
  detail: |
    The currency symbol is a flex sibling of the input inside one bordered wrapper, so multi-character symbols (CHF, R$, kr) never overlap the digits; without a symbol there is no extra padding. An invalid locale tag renders the plain number without a symbol instead of throwing. Native controls (date input, scrollbars, select) follow the theme through `color-scheme`.
  -->

### Patch Changes

- Updated dependencies [424f49a]
- Updated dependencies [eae8d2b]
- Updated dependencies [9cc1787]
- Updated dependencies [2a4350b]
- Updated dependencies [c3fbe54]
- Updated dependencies [822928f]
  - @cosmicdrift/kumiko-framework@0.328.0
  - @cosmicdrift/kumiko-server-runtime@0.328.0
  - @cosmicdrift/kumiko-bundled-features@0.328.0
  - @cosmicdrift/kumiko-headless@0.328.0

## 0.327.0

### Minor Changes

- 7341d07: FloatingPanel widget and r.webSocketRoute

  renderer-web gains `FloatingPanel` (movable, resizable, non-modal panel with persisted geometry and a full-screen sheet on narrow viewports) and exports `useIsNarrowViewport`. Features can declare `r.webSocketRoute` under `/api/ws/` with session auth, an Origin check (allowlist, or same host without one), a per-route message cap, backpressure protection (4 MiB, the socket is closed beyond it) and a per-user connection cap (`maxConnectionsPerUser`, default 5, per server process; over it the upgrade gets 429). Handlers run one after another in arrival order per socket; on close `onClose` runs immediately (not queued behind a hung handler), queued messages never start, and `connection.signal` aborts. A 25 s heartbeat revalidates session, roles, tenant lifecycle and the token's own expiry (close 1008); a session store that keeps failing closes the socket with 1013 after three failed checks in a row. A server without upgrade wiring answers 501 `websocket_upgrade_not_wired` and logs the fix. `buildBunServeOptions` takes an optional `{ upgradeFetch, heartbeatIntervalMs? }` object as 4th argument and `runProdApp` handles expose `webSocketUpgradeFetch`; the dev server wires it. Upgrade rejections carry the same security headers as other responses. Additive, no migration.

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: FloatingPanel widget and exported useIsNarrowViewport
  -->

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: r.webSocketRoute for authenticated WebSocket routes under /api/ws/
  -->

### Patch Changes

- Updated dependencies [7341d07]
- Updated dependencies [268c3bd]
- Updated dependencies [532a197]
- Updated dependencies [eef5a2f]
- Updated dependencies [da6e569]
  - @cosmicdrift/kumiko-framework@0.327.0
  - @cosmicdrift/kumiko-server-runtime@0.327.0
  - @cosmicdrift/kumiko-bundled-features@0.327.0
  - @cosmicdrift/kumiko-headless@0.327.0

## 0.326.1

### Patch Changes

- Updated dependencies [a5e987e]
  - @cosmicdrift/kumiko-bundled-features@0.326.1
  - @cosmicdrift/kumiko-server-runtime@0.326.1
  - @cosmicdrift/kumiko-framework@0.326.1
  - @cosmicdrift/kumiko-headless@0.326.1

## 0.326.0

### Patch Changes

- Updated dependencies [6af6be2]
  - @cosmicdrift/kumiko-framework@0.326.0
  - @cosmicdrift/kumiko-bundled-features@0.326.0
  - @cosmicdrift/kumiko-headless@0.326.0
  - @cosmicdrift/kumiko-server-runtime@0.326.0

## 0.325.2

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.325.2
- @cosmicdrift/kumiko-server-runtime@0.325.2
- @cosmicdrift/kumiko-framework@0.325.2
- @cosmicdrift/kumiko-headless@0.325.2

## 0.325.1

### Patch Changes

- Updated dependencies [f3482c4]
  - @cosmicdrift/kumiko-headless@0.325.1
  - @cosmicdrift/kumiko-bundled-features@0.325.1
  - @cosmicdrift/kumiko-server-runtime@0.325.1
  - @cosmicdrift/kumiko-framework@0.325.1

## 0.325.0

### Patch Changes

- Updated dependencies [100732a]
  - @cosmicdrift/kumiko-framework@0.325.0
  - @cosmicdrift/kumiko-bundled-features@0.325.0
  - @cosmicdrift/kumiko-headless@0.325.0
  - @cosmicdrift/kumiko-server-runtime@0.325.0

## 0.324.0

### Patch Changes

- Updated dependencies [efa4114]
- Updated dependencies [3c0095d]
  - @cosmicdrift/kumiko-framework@0.324.0
  - @cosmicdrift/kumiko-bundled-features@0.324.0
  - @cosmicdrift/kumiko-headless@0.324.0
  - @cosmicdrift/kumiko-server-runtime@0.324.0

## 0.323.0

### Minor Changes

- c01b9be: Deploy Dockerfile template: NPM_AUTH_TOKEN registry auth, manifest-first or full-tree install by detected layout, BUILD_VERSION/BUILD_TIME in the runtime stage, TZ=UTC; new `kumiko-init-deploy` bin with --force and a --check drift check.

  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: Deploy Dockerfile template: NPM_AUTH_TOKEN registry auth, manifest-first or full-tree install by detected layout, BUILD_VERSION/BUILD_TIME in the runtime stage, TZ=UTC; new kumiko-init-deploy bin with --force and a --check drift check
  migration: |
    The scaffolded `deploy/Dockerfile` now declares `ARG NPM_AUTH_TOKEN`
    (global + re-declared in the build stage) instead of `ARG GITHUB_TOKEN`,
    and exports `ENV GITHUB_TOKEN=${NPM_AUTH_TOKEN}` in the build stage —
    bunfig.toml/.npmrc still read `$GITHUB_TOKEN`, only the build-arg name
    passed by CI changes. Apps that already generated `deploy/Dockerfile`
    from an older template keep working unchanged; re-run
    `kumiko-init-deploy --force` (or `kumiko init-deploy --force` from the
    monorepo) to pick up the new wiring, the runtime stage's
    `ARG BUILD_VERSION=dev`/`ARG BUILD_TIME=unknown` re-declaration (without
    it the runtime `ENV BUILD_VERSION`/`ENV BUILD_TIME` stayed empty despite
    a correct `--build-arg`), and `ENV TZ=UTC`.

    The install step now copies manifests first (`package.json`, `bun.lock`,
    and whichever of `bunfig.toml`/`.npmrc` exist) before `bun install`,
    unless the app's `package.json` has a `workspaces` field or a
    `file:`/`workspace:`/`link:` dependency spec, in which case it still
    does `COPY . .` first (bun needs the whole tree to resolve the
    lockfile).

    `scaffoldDeploy`/`ScaffoldDeployOptions`/`ScaffoldDeployResult` keep
    their existing shape and behavior. New: `renderDeployFiles` (pure,
    no writes) and `checkDeployDrift` (read-only, reports missing/differing
    files) are exported alongside `scaffoldDeploy`, which now calls
    `renderDeployFiles` internally. `ScaffoldDeployDetected` gained
    `installFromFullTree` and `registryConfigFiles`.

    New `kumiko-init-deploy` bin (and `runInitDeployCli` export) — same
    flags as `kumiko init-deploy` (`--app`, `--port`, `--github-org`,
    `--out`, `--force`), plus `--check` (drift check, exit 1 on any
    missing/differing file, does not write) and defaulting `--app` from
    `package.json`'s `name` (scope stripped) when omitted. `--check` and
    `--force` are mutually exclusive (exit 2). The monorepo's
    `kumiko init-deploy` command now delegates to `runInitDeployCli`
    instead of duplicating the CLI logic.
  -->

- 5c7e422: migrate-step.sh now reads `package.json#kumiko.deploy` (`dbUser`, `stackNetwork: "discover" | "directory"`); defaults are unchanged (dbUser = appName, stackNetwork = "discover"), and invalid values fail the render/check loudly instead of silently falling back.

  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: migrate-step.sh reads package.json#kumiko.deploy (dbUser, stackNetwork "discover" | "directory"); defaults unchanged, invalid values fail the render and the drift check
  migration: |
    No action needed: without `kumiko.deploy` the scaffolded
    `deploy/migrate-step.sh` renders byte-identical to before. Apps whose
    database user is not the app name set
    `"kumiko": { "deploy": { "dbUser": "<user>" } }`; apps that want the
    exact `<dirname>_stack` network instead of the `docker network ls`
    heuristic set `"stackNetwork": "directory"`. Both `kumiko-init-deploy
    --force` and `--check` read the same config, so the drift check needs
    no extra flags. `ScaffoldDeployDetected` gained `dbUser` and
    `stackNetwork`.
  -->

- d7bba26: runDevApp wires auth-email-password's new invite-info query into invite.infoHandler

  Same wiring as runProdApp, for the dev server.

  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: runDevApp wires auth-email-password's new invite-info query into invite.infoHandler
  migration: |
    No action needed: purely additive wiring, no option changes.
  -->

- 60e1a1f: Production builds discovered multi-entry client bundles by scanning `src/` for files matching `client-<suffix>.tsx` — any file matching that pattern became its own bundle, even a plain module only imported by another entry (#2305). `buildProdBundle` now takes the entry list explicitly, the same shape the dev server already uses: package.json `"kumiko": { "clientEntries": [{ "name", "sourceFile", "htmlPath"? }] }` for multi-entry apps, or `"kumiko": { "clientEntry": "./src/…" }` for a single non-conventional entry. Apps with a plain `src/client.tsx` need no declaration. An app that still has `src/client-<suffix>.tsx` files but no `kumiko.clientEntries` declaration now fails the build loudly with the exact snippet to add, instead of silently shipping without those bundles.

  <!-- kumiko-changes
  feature: server-runtime
  type: breaking
  title: buildProdBundle takes client entries explicitly via package.json "kumiko.clientEntries"/"kumiko.clientEntry" — no more filename inference
  detail: |
    `discoverClientEntries(cwd)`, which scanned `src/` for
    `client-<suffix>.tsx` files and treated every match as its own bundle
    entry, is replaced by `resolveClientEntries(cwd, declared)` plus
    `readClientEntriesConfig(cwd)`, a boundary parser for package.json
    `kumiko.clientEntry` / `kumiko.clientEntries`. `buildProdBundle(options)`
    now accepts the same `clientEntry`/`clientEntries` shape directly.

    `kumiko.clientEntries` entries are validated: `name` must match
    `^[a-z][a-z0-9-]*$` (it becomes the output filename), `sourceFile` (and
    `htmlPath`, if set) must resolve inside the app root, `sourceFile` must
    exist, and names/html-output-files/source-basenames must be unique
    across the list. `clientEntry` and `clientEntries` are mutually
    exclusive; an empty `clientEntries` array is rejected (omit the key
    instead). Apps with only `src/client.tsx` or `src/client.ts` need no
    declaration — that convention is unchanged.
  migration: |
    Apps with `src/client-<name>.tsx` entries: add the entry list to
    package.json, using the same objects already passed to
    `runDevApp`/`createKumikoServer`'s `clientEntries` (paths relative to the
    app root). Without this, the build now throws instead of silently
    building without those bundles.

      publicstatus:

        "kumiko": {
          "clientEntries": [
            { "name": "public", "sourceFile": "./src/client-public.tsx" },
            { "name": "admin", "sourceFile": "./src/client-admin.tsx", "htmlPath": "./public/admin.html" },
            { "name": "auth", "sourceFile": "./src/client-auth.tsx", "htmlPath": "./public/auth.html" }
          ]
        }

      show-pony:

        "kumiko": {
          "clientEntries": [
            { "name": "admin", "sourceFile": "./src/client-admin.tsx", "htmlPath": "./public/admin.html" },
            { "name": "public", "sourceFile": "./src/client-public.tsx", "htmlPath": "./public/index.html" }
          ]
        }

      offlot-app:

        "kumiko": {
          "clientEntries": [
            { "name": "app", "sourceFile": "./src/client-app.tsx", "htmlPath": "./public/app.html" }
          ]
        }

    Apps using a single entry that isn't `src/client.tsx`: add
    `"kumiko": { "clientEntry": "./src/…" }` instead.

    Apps with only `src/client.tsx` | `src/client.ts`: no action needed.

    `discoverClientEntries` (exported from
    `@cosmicdrift/kumiko-dev-server/build`) is removed; callers use
    `resolveClientEntries(cwd, readClientEntriesConfig(cwd))`.
  -->

  <!-- kumiko-changes
  feature: dev-server
  type: breaking
  title: kumiko-build reads client entries from package.json "kumiko.clientEntries"/"kumiko.clientEntry" instead of inferring them from filenames
  detail: |
    `kumiko-build` (and the `kumiko build` command) now call
    `readClientEntriesConfig(cwd)` and pass the result into
    `buildProdBundle`, instead of relying on `discoverClientEntries`'
    filename-based multi-entry discovery. `@cosmicdrift/kumiko-dev-server/build`
    re-exports `resolveClientEntries`, `readClientEntriesConfig`, and
    `ClientEntryDeclaration` in place of `discoverClientEntries`.
  migration: |
    See the `@cosmicdrift/kumiko-server-runtime` changelog entry above for
    the required package.json changes — the dev-server change is the CLI
    wiring for the same underlying behavior.
  -->

### Patch Changes

- Updated dependencies [d7bba26]
- Updated dependencies [d7bba26]
- Updated dependencies [60e1a1f]
- Updated dependencies [d7bba26]
- Updated dependencies [72727cd]
- Updated dependencies [d7bba26]
- Updated dependencies [1343b18]
  - @cosmicdrift/kumiko-bundled-features@0.323.0
  - @cosmicdrift/kumiko-server-runtime@0.323.0
  - @cosmicdrift/kumiko-framework@0.323.0
  - @cosmicdrift/kumiko-headless@0.323.0

## 0.322.0

### Patch Changes

- Updated dependencies [d0c631a]
- Updated dependencies [9e7bedc]
  - @cosmicdrift/kumiko-framework@0.322.0
  - @cosmicdrift/kumiko-bundled-features@0.322.0
  - @cosmicdrift/kumiko-headless@0.322.0
  - @cosmicdrift/kumiko-server-runtime@0.322.0

## 0.321.0

### Minor Changes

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

### Patch Changes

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

- Updated dependencies [959b3fb]
- Updated dependencies [c8c629f]
- Updated dependencies [fa27809]
- Updated dependencies [fa27809]
- Updated dependencies [8246f13]
- Updated dependencies [fa27809]
- Updated dependencies [b74db24]
- Updated dependencies [5616ad9]
- Updated dependencies [fa27809]
  - @cosmicdrift/kumiko-bundled-features@0.321.0
  - @cosmicdrift/kumiko-framework@0.321.0
  - @cosmicdrift/kumiko-server-runtime@0.321.0
  - @cosmicdrift/kumiko-headless@0.321.0

## 0.320.0

### Minor Changes

- 0ab9874: auth routes return a server-computed landingPath from auth.postAuthLanding

  `AuthRoutesConfig.postAuthLanding` lets an app resolve, in one server-side place, where a user lands after auth instead of every frontend screen re-deriving it from roles/tenantId. The resolver runs for login, mfa-verify, mfa-preauth-confirm, signup-confirm, and all three invite-accept branches, and its result is validated (root-relative only, no protocol-relative/backslash/control-character paths, no cross-origin resolution) before it is ever added to the response as `landingPath`. An invalid path or a throwing resolver just omits the field — auth never fails because of it.

  `run-prod-app`'s and `run-dev-app`'s auth options now accept `postAuthLanding` and thread it through to the framework config unchanged.

  `SignupCompleteScreen` and `InviteAcceptScreen` now prefer the server's `landingPath` over their `loggedInHref` prop, which becomes a deprecated per-app fallback for apps that haven't configured a resolver yet.

  Closes #3320.

  <!-- kumiko-changes
  feature: auth-email-password
  type: improvement
  title: auth routes return a server-computed landingPath from auth.postAuthLanding
  -->

- c61cc7a: Centralized, trustedProxyHops-aware client-IP resolver for every IP-based rate limit (kumiko-framework#3323)

  `rate-limit/middleware.ts`'s L1/L2 rate limits, `auth-routes.ts`'s auth rate limits and `requestIdMiddleware`'s `requestContext.ip` each derived the caller's IP their own way, all trusting the first `X-Forwarded-For` entry unconditionally — a header any client can set, so any of them was bypassable by an attacker who simply forged a first entry, and an app with no reverse proxy in front of it had no defense at all. Worse, `requestIdMiddleware` left `ip` `undefined` when no XFF header was present, which made `dispatch-shared.ts`'s `enforceRateLimit` treat the whole bucket as skippable — an L3 handler with `rateLimit: { per: "ip" }` silently never throttled a client that omitted the header.

  All three now share one `createClientIpResolver` (`@cosmicdrift/kumiko-framework/api`). A new top-level `trustedProxyHops` option on `buildServer`, `runProdApp` and `runDevApp` (default `0`) replaces the old first-entry heuristic: `0` trusts no proxy header at all (only the real socket address, sourced once from Bun's `server.requestIP()`, counts), `n >= 1` reads the n-th `X-Forwarded-For` entry from the right (falling back to `X-Real-IP`, then the socket address, for a chain shorter than `n`). A bucket is never skipped anymore — with no usable value the resolver falls back to a fixed `"unknown"` string, which shares one bucket across affected clients rather than letting them bypass the limit entirely. The deprecated `auth.trustedProxyHops` still works as a fallback when the new top-level option isn't set.

  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Centralized client-IP resolver replaces the old first-XFF-entry heuristic
  detail: |
    New `trustedProxyHops` option on `ServerOptions` (default 0 — trusts no
    proxy header, only the socket address counts). Precedence:
    `options.trustedProxyHops ?? options.auth?.trustedProxyHops ?? 0`.
    `requestContext.ip` is now always set for an HTTP request (falls back to
    "unknown" instead of being left undefined), so `rateLimit: { per: "ip" }`
    handlers reached via `r.httpRoute`/`extraRoutes` systemQuery are never
    silently unthrottled. `rate-limit/middleware.ts`'s `globalIpRateLimit`/
    `authEndpointRateLimit` and `auth-routes.ts`'s `createAuthRoutes` gained a
    `trustedProxyHops`/`clientIpResolver` option and now share the server's
    one resolver instance instead of each building their own.
  migration: |
    Apps deployed behind a reverse-proxy/ingress that appends to
    X-Forwarded-For must set `trustedProxyHops` (buildServer/runProdApp/
    runDevApp top-level option) to the number of trusted hops — usually `1`
    for a single ingress. Without it, every client collapses into one shared
    rate-limit bucket (safe default, but likely too strict for real traffic).
    Apps not behind a proxy need no change; `trustedProxyHops` defaults to 0.

    Integration tests that call an `ip`/`ip+handler`-rate-limited handler
    repeatedly through `stack.http.raw`/`stack.app.request` (no real socket)
    now share one "unknown" bucket instead of skipping the bucket entirely —
    a previously-passing test suite can start seeing 429s. Fix by flushing
    the rate-limit namespace between test cases (`stack.redis.flushNamespace()`
    in `beforeEach`), or by setting `setupTestStack({ trustedProxyHops: 1 })`
    and sending a distinct `X-Forwarded-For` per test case. Also check any
    test that nulls `context.redis` via `extraContext` to exercise a
    handler's own redis-down guard: `setupTestStack` now keeps the L3
    rate-limit resolver alive from its own always-real Redis in that case
    (an explicit `context.rateLimit` still wins), so a handler-declared
    `rateLimit` is enforced instead of throwing `InternalError` for a missing
    resolver.
  -->

  <!-- kumiko-changes
  feature: server-runtime
  type: breaking
  title: runProdApp threads the Bun socket address and a trustedProxyHops option through to the client-IP resolver
  detail: |
    `buildBunServeOptions` now extracts the client socket address once via
    `server.requestIP(req)` at the outermost Bun.serve fetch callback (a
    cloned/rebuilt Request loses that ability) and threads it through
    `tryHonoFirst`/`withSecurityHeaders`/`buildStaticFallback` as Hono's
    `env`. `RunProdAppOptions` gained a top-level `trustedProxyHops` (falls
    back to the deprecated `auth.trustedProxyHops`, then
    `KUMIKO_TRUSTED_PROXY_HOPS`), forwarded into `buildServer` and the
    static-fallback's own client-IP resolver.
  migration: |
    Same as the framework entry — set `trustedProxyHops` on `runProdApp` when
    deployed behind a reverse-proxy/ingress.
  -->

  <!-- kumiko-changes
  feature: dev-server
  type: breaking
  title: createKumikoServer/runDevApp gained a trustedProxyHops option
  detail: |
    `CreateKumikoServerOptions`/`RunDevAppOptions` gained a top-level
    `trustedProxyHops`, forwarded into `setupTestStack`'s `buildServer` call.
    Dev normally runs unproxied, so this is usually left unset (default 0).
  migration: |
    No action needed for the default (unproxied) dev setup. Set
    `trustedProxyHops` only if you run the dev server behind a reverse proxy.
  -->

- fe36eeb: AppSchema now leaves the server only via an authenticated GET /api/schema

  <!-- kumiko-changes
  feature: server-runtime
  type: breaking
  title: Static fallback no longer injects __KUMIKO_SCHEMA__ into HTML
  migration: |
    `HostDispatchResult.injectSchema` is deprecated and ignored — HTML never
    carries the schema anymore, in prod or dev. `createKumikoApp` now fetches
    the schema itself from the authenticated `GET /api/schema` after its
    clientFeature gates (e.g. an auth gate) let rendering through, so a
    signed-in admin app keeps working without changes. Anything that read
    `window.__KUMIKO_SCHEMA__` directly (custom clients, e2e fixtures) must
    switch to fetching `/api/schema` instead. An anonymously reachable page
    that used to render schema-based screens needs `createPublicSurface`,
    which never carries a schema. The `@cosmicdrift/kumiko-server-runtime/inject-schema`
    subpath export is removed.
  -->

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: New GET /api/schema route
  detail: |
    Behind the existing `/api/*` auth guard. A signed-in, non-anonymous user
    gets the built `AppSchema` as JSON with `Cache-Control: private, no-cache`
    and a strong `ETag`; a matching `If-None-Match` gets a bodyless 304 (still
    behind the same auth check, so an anonymous request with a stolen/guessed
    ETag still 401s instead of getting a 304). Anonymous or missing auth gets
    the same 401 `unauthenticated` response shape as every other non-public
    route.
  -->

  <!-- kumiko-changes
  feature: dev-server
  type: breaking
  title: Dev-server HTML no longer injects __KUMIKO_SCHEMA__ either
  migration: |
    Same semantics as the prod change: `DevHostDispatchResult.injectSchema`
    is deprecated and ignored. The dev-server's auto-mint mode still sets
    the `kumiko_auth`/`kumiko_csrf` cookies on the HTML response, so a
    client-side fetch to `/api/schema` is authenticated immediately without
    a real login round-trip.
  -->

  <!-- kumiko-changes
  feature: renderer-web
  type: improvement
  title: createKumikoApp loads the schema after the auth gate, with loading/error states
  detail: |
    When neither `options.schema` nor `window.__KUMIKO_SCHEMA__` is set,
    `createKumikoApp` now fetches the schema from `GET /api/schema` itself,
    only after its clientFeature gates let rendering through (so an
    unauthenticated visitor never triggers the request). While the fetch is
    in flight a minimal loading placeholder renders; a 401/403 shows a clear
    "sign in required" message with no auto-retry; any other failure shows a
    retry button. Losing schema access mid-session (a gate withdrawing
    children, e.g. on logout) resets the fetched schema so the next mount
    re-fetches instead of reusing a previous session's — important once
    schemas become role-dependent. An explicit `options.schema` never resets
    this way.
  -->

### Patch Changes

- e7cd1cb: setupTestStackFromFeatures' config preset now also derives \_configAccessorFactory

  buildHandlerContext derives ctx.config from \_configAccessorFactory, not configResolver directly, so a write handler under presets: ["config"] saw ctx.config as undefined even with a configResolver present. mergeExtraContext now also runs addConfigAccessorFactory (the same helper runProdApp/runDevApp use), keeping a base-supplied configResolver winning over the preset default. Closes #3313.

  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: setupTestStackFromFeatures' config preset now also derives _configAccessorFactory
  -->

- c61cc7a: Upload requests are now size-checked before the body is buffered

  `POST /api/files` previously ran `parseBody()` on the full multipart request before any size check, so the body was parsed in full before the configured `maxUploadSize` ever ruled it out. It now rejects requests over the configured limit (checked upfront via `Content-Length`, and while streaming for chunked bodies) with a 413 before parsing. `runProdApp` and the dev server now also derive `Bun.serve`'s request-body cap from that same `maxUploadSize`/field `maxSize` configuration instead of Bun's own 128 MiB default; `buildBunServeOptions` keeps a lower fixed fallback for direct callers, overridable via `runProdApp`'s new `maxRequestBodySize` option.

  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Upload requests are now size-checked before the body is buffered
  -->

- Updated dependencies [c61cc7a]
- Updated dependencies [0ab9874]
- Updated dependencies [c61cc7a]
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
- Updated dependencies [c61cc7a]
- Updated dependencies [c61cc7a]
- Updated dependencies [9c6173d]
- Updated dependencies [9907bc6]
- Updated dependencies [c61cc7a]
- Updated dependencies [c61cc7a]
- Updated dependencies [c61cc7a]
  - @cosmicdrift/kumiko-bundled-features@0.320.0
  - @cosmicdrift/kumiko-framework@0.320.0
  - @cosmicdrift/kumiko-server-runtime@0.320.0
  - @cosmicdrift/kumiko-headless@0.320.0

## 0.319.0

### Patch Changes

- Updated dependencies [53c5206]
- Updated dependencies [53c5206]
- Updated dependencies [53c5206]
- Updated dependencies [53c5206]
- Updated dependencies [53c5206]
- Updated dependencies [53c5206]
  - @cosmicdrift/kumiko-bundled-features@0.319.0
  - @cosmicdrift/kumiko-server-runtime@0.319.0
  - @cosmicdrift/kumiko-framework@0.319.0
  - @cosmicdrift/kumiko-headless@0.319.0

## 0.318.0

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
  - @cosmicdrift/kumiko-server-runtime@0.318.0
  - @cosmicdrift/kumiko-headless@0.318.0

## 0.317.0

### Patch Changes

- Updated dependencies [94ce380]
- Updated dependencies [fd40653]
- Updated dependencies [b13c820]
- Updated dependencies [94ce380]
  - @cosmicdrift/kumiko-bundled-features@0.317.0
  - @cosmicdrift/kumiko-framework@0.317.0
  - @cosmicdrift/kumiko-server-runtime@0.317.0
  - @cosmicdrift/kumiko-headless@0.317.0

## 0.316.0

### Patch Changes

- Updated dependencies [aa32979]
  - @cosmicdrift/kumiko-framework@0.316.0
  - @cosmicdrift/kumiko-bundled-features@0.316.0
  - @cosmicdrift/kumiko-headless@0.316.0
  - @cosmicdrift/kumiko-server-runtime@0.316.0

## 0.315.0

### Patch Changes

- Updated dependencies [55b8505]
- Updated dependencies [4cc60bf]
- Updated dependencies [9635e86]
- Updated dependencies [0f2643d]
  - @cosmicdrift/kumiko-bundled-features@0.315.0
  - @cosmicdrift/kumiko-framework@0.315.0
  - @cosmicdrift/kumiko-server-runtime@0.315.0
  - @cosmicdrift/kumiko-headless@0.315.0

## 0.314.0

### Patch Changes

- Updated dependencies [483666f]
- Updated dependencies [22d89ec]
- Updated dependencies [483666f]
- Updated dependencies [c3df63c]
- Updated dependencies [3434a94]
- Updated dependencies [3434a94]
  - @cosmicdrift/kumiko-framework@0.314.0
  - @cosmicdrift/kumiko-bundled-features@0.314.0
  - @cosmicdrift/kumiko-headless@0.314.0
  - @cosmicdrift/kumiko-server-runtime@0.314.0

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
  - @cosmicdrift/kumiko-server-runtime@0.313.0
  - @cosmicdrift/kumiko-headless@0.313.0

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
  - @cosmicdrift/kumiko-server-runtime@0.312.0
  - @cosmicdrift/kumiko-headless@0.312.0

## 0.311.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.311.0
- @cosmicdrift/kumiko-bundled-features@0.311.0
- @cosmicdrift/kumiko-server-runtime@0.311.0
- @cosmicdrift/kumiko-headless@0.311.0

## 0.310.0

### Patch Changes

- Updated dependencies [a2c9e30]
- Updated dependencies [4f36c3f]
  - @cosmicdrift/kumiko-bundled-features@0.310.0
  - @cosmicdrift/kumiko-framework@0.310.0
  - @cosmicdrift/kumiko-server-runtime@0.310.0
  - @cosmicdrift/kumiko-headless@0.310.0

## 0.309.0

### Patch Changes

- a81c5d0: Boot admin seed no longer duplicates the admin when the email blind-index lookup misses (fw#3101)

  <!-- kumiko-changes
  feature: auth-email-password
  type: fix
  title: Boot admin seed no longer duplicates the admin when the email blind-index lookup misses (fw#3101)
  detail: |
    runProdApp and runDevApp used to call the unguarded `seedAdmin`, whose idempotency check is a plain email fetchOne that the query layer rewrites into `(email = $plaintext OR email_bidx = $hmac)` once a blind-index key is configured. Under KMS encryption `email` holds per-row ciphertext, so only the bidx arm can ever match — and it misses whenever a row's `email_bidx` is NULL (written before the key existed, or after a subject-key erase), silently inserting a second admin account for the same email. Both boot paths now call `seedAdminGuarded`, which under KMS decrypt-scans the active users for the email and reuses the oldest matching row instead of duplicating it. `seedAdminGuarded` also now aborts with a named error if a PII KMS is configured but no blind-index key is — that combination makes the lookup blind by construction — and reconciles `emailVerified: true` onto the existing row it resolves through the decrypt-scan branch, matching the existing-row reconcile `seedUser` already does on its own idempotency hit.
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
  - @cosmicdrift/kumiko-server-runtime@0.309.0
  - @cosmicdrift/kumiko-headless@0.309.0

## 0.308.0

### Patch Changes

- 1b64375: `createKumikoServer` can now build its client bundle prod-shaped (splitting, no sourcemap, `NODE_ENV=production`) behind the opt-in `KUMIKO_DEV_PROD_BUNDLES` env var — `bun dev` is unaffected. `defineAppE2eConfig` sets it for the Playwright web server, so E2E now exercises the bundle shape that actually ships instead of a single dev bundle with React's development build, every lazy chunk inlined and a regenerated sourcemap per boot (publicstatus admin: 2.2 MB + 9.2 MB map → 0.87 MB entry; E2E suite −15 % on a 1.5 CPU runner).

  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: Dev server can build prod-shaped client bundles, E2E uses them
  -->

- 685ecc9: `import { z } from "zod"` pulled the whole zod namespace — including all 63 locales and the json-schema module — into every client bundle that imported it (359 KB in a publicstatus admin bundle). All framework packages now use `import * as z from "zod"`, which Bun.build can tree-shake (a probe bundle went from 264 KB to 67 KB). A new Biome rule (`noRestrictedImports` on `packages/*/src/**`) keeps `{ z }` from coming back.

  <!-- kumiko-changes
  feature: framework
  type: fix
  title: zod namespace import lets client bundles tree-shake unused locales
  -->

- Updated dependencies [49e07f5]
- Updated dependencies [ad701ed]
- Updated dependencies [6e5ed00]
- Updated dependencies [6e5ed00]
- Updated dependencies [6e5ed00]
- Updated dependencies [3ae4b82]
- Updated dependencies [9816d20]
- Updated dependencies [6b8b0ed]
- Updated dependencies [6e5ed00]
- Updated dependencies [685ecc9]
  - @cosmicdrift/kumiko-framework@0.308.0
  - @cosmicdrift/kumiko-headless@0.308.0
  - @cosmicdrift/kumiko-bundled-features@0.308.0
  - @cosmicdrift/kumiko-server-runtime@0.308.0

## 0.307.0

### Patch Changes

- a3f00b0: Dev-server boots now use a per-boot BullMQ queue-name prefix (stable per persistent dev DB, random per ephemeral boot) instead of the shared prod default, so parallel dev/e2e servers on the same Redis no longer steal each other's jobs.

  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: Dev-server job queues no longer collide across parallel boots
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
  - @cosmicdrift/kumiko-server-runtime@0.307.0
  - @cosmicdrift/kumiko-framework@0.307.0
  - @cosmicdrift/kumiko-headless@0.307.0

## 0.306.0

### Patch Changes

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
  - @cosmicdrift/kumiko-server-runtime@0.306.0
  - @cosmicdrift/kumiko-headless@0.306.0

## 0.305.0

### Minor Changes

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

### Patch Changes

- Updated dependencies [90c5398]
- Updated dependencies [9de2cde]
- Updated dependencies [05b87d7]
- Updated dependencies [0ee6000]
- Updated dependencies [0567906]
- Updated dependencies [d98d172]
- Updated dependencies [d42d76a]
  - @cosmicdrift/kumiko-framework@0.305.0
  - @cosmicdrift/kumiko-bundled-features@0.305.0
  - @cosmicdrift/kumiko-headless@0.305.0
  - @cosmicdrift/kumiko-server-runtime@0.305.0

## 0.304.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.304.0
- @cosmicdrift/kumiko-bundled-features@0.304.0
- @cosmicdrift/kumiko-server-runtime@0.304.0
- @cosmicdrift/kumiko-headless@0.304.0

## 0.303.0

### Patch Changes

- Updated dependencies [3d28528]
  - @cosmicdrift/kumiko-framework@0.303.0
  - @cosmicdrift/kumiko-bundled-features@0.303.0
  - @cosmicdrift/kumiko-headless@0.303.0
  - @cosmicdrift/kumiko-server-runtime@0.303.0

## 0.302.0

### Patch Changes

- Updated dependencies [deede20]
  - @cosmicdrift/kumiko-framework@0.302.0
  - @cosmicdrift/kumiko-bundled-features@0.302.0
  - @cosmicdrift/kumiko-headless@0.302.0
  - @cosmicdrift/kumiko-server-runtime@0.302.0

## 0.301.0

### Patch Changes

- 5028a6c: Scaffolded bunfig.toml and bunfig.ci.toml no longer contain the inert [test] concurrency key

  bun has no [test] concurrency key and ignores it silently; the scaffold wrote concurrency = 8, which made kumiko-testing bunfig refuse the merge on a freshly scaffolded app. Existing apps can delete the line from their bunfig files; nothing changes at runtime.

  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: Scaffolded bunfig.toml and bunfig.ci.toml no longer contain the inert [test] concurrency key
  -->

- Updated dependencies [cf629d8]
- Updated dependencies [bae6958]
  - @cosmicdrift/kumiko-bundled-features@0.301.0
  - @cosmicdrift/kumiko-framework@0.301.0
  - @cosmicdrift/kumiko-server-runtime@0.301.0
  - @cosmicdrift/kumiko-headless@0.301.0

## 0.300.0

### Patch Changes

- Updated dependencies [2414932]
- Updated dependencies [2414932]
  - @cosmicdrift/kumiko-bundled-features@0.300.0
  - @cosmicdrift/kumiko-framework@0.300.0
  - @cosmicdrift/kumiko-server-runtime@0.300.0
  - @cosmicdrift/kumiko-headless@0.300.0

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

  - @cosmicdrift/kumiko-framework@0.299.0
  - @cosmicdrift/kumiko-bundled-features@0.299.0
  - @cosmicdrift/kumiko-server-runtime@0.299.0
  - @cosmicdrift/kumiko-headless@0.299.0

## 0.298.0

### Minor Changes

- 6735981: createKumikoServer/runDevApp take ExtraRouteDefinition[]; dev hostDispatch gets systemQuery

  <!-- kumiko-changes
  feature: dev-server
  type: breaking
  title: createKumikoServer/runDevApp take ExtraRouteDefinition[]; dev hostDispatch gets systemQuery
  migration: |
    extraRoutes on createKumikoServer/runDevApp changes from (app, deps) => void to readonly ExtraRouteDefinition[] - see the framework core changelog entry for the route-kind/dep breakdown. wire?: (deps: SystemWireDeps) => void | Promise<void> replaces non-route setup previously done inside the old extraRoutes callback. The dev hostDispatch callback now receives a second argument { systemQuery }; a dispatch implementation reading the dev db directly switches to systemQuery.
  -->

### Patch Changes

- Updated dependencies [6735981]
- Updated dependencies [4ae8163]
- Updated dependencies [6735981]
- Updated dependencies [6735981]
- Updated dependencies [6735981]
  - @cosmicdrift/kumiko-bundled-features@0.298.0
  - @cosmicdrift/kumiko-framework@0.298.0
  - @cosmicdrift/kumiko-server-runtime@0.298.0
  - @cosmicdrift/kumiko-headless@0.298.0

## 0.297.0

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.297.0
- @cosmicdrift/kumiko-framework@0.297.0
- @cosmicdrift/kumiko-server-runtime@0.297.0
- @cosmicdrift/kumiko-headless@0.297.0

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
  - @cosmicdrift/kumiko-headless@0.296.0
  - @cosmicdrift/kumiko-server-runtime@0.296.0

## 0.295.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.295.0
- @cosmicdrift/kumiko-bundled-features@0.295.0
- @cosmicdrift/kumiko-server-runtime@0.295.0
- @cosmicdrift/kumiko-headless@0.295.0

## 0.294.1

### Patch Changes

- Updated dependencies [7f6fbc6]
  - @cosmicdrift/kumiko-framework@0.294.1
  - @cosmicdrift/kumiko-bundled-features@0.294.1
  - @cosmicdrift/kumiko-headless@0.294.1
  - @cosmicdrift/kumiko-server-runtime@0.294.1

## 0.294.0

### Patch Changes

- Updated dependencies [ea10c90]
  - @cosmicdrift/kumiko-framework@0.294.0
  - @cosmicdrift/kumiko-bundled-features@0.294.0
  - @cosmicdrift/kumiko-server-runtime@0.294.0
  - @cosmicdrift/kumiko-headless@0.294.0

## 0.293.0

### Patch Changes

- Updated dependencies [7fb8a62]
  - @cosmicdrift/kumiko-framework@0.293.0
  - @cosmicdrift/kumiko-bundled-features@0.293.0
  - @cosmicdrift/kumiko-headless@0.293.0
  - @cosmicdrift/kumiko-server-runtime@0.293.0

## 0.292.0

### Patch Changes

- fbe8ffa: `FILE_STORAGE_PROVIDER` now selects the file provider, not just the boot gate

  `file-foundation`'s `provider` config key declares `env: "FILE_STORAGE_PROVIDER"`, so the generic ENV→app-override bridge (`buildEnvConfigOverrides`) fills it at boot. An app that mounts `composeFileStack({ providers: [...] })` and sets `FILE_STORAGE_PROVIDER=s3-env` gets that provider without replacing `createConfigResolver` — the workaround three apps had copied, each of which also had to re-wire the envelope cipher for `encrypted: true` keys or lose decryption silently.

  The cascade is unchanged: the ENV value sits on the app-override rung, so a tenant row written via `config:write:set` still overrides it.

  `FILE_STORAGE_PROVIDER` carries a second meaning — `validateBoot` requires its presence once file/image fields are in use, and `runDevApp` sets it to `"configured"` when `options.files` already wires a provider. That placeholder names no plugin, so `createFileProviderForTenant` treats it like an unset key and raises its usual "no provider selected" error instead of looking up a provider called `configured`. Both strings are now the exported constants `FILE_STORAGE_PROVIDER_ENV` and `FILE_STORAGE_PROVIDER_BOOT_SENTINEL`.

  Not breaking, but check your value before upgrading: an app on the framework's default resolver whose `FILE_STORAGE_PROVIDER` is neither a registered provider name nor the sentinel now fails with `provider "<value>" not registered` where it previously failed with `no provider selected` — an error either way, but a different one. Apps that pass their own `configResolver` never reach the bridge and are unaffected. A second consequence: `config:query:readiness` resolves the same key, so for a tenant without a row the ENV-selected provider's required keys now count as required where nothing counted before.

  <!-- kumiko-changes
  feature: file-foundation
  type: improvement
  title: FILE_STORAGE_PROVIDER selects the file provider, not just the boot gate
  detail: The `provider` config key declares `env: "FILE_STORAGE_PROVIDER"`, so the ENV→app-override bridge selects the provider at boot without an app-side `createConfigResolver` rebuild. Tenant rows still override the ENV value (cascade unchanged). The boot-gate placeholder `"configured"` that `runDevApp` writes names no plugin, so `createFileProviderForTenant` treats it as unset and raises "no provider selected"; both strings are exported as `FILE_STORAGE_PROVIDER_ENV` / `FILE_STORAGE_PROVIDER_BOOT_SENTINEL`.
  migration: Apps on the framework's default config resolver: make sure `FILE_STORAGE_PROVIDER` holds a registered provider name (`inmemory`, `s3`, `s3-env`) — it is now the provider selection, not only a presence check. Apps that pass their own `configResolver` are unaffected and can drop their hand-rolled `file-foundation:config:provider` app-override.
  -->

- Updated dependencies [787c572]
- Updated dependencies [fbe8ffa]
- Updated dependencies [7b5ac24]
- Updated dependencies [6d53c10]
  - @cosmicdrift/kumiko-bundled-features@0.292.0
  - @cosmicdrift/kumiko-framework@0.292.0
  - @cosmicdrift/kumiko-server-runtime@0.292.0
  - @cosmicdrift/kumiko-headless@0.292.0

## 0.291.0

### Minor Changes

- 32a1ce3: runProdApp, runDevApp and runWorkerApp forward validateBootOptions to validateBoot (fw#3080)

  All three run-app entrypoints called `validateBoot(features)` without options, so only `createApp` could pass a `navAllowlist` or `warnOnUniqueAccessRoles` through. An app could declare the option, test it against `validateBoot` directly and see green — while the process it actually boots never received it. The three option types now carry an optional `validateBootOptions`, passed straight through in the same shape `createApp` already uses. `ValidateBootOptions` is exported from `@cosmicdrift/kumiko-framework/engine` so consumers can type the value. Omitting it leaves boot behaviour unchanged.

  <!-- kumiko-changes
  feature: server-runtime
  type: fix
  title: runProdApp, runDevApp and runWorkerApp forward validateBootOptions to validateBoot (fw#3080)
  -->

### Patch Changes

- c061ac9: renderWriteHandlerTypes emits the WriteHandlerQn union in stable order

  `renderWriteHandlerTypes` now sorts `handlerQns` before rendering, like its sibling renderers in the same file. The dev-server passes registration order (`collectWriteHandlerQns`) while the CLI/build path passes manifest order, so the same feature set produced a differently ordered `WriteHandlerQn` union in `.kumiko/define.ts` and `.kumiko/types.generated.d.ts` depending on which one ran last. Consumer apps that commit those generated files no longer get order-only diffs after a local `bun dev`.

  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: renderWriteHandlerTypes emits the WriteHandlerQn union in stable order
  -->

- Updated dependencies [1ae48cb]
- Updated dependencies [0fa2da2]
- Updated dependencies [ef54b65]
- Updated dependencies [d47adef]
- Updated dependencies [ca8d3e3]
- Updated dependencies [53e20f4]
- Updated dependencies [67a4227]
- Updated dependencies [0621367]
- Updated dependencies [0fd6bb5]
- Updated dependencies [9331ec5]
- Updated dependencies [229298b]
- Updated dependencies [32a1ce3]
  - @cosmicdrift/kumiko-bundled-features@0.291.0
  - @cosmicdrift/kumiko-framework@0.291.0
  - @cosmicdrift/kumiko-server-runtime@0.291.0
  - @cosmicdrift/kumiko-headless@0.291.0

## 0.290.0

### Patch Changes

- Updated dependencies [878d8b2]
- Updated dependencies [9da6b5f]
- Updated dependencies [fe23245]
  - @cosmicdrift/kumiko-framework@0.290.0
  - @cosmicdrift/kumiko-bundled-features@0.290.0
  - @cosmicdrift/kumiko-headless@0.290.0
  - @cosmicdrift/kumiko-server-runtime@0.290.0

## 0.289.0

### Minor Changes

- a200a5c: runDevApp gains resolvePageHead for dev/e2e parity with runProdApp

  RunDevAppOptions/CreateKumikoServerOptions gain resolvePageHead, same PageHeadResolver signature as RunProdAppOptions. Applied to every templated HTML response (default single-entry shell and a host-dispatched "html" entry) via the shared @cosmicdrift/kumiko-headless/apex resolveAndInjectPageHead — same 300ms timeout, same error/null/timeout-falls-back-to-unchanged-200-shell semantics as prod (kumiko-framework#3026). The dev-only static-html hostDispatch kind (raw file passthrough, no bundle/schema injection either) is unaffected. No behavior change for apps that don't set resolvePageHead.

  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: runDevApp gains resolvePageHead for dev/e2e parity with runProdApp
  -->

### Patch Changes

- Updated dependencies [dea8ea0]
- Updated dependencies [78f9c42]
- Updated dependencies [efac5bb]
- Updated dependencies [20853fa]
- Updated dependencies [1e5a8e0]
- Updated dependencies [f01015e]
- Updated dependencies [a84d3cb]
- Updated dependencies [dea8ea0]
- Updated dependencies [2e868a7]
- Updated dependencies [253ade3]
- Updated dependencies [a200a5c]
- Updated dependencies [a200a5c]
- Updated dependencies [f01015e]
  - @cosmicdrift/kumiko-bundled-features@0.289.0
  - @cosmicdrift/kumiko-framework@0.289.0
  - @cosmicdrift/kumiko-headless@0.289.0
  - @cosmicdrift/kumiko-server-runtime@0.289.0

## 0.288.0

### Patch Changes

- Updated dependencies [70cac5a]
  - @cosmicdrift/kumiko-bundled-features@0.288.0
  - @cosmicdrift/kumiko-server-runtime@0.288.0
  - @cosmicdrift/kumiko-framework@0.288.0

## 0.287.0

### Patch Changes

- Updated dependencies [7a60311]
- Updated dependencies [3489874]
- Updated dependencies [76f2631]
- Updated dependencies [89ba55f]
- Updated dependencies [89ba55f]
- Updated dependencies [3ce01df]
  - @cosmicdrift/kumiko-bundled-features@0.287.0
  - @cosmicdrift/kumiko-framework@0.287.0
  - @cosmicdrift/kumiko-server-runtime@0.287.0

## 0.286.0

### Patch Changes

- Updated dependencies [fb24ada]
- Updated dependencies [1f7ab5d]
  - @cosmicdrift/kumiko-bundled-features@0.286.0
  - @cosmicdrift/kumiko-server-runtime@0.286.0
  - @cosmicdrift/kumiko-framework@0.286.0

## 0.285.2

### Patch Changes

- Updated dependencies [9c28242]
  - @cosmicdrift/kumiko-framework@0.285.2
  - @cosmicdrift/kumiko-bundled-features@0.285.2
  - @cosmicdrift/kumiko-server-runtime@0.285.2

## 0.285.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.285.1
- @cosmicdrift/kumiko-bundled-features@0.285.1
- @cosmicdrift/kumiko-server-runtime@0.285.1

## 0.285.0

### Patch Changes

- Updated dependencies [8ee38b3]
  - @cosmicdrift/kumiko-framework@0.285.0
  - @cosmicdrift/kumiko-bundled-features@0.285.0
  - @cosmicdrift/kumiko-server-runtime@0.285.0

## 0.284.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.284.0
- @cosmicdrift/kumiko-bundled-features@0.284.0
- @cosmicdrift/kumiko-server-runtime@0.284.0

## 0.283.0

### Patch Changes

- Updated dependencies [45f7641]
  - @cosmicdrift/kumiko-framework@0.283.0
  - @cosmicdrift/kumiko-bundled-features@0.283.0
  - @cosmicdrift/kumiko-server-runtime@0.283.0

## 0.282.0

### Patch Changes

- Updated dependencies [a56b257]
  - @cosmicdrift/kumiko-bundled-features@0.282.0
  - @cosmicdrift/kumiko-server-runtime@0.282.0
  - @cosmicdrift/kumiko-framework@0.282.0

## 0.281.0

### Patch Changes

- Updated dependencies [8de23a7]
- Updated dependencies [7ae9256]
- Updated dependencies [7bf2e5e]
- Updated dependencies [f1dc700]
  - @cosmicdrift/kumiko-framework@0.281.0
  - @cosmicdrift/kumiko-bundled-features@0.281.0
  - @cosmicdrift/kumiko-server-runtime@0.281.0

## 0.280.0

### Patch Changes

- Updated dependencies [fae19a6]
  - @cosmicdrift/kumiko-framework@0.280.0
  - @cosmicdrift/kumiko-bundled-features@0.280.0
  - @cosmicdrift/kumiko-server-runtime@0.280.0

## 0.279.0

### Patch Changes

- Updated dependencies [e55f357]
  - @cosmicdrift/kumiko-framework@0.279.0
  - @cosmicdrift/kumiko-bundled-features@0.279.0
  - @cosmicdrift/kumiko-server-runtime@0.279.0

## 0.278.0

### Patch Changes

- Updated dependencies [17dcac1]
- Updated dependencies [17dcac1]
- Updated dependencies [3e1eb25]
- Updated dependencies [17dcac1]
- Updated dependencies [17dcac1]
  - @cosmicdrift/kumiko-bundled-features@0.278.0
  - @cosmicdrift/kumiko-framework@0.278.0
  - @cosmicdrift/kumiko-server-runtime@0.278.0

## 0.277.0

### Patch Changes

- Updated dependencies [411e80b]
  - @cosmicdrift/kumiko-framework@0.277.0
  - @cosmicdrift/kumiko-bundled-features@0.277.0
  - @cosmicdrift/kumiko-server-runtime@0.277.0

## 0.276.0

### Patch Changes

- Updated dependencies [e2312ee]
  - @cosmicdrift/kumiko-framework@0.276.0
  - @cosmicdrift/kumiko-bundled-features@0.276.0
  - @cosmicdrift/kumiko-server-runtime@0.276.0

## 0.275.0

### Patch Changes

- Updated dependencies [2cb61dd]
- Updated dependencies [9d9a462]
  - @cosmicdrift/kumiko-framework@0.275.0
  - @cosmicdrift/kumiko-bundled-features@0.275.0
  - @cosmicdrift/kumiko-server-runtime@0.275.0

## 0.274.0

### Patch Changes

- Updated dependencies [47070b6]
- Updated dependencies [282072a]
  - @cosmicdrift/kumiko-framework@0.274.0
  - @cosmicdrift/kumiko-bundled-features@0.274.0
  - @cosmicdrift/kumiko-server-runtime@0.274.0

## 0.273.0

### Patch Changes

- Updated dependencies [e9d3944]
- Updated dependencies [01c9133]
  - @cosmicdrift/kumiko-framework@0.273.0
  - @cosmicdrift/kumiko-bundled-features@0.273.0
  - @cosmicdrift/kumiko-server-runtime@0.273.0

## 0.272.0

### Patch Changes

- Updated dependencies [147fb82]
- Updated dependencies [6c55fa2]
- Updated dependencies [94812d3]
- Updated dependencies [7bf4309]
  - @cosmicdrift/kumiko-framework@0.272.0
  - @cosmicdrift/kumiko-bundled-features@0.272.0
  - @cosmicdrift/kumiko-server-runtime@0.272.0

## 0.271.0

### Patch Changes

- Updated dependencies [94b9d44]
- Updated dependencies [c704c75]
- Updated dependencies [60ed7ed]
- Updated dependencies [c704c75]
- Updated dependencies [5f8be0d]
  - @cosmicdrift/kumiko-framework@0.271.0
  - @cosmicdrift/kumiko-bundled-features@0.271.0
  - @cosmicdrift/kumiko-server-runtime@0.271.0

## 0.270.0

### Minor Changes

- dba0a60: `openToAll: true` is removed from `OpenToAllAccessRule` — every `openToAll` grant now requires `{ reason: string }`. `isOpenToAllGranted` denies a bare `true` reaching it from an untyped source (pattern JSON, Designer) the same way it already denied a malformed object. The boot validator rejects an untyped `openToAll: true` access declaration with an error pointing at `{ reason }`. The pattern-library Designer access field is now a required text input on `access.openToAll.reason` instead of a boolean toggle. `build-config-feature-schema.ts` synthesizes `{ openToAll: { reason: "..." } }` (instead of `{ openToAll: true }`) for a config key whose roles include `"all"`. `boot-validator/nav.ts` and `renderer-web/app/create-app.tsx` switched from `"openToAll" in access` to `isOpenToAllGranted(access)`. The feature-AST extractor now also extracts `escapeHatch: { reason }` on write/query handlers and on `r.hook` options.

  New codemod `scripts/codemod/migrate-open-to-all.ts` rewrites `openToAll: true` to `openToAll: { reason }` in test files and reports every non-test site for a manual reason.

### Patch Changes

- Updated dependencies [dba0a60]
  - @cosmicdrift/kumiko-framework@0.270.0
  - @cosmicdrift/kumiko-bundled-features@0.270.0
  - @cosmicdrift/kumiko-server-runtime@0.270.0

## 0.269.2

### Patch Changes

- Updated dependencies [3d58c23]
  - @cosmicdrift/kumiko-framework@0.269.2
  - @cosmicdrift/kumiko-bundled-features@0.269.2
  - @cosmicdrift/kumiko-server-runtime@0.269.2

## 0.269.1

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.269.1
- @cosmicdrift/kumiko-server-runtime@0.269.1
- @cosmicdrift/kumiko-framework@0.269.1

## 0.269.0

### Patch Changes

- Updated dependencies [ec9aaca]
- Updated dependencies [8412e09]
  - @cosmicdrift/kumiko-framework@0.269.0
  - @cosmicdrift/kumiko-bundled-features@0.269.0
  - @cosmicdrift/kumiko-server-runtime@0.269.0

## 0.268.0

### Patch Changes

- Updated dependencies [b16457a]
  - @cosmicdrift/kumiko-framework@0.268.0
  - @cosmicdrift/kumiko-bundled-features@0.268.0
  - @cosmicdrift/kumiko-server-runtime@0.268.0

## 0.267.0

### Patch Changes

- Updated dependencies [e87ab51]
  - @cosmicdrift/kumiko-framework@0.267.0
  - @cosmicdrift/kumiko-bundled-features@0.267.0
  - @cosmicdrift/kumiko-server-runtime@0.267.0

## 0.266.0

### Patch Changes

- Updated dependencies [4d36b68]
  - @cosmicdrift/kumiko-framework@0.266.0
  - @cosmicdrift/kumiko-bundled-features@0.266.0
  - @cosmicdrift/kumiko-server-runtime@0.266.0

## 0.265.0

### Patch Changes

- Updated dependencies [371a263]
  - @cosmicdrift/kumiko-framework@0.265.0
  - @cosmicdrift/kumiko-bundled-features@0.265.0
  - @cosmicdrift/kumiko-server-runtime@0.265.0

## 0.264.1

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.264.1
- @cosmicdrift/kumiko-server-runtime@0.264.1
- @cosmicdrift/kumiko-framework@0.264.1

## 0.264.0

### Patch Changes

- Updated dependencies [d0184f7]
  - @cosmicdrift/kumiko-framework@0.264.0
  - @cosmicdrift/kumiko-bundled-features@0.264.0
  - @cosmicdrift/kumiko-server-runtime@0.264.0

## 0.263.0

### Patch Changes

- Updated dependencies [cd255ca]
- Updated dependencies [f6732fa]
  - @cosmicdrift/kumiko-framework@0.263.0
  - @cosmicdrift/kumiko-bundled-features@0.263.0
  - @cosmicdrift/kumiko-server-runtime@0.263.0

## 0.262.0

### Patch Changes

- Updated dependencies [6fbede9]
  - @cosmicdrift/kumiko-framework@0.262.0
  - @cosmicdrift/kumiko-bundled-features@0.262.0
  - @cosmicdrift/kumiko-server-runtime@0.262.0

## 0.261.0

### Patch Changes

- Updated dependencies [5139a3f]
  - @cosmicdrift/kumiko-framework@0.261.0
  - @cosmicdrift/kumiko-bundled-features@0.261.0
  - @cosmicdrift/kumiko-server-runtime@0.261.0

## 0.260.0

### Patch Changes

- Updated dependencies [71b9c4b]
  - @cosmicdrift/kumiko-bundled-features@0.260.0
  - @cosmicdrift/kumiko-framework@0.260.0
  - @cosmicdrift/kumiko-server-runtime@0.260.0

## 0.259.0

### Patch Changes

- Updated dependencies [20dc41a]
  - @cosmicdrift/kumiko-framework@0.259.0
  - @cosmicdrift/kumiko-bundled-features@0.259.0
  - @cosmicdrift/kumiko-server-runtime@0.259.0

## 0.258.1

### Patch Changes

- 3c6c428: Declare the personal stance on the remaining non-test createTextField call sites (kumiko-framework#2810).
- Updated dependencies [b555e6c]
- Updated dependencies [3c6c428]
  - @cosmicdrift/kumiko-bundled-features@0.258.1
  - @cosmicdrift/kumiko-framework@0.258.1
  - @cosmicdrift/kumiko-server-runtime@0.258.1

## 0.258.0

### Patch Changes

- Updated dependencies [f2e57b4]
- Updated dependencies [c1b53a3]
- Updated dependencies [27166cb]
  - @cosmicdrift/kumiko-framework@0.258.0
  - @cosmicdrift/kumiko-bundled-features@0.258.0
  - @cosmicdrift/kumiko-server-runtime@0.258.0

## 0.257.0

### Patch Changes

- Updated dependencies [04794a7]
  - @cosmicdrift/kumiko-bundled-features@0.257.0
  - @cosmicdrift/kumiko-server-runtime@0.257.0
  - @cosmicdrift/kumiko-framework@0.257.0

## 0.256.0

### Patch Changes

- Updated dependencies [586d707]
  - @cosmicdrift/kumiko-framework@0.256.0
  - @cosmicdrift/kumiko-bundled-features@0.256.0
  - @cosmicdrift/kumiko-server-runtime@0.256.0

## 0.255.2

### Patch Changes

- Updated dependencies [2ec3f41]
  - @cosmicdrift/kumiko-bundled-features@0.255.2
  - @cosmicdrift/kumiko-server-runtime@0.255.2
  - @cosmicdrift/kumiko-framework@0.255.2

## 0.255.1

### Patch Changes

- Updated dependencies [5b04527]
  - @cosmicdrift/kumiko-framework@0.255.1
  - @cosmicdrift/kumiko-bundled-features@0.255.1
  - @cosmicdrift/kumiko-server-runtime@0.255.1

## 0.255.0

### Patch Changes

- Updated dependencies [88530a2]
- Updated dependencies [0374846]
- Updated dependencies [1212eeb]
- Updated dependencies [7003472]
  - @cosmicdrift/kumiko-framework@0.255.0
  - @cosmicdrift/kumiko-bundled-features@0.255.0
  - @cosmicdrift/kumiko-server-runtime@0.255.0

## 0.254.0

### Patch Changes

- Updated dependencies [9b74bc9]
- Updated dependencies [a8f109b]
  - @cosmicdrift/kumiko-framework@0.254.0
  - @cosmicdrift/kumiko-bundled-features@0.254.0
  - @cosmicdrift/kumiko-server-runtime@0.254.0

## 0.253.0

### Patch Changes

- Updated dependencies [e626ea3]
  - @cosmicdrift/kumiko-bundled-features@0.253.0
  - @cosmicdrift/kumiko-server-runtime@0.253.0
  - @cosmicdrift/kumiko-framework@0.253.0

## 0.252.1

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.252.1
- @cosmicdrift/kumiko-server-runtime@0.252.1
- @cosmicdrift/kumiko-framework@0.252.1

## 0.252.0

### Patch Changes

- Updated dependencies [f0a494a]
  - @cosmicdrift/kumiko-bundled-features@0.252.0
  - @cosmicdrift/kumiko-server-runtime@0.252.0
  - @cosmicdrift/kumiko-framework@0.252.0

## 0.251.0

### Patch Changes

- Updated dependencies [55691fd]
- Updated dependencies [28ad1f3]
  - @cosmicdrift/kumiko-framework@0.251.0
  - @cosmicdrift/kumiko-bundled-features@0.251.0
  - @cosmicdrift/kumiko-server-runtime@0.251.0

## 0.250.0

### Patch Changes

- Updated dependencies [86e18dd]
- Updated dependencies [a4a25ee]
- Updated dependencies [e349f03]
- Updated dependencies [0be08d9]
- Updated dependencies [a8955dd]
- Updated dependencies [d9f9337]
- Updated dependencies [efe22b1]
- Updated dependencies [5c1c606]
  - @cosmicdrift/kumiko-framework@0.250.0
  - @cosmicdrift/kumiko-bundled-features@0.250.0
  - @cosmicdrift/kumiko-server-runtime@0.250.0

## 0.249.0

### Patch Changes

- 14fb8a2: Fix `runCodegen` (and thus `kumiko-build`) deleting an already-generated `WriteHandlerQn` union / `TypedDispatcher` block from `.kumiko/` when no `feature-manifest.json` is present; the block is now preserved as-is with a warning instead of being silently dropped.
- Updated dependencies [812795d]
- Updated dependencies [f268c17]
  - @cosmicdrift/kumiko-framework@0.249.0
  - @cosmicdrift/kumiko-bundled-features@0.249.0
  - @cosmicdrift/kumiko-server-runtime@0.249.0

## 0.248.0

### Patch Changes

- Updated dependencies [109ff0d]
  - @cosmicdrift/kumiko-framework@0.248.0
  - @cosmicdrift/kumiko-bundled-features@0.248.0
  - @cosmicdrift/kumiko-server-runtime@0.248.0

## 0.247.0

### Patch Changes

- Updated dependencies [25cbdd2]
- Updated dependencies [f9f5608]
  - @cosmicdrift/kumiko-framework@0.247.0
  - @cosmicdrift/kumiko-bundled-features@0.247.0
  - @cosmicdrift/kumiko-server-runtime@0.247.0

## 0.246.0

### Patch Changes

- Updated dependencies [b4d5b20]
- Updated dependencies [f2c9178]
- Updated dependencies [137191d]
  - @cosmicdrift/kumiko-framework@0.246.0
  - @cosmicdrift/kumiko-bundled-features@0.246.0
  - @cosmicdrift/kumiko-server-runtime@0.246.0

## 0.245.0

### Patch Changes

- Updated dependencies [3359dae]
- Updated dependencies [d669ad6]
  - @cosmicdrift/kumiko-framework@0.245.0
  - @cosmicdrift/kumiko-bundled-features@0.245.0
  - @cosmicdrift/kumiko-server-runtime@0.245.0

## 0.244.0

### Patch Changes

- Updated dependencies [2cb949e]
- Updated dependencies [9179815]
- Updated dependencies [dc4e6a2]
  - @cosmicdrift/kumiko-framework@0.244.0
  - @cosmicdrift/kumiko-bundled-features@0.244.0
  - @cosmicdrift/kumiko-server-runtime@0.244.0

## 0.243.4

### Patch Changes

- 8c7b961: Fix `createKumikoServer` 404ing on static assets under `public/` (e.g. `/marketing/hero.png`). The dev-server's SPA catch-all only handled dot-less paths, so any dotted request that wasn't the client bundle fell straight through to the API stack and 404ed — this worked in prod (`buildStaticFallback`'s disk lookup) but not dev.

  Dotted GET/HEAD requests outside `/api/` and `/sse` now try the Hono app first (an `r.httpRoute` can still own a dotted path), then fall back to a file under `<cwd>/public/`, then the router-miss 404 — mirroring the SPA branch's Hono-first order. The path is decoded and resolved against `publicDir` with a containment check (blocks both literal `..` and the `%2e%2e%2f` encoded-slash vector, which `new URL()` doesn't normalize on its own), plus a `realpath`-based check after the read so a symlink inside `public/` can't point outside it.

  - @cosmicdrift/kumiko-bundled-features@0.243.4
  - @cosmicdrift/kumiko-server-runtime@0.243.4
  - @cosmicdrift/kumiko-framework@0.243.4

## 0.243.3

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.243.3
- @cosmicdrift/kumiko-server-runtime@0.243.3
- @cosmicdrift/kumiko-framework@0.243.3

## 0.243.2

### Patch Changes

- Updated dependencies [3667747]
  - @cosmicdrift/kumiko-bundled-features@0.243.2
  - @cosmicdrift/kumiko-server-runtime@0.243.2
  - @cosmicdrift/kumiko-framework@0.243.2

## 0.243.1

### Patch Changes

- Updated dependencies [006119f]
  - @cosmicdrift/kumiko-bundled-features@0.243.1
  - @cosmicdrift/kumiko-server-runtime@0.243.1
  - @cosmicdrift/kumiko-framework@0.243.1

## 0.243.0

### Patch Changes

- Updated dependencies [349d763]
  - @cosmicdrift/kumiko-framework@0.243.0
  - @cosmicdrift/kumiko-bundled-features@0.243.0
  - @cosmicdrift/kumiko-server-runtime@0.243.0

## 0.242.0

### Patch Changes

- Updated dependencies [efd5891]
  - @cosmicdrift/kumiko-framework@0.242.0
  - @cosmicdrift/kumiko-bundled-features@0.242.0
  - @cosmicdrift/kumiko-server-runtime@0.242.0

## 0.241.0

### Patch Changes

- Updated dependencies [33059e9]
- Updated dependencies [43b41b5]
- Updated dependencies [8289b69]
- Updated dependencies [408729d]
- Updated dependencies [b68e9e7]
- Updated dependencies [8d6abd4]
  - @cosmicdrift/kumiko-bundled-features@0.241.0
  - @cosmicdrift/kumiko-framework@0.241.0
  - @cosmicdrift/kumiko-server-runtime@0.241.0

## 0.240.0

### Patch Changes

- Updated dependencies [db53bbc]
- Updated dependencies [ca82938]
- Updated dependencies [0823b37]
  - @cosmicdrift/kumiko-framework@0.240.0
  - @cosmicdrift/kumiko-bundled-features@0.240.0
  - @cosmicdrift/kumiko-server-runtime@0.240.0

## 0.239.0

### Patch Changes

- Updated dependencies [2fbab3d]
  - @cosmicdrift/kumiko-framework@0.239.0
  - @cosmicdrift/kumiko-bundled-features@0.239.0
  - @cosmicdrift/kumiko-server-runtime@0.239.0

## 0.238.0

### Patch Changes

- Updated dependencies [8206493]
  - @cosmicdrift/kumiko-framework@0.238.0
  - @cosmicdrift/kumiko-bundled-features@0.238.0
  - @cosmicdrift/kumiko-server-runtime@0.238.0

## 0.237.2

### Patch Changes

- Updated dependencies [562b11f]
  - @cosmicdrift/kumiko-bundled-features@0.237.2
  - @cosmicdrift/kumiko-server-runtime@0.237.2
  - @cosmicdrift/kumiko-framework@0.237.2

## 0.237.1

### Patch Changes

- Updated dependencies [da3aed4]
  - @cosmicdrift/kumiko-framework@0.237.1
  - @cosmicdrift/kumiko-bundled-features@0.237.1
  - @cosmicdrift/kumiko-server-runtime@0.237.1

## 0.237.0

### Patch Changes

- Updated dependencies [0f399c2]
- Updated dependencies [1dca3bc]
- Updated dependencies [9b2eae0]
  - @cosmicdrift/kumiko-framework@0.237.0
  - @cosmicdrift/kumiko-bundled-features@0.237.0
  - @cosmicdrift/kumiko-server-runtime@0.237.0

## 0.236.1

### Patch Changes

- Updated dependencies [825acb8]
  - @cosmicdrift/kumiko-framework@0.236.1
  - @cosmicdrift/kumiko-server-runtime@0.236.1
  - @cosmicdrift/kumiko-bundled-features@0.236.1

## 0.236.0

### Patch Changes

- Updated dependencies [ccad32d]
- Updated dependencies [69529cd]
- Updated dependencies [1c330c2]
- Updated dependencies [e668a62]
  - @cosmicdrift/kumiko-framework@0.236.0
  - @cosmicdrift/kumiko-bundled-features@0.236.0
  - @cosmicdrift/kumiko-server-runtime@0.236.0

## 0.235.4

### Patch Changes

- Updated dependencies [c5a5dd4]
- Updated dependencies [41ef079]
  - @cosmicdrift/kumiko-framework@0.235.4
  - @cosmicdrift/kumiko-bundled-features@0.235.4
  - @cosmicdrift/kumiko-server-runtime@0.235.4

## 0.235.3

### Patch Changes

- Updated dependencies [fa9a541]
  - @cosmicdrift/kumiko-framework@0.235.3
  - @cosmicdrift/kumiko-bundled-features@0.235.3
  - @cosmicdrift/kumiko-server-runtime@0.235.3

## 0.235.2

### Patch Changes

- Updated dependencies [1ce74b3]
  - @cosmicdrift/kumiko-framework@0.235.2
  - @cosmicdrift/kumiko-bundled-features@0.235.2
  - @cosmicdrift/kumiko-server-runtime@0.235.2

## 0.235.1

### Patch Changes

- Updated dependencies [4c83a80]
- Updated dependencies [c3f1b2a]
  - @cosmicdrift/kumiko-framework@0.235.1
  - @cosmicdrift/kumiko-bundled-features@0.235.1
  - @cosmicdrift/kumiko-server-runtime@0.235.1

## 0.235.0

### Patch Changes

- Updated dependencies [9dc8d1c]
- Updated dependencies [38d7ffc]
- Updated dependencies [5882fb3]
  - @cosmicdrift/kumiko-framework@0.235.0
  - @cosmicdrift/kumiko-bundled-features@0.235.0
  - @cosmicdrift/kumiko-server-runtime@0.235.0

## 0.234.0

### Patch Changes

- Updated dependencies [40a8143]
  - @cosmicdrift/kumiko-framework@0.234.0
  - @cosmicdrift/kumiko-bundled-features@0.234.0
  - @cosmicdrift/kumiko-server-runtime@0.234.0

## 0.233.0

### Patch Changes

- Updated dependencies [4b83147]
- Updated dependencies [dd6cf49]
  - @cosmicdrift/kumiko-bundled-features@0.233.0
  - @cosmicdrift/kumiko-server-runtime@0.233.0
  - @cosmicdrift/kumiko-framework@0.233.0

## 0.232.0

### Patch Changes

- 5dd1cc1: Fix `startDevJobRunners` (dev-server boot) never calling `attachDispatcher()` on its per-lane job runners, so `ctx.write`/`ctx.queryAs` inside any dev-run job threw "dispatcher attached — call attachDispatcher() first" on their first call. Production entrypoints were unaffected — they already wire this automatically.
- Updated dependencies [5dd1cc1]
- Updated dependencies [aeac06f]
- Updated dependencies [05bdf93]
- Updated dependencies [03a8df0]
  - @cosmicdrift/kumiko-server-runtime@0.232.0
  - @cosmicdrift/kumiko-framework@0.232.0
  - @cosmicdrift/kumiko-bundled-features@0.232.0

## 0.231.0

### Patch Changes

- Updated dependencies [404d143]
- Updated dependencies [5d4c21e]
- Updated dependencies [4f4bc49]
  - @cosmicdrift/kumiko-framework@0.231.0
  - @cosmicdrift/kumiko-bundled-features@0.231.0
  - @cosmicdrift/kumiko-server-runtime@0.231.0

## 0.230.0

### Patch Changes

- Updated dependencies [b56b01e]
  - @cosmicdrift/kumiko-bundled-features@0.230.0
  - @cosmicdrift/kumiko-server-runtime@0.230.0
  - @cosmicdrift/kumiko-framework@0.230.0

## 0.229.1

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.229.1
- @cosmicdrift/kumiko-server-runtime@0.229.1
- @cosmicdrift/kumiko-framework@0.229.1

## 0.229.0

### Patch Changes

- Updated dependencies [ebadd51]
  - @cosmicdrift/kumiko-framework@0.229.0
  - @cosmicdrift/kumiko-bundled-features@0.229.0
  - @cosmicdrift/kumiko-server-runtime@0.229.0

## 0.228.0

### Patch Changes

- Updated dependencies [8685ef8]
  - @cosmicdrift/kumiko-bundled-features@0.228.0
  - @cosmicdrift/kumiko-server-runtime@0.228.0
  - @cosmicdrift/kumiko-framework@0.228.0

## 0.227.0

### Patch Changes

- Updated dependencies [8c718c0]
- Updated dependencies [5f157b6]
  - @cosmicdrift/kumiko-bundled-features@0.227.0
  - @cosmicdrift/kumiko-framework@0.227.0
  - @cosmicdrift/kumiko-server-runtime@0.227.0

## 0.226.0

### Patch Changes

- Updated dependencies [211ff70]
- Updated dependencies [db616cb]
- Updated dependencies [2e8cf67]
- Updated dependencies [bcac6f3]
- Updated dependencies [c4ed490]
  - @cosmicdrift/kumiko-framework@0.226.0
  - @cosmicdrift/kumiko-bundled-features@0.226.0
  - @cosmicdrift/kumiko-server-runtime@0.226.0

## 0.225.0

### Patch Changes

- Updated dependencies [aa1a1a7]
- Updated dependencies [aa1a1a7]
- Updated dependencies [5185710]
- Updated dependencies [d63b2e8]
  - @cosmicdrift/kumiko-framework@0.225.0
  - @cosmicdrift/kumiko-bundled-features@0.225.0
  - @cosmicdrift/kumiko-server-runtime@0.225.0

## 0.224.2

### Patch Changes

- Updated dependencies [415ff22]
  - @cosmicdrift/kumiko-framework@0.224.2
  - @cosmicdrift/kumiko-bundled-features@0.224.2
  - @cosmicdrift/kumiko-server-runtime@0.224.2

## 0.224.1

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.224.1
- @cosmicdrift/kumiko-server-runtime@0.224.1
- @cosmicdrift/kumiko-framework@0.224.1

## 0.224.0

### Patch Changes

- Updated dependencies [a65fe24]
  - @cosmicdrift/kumiko-bundled-features@0.224.0
  - @cosmicdrift/kumiko-server-runtime@0.224.0
  - @cosmicdrift/kumiko-framework@0.224.0

## 0.223.0

### Patch Changes

- Updated dependencies [c4d07f5]
  - @cosmicdrift/kumiko-framework@0.223.0
  - @cosmicdrift/kumiko-bundled-features@0.223.0
  - @cosmicdrift/kumiko-server-runtime@0.223.0

## 0.222.0

### Patch Changes

- Updated dependencies [6a13c64]
- Updated dependencies [8edfaa0]
- Updated dependencies [b00604c]
- Updated dependencies [d3ec5e0]
- Updated dependencies [afceecd]
  - @cosmicdrift/kumiko-framework@0.222.0
  - @cosmicdrift/kumiko-bundled-features@0.222.0
  - @cosmicdrift/kumiko-server-runtime@0.222.0

## 0.221.0

### Patch Changes

- 1656ff9: Scaffold templates pin bun-types ^1.4.0 and Dockerfile BUN_VERSION=1.4.0 so generated apps pick up the Bun 1.4 toolchain on the next publish.
- 1656ff9: Security review batch: prototype-safe role ranks, prod KMS fail-closed scaffolding, payload-tenant occupancy latch, invite-accept reserved-role writeFailure, and related contract docs.
- fab31bf: Fix tryHonoFirst masking a matched route's own deliberate 404 (e.g. default-deny reads) as the SPA shell with status 200. buildServer's `app.notFound()` now marks genuine router-misses with an internal-only header that tryHonoFirst — and every passthrough that bypasses it — uses to tell the two cases apart; the marker never reaches a client.

  Closes #2435

- Updated dependencies [1656ff9]
- Updated dependencies [fab31bf]
  - @cosmicdrift/kumiko-framework@0.221.0
  - @cosmicdrift/kumiko-bundled-features@0.221.0
  - @cosmicdrift/kumiko-server-runtime@0.221.0

## 0.220.1

### Patch Changes

- Updated dependencies [45abad1]
  - @cosmicdrift/kumiko-bundled-features@0.220.1
  - @cosmicdrift/kumiko-server-runtime@0.220.1
  - @cosmicdrift/kumiko-framework@0.220.1

## 0.220.0

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.220.0
- @cosmicdrift/kumiko-framework@0.220.0
- @cosmicdrift/kumiko-server-runtime@0.220.0

## 0.219.0

### Patch Changes

- Updated dependencies [7e1a189]
  - @cosmicdrift/kumiko-bundled-features@0.219.0
  - @cosmicdrift/kumiko-server-runtime@0.219.0
  - @cosmicdrift/kumiko-framework@0.219.0

## 0.218.0

### Patch Changes

- Updated dependencies [bfae2fb]
  - @cosmicdrift/kumiko-framework@0.218.0
  - @cosmicdrift/kumiko-bundled-features@0.218.0
  - @cosmicdrift/kumiko-server-runtime@0.218.0

## 0.217.0

### Patch Changes

- Updated dependencies [02aadf9]
  - @cosmicdrift/kumiko-framework@0.217.0
  - @cosmicdrift/kumiko-bundled-features@0.217.0
  - @cosmicdrift/kumiko-server-runtime@0.217.0

## 0.216.0

### Patch Changes

- Updated dependencies [89654bc]
  - @cosmicdrift/kumiko-framework@0.216.0
  - @cosmicdrift/kumiko-bundled-features@0.216.0
  - @cosmicdrift/kumiko-server-runtime@0.216.0

## 0.215.7

### Patch Changes

- Updated dependencies [93220e2]
  - @cosmicdrift/kumiko-bundled-features@0.215.7
  - @cosmicdrift/kumiko-server-runtime@0.215.7
  - @cosmicdrift/kumiko-framework@0.215.7

## 0.215.6

### Patch Changes

- Updated dependencies [5126f8a]
  - @cosmicdrift/kumiko-bundled-features@0.215.6
  - @cosmicdrift/kumiko-server-runtime@0.215.6
  - @cosmicdrift/kumiko-framework@0.215.6

## 0.215.5

### Patch Changes

- Updated dependencies [16454c2]
  - @cosmicdrift/kumiko-framework@0.215.5
  - @cosmicdrift/kumiko-bundled-features@0.215.5
  - @cosmicdrift/kumiko-server-runtime@0.215.5

## 0.215.4

### Patch Changes

- Updated dependencies [e2a55b2]
  - @cosmicdrift/kumiko-framework@0.215.4
  - @cosmicdrift/kumiko-bundled-features@0.215.4
  - @cosmicdrift/kumiko-server-runtime@0.215.4

## 0.215.3

### Patch Changes

- Updated dependencies [be16c6b]
- Updated dependencies [2a74871]
- Updated dependencies [469ec58]
  - @cosmicdrift/kumiko-bundled-features@0.215.3
  - @cosmicdrift/kumiko-framework@0.215.3
  - @cosmicdrift/kumiko-server-runtime@0.215.3

## 0.215.2

### Patch Changes

- Updated dependencies [b6afed4]
  - @cosmicdrift/kumiko-bundled-features@0.215.2
  - @cosmicdrift/kumiko-server-runtime@0.215.2
  - @cosmicdrift/kumiko-framework@0.215.2

## 0.215.1

### Patch Changes

- Updated dependencies [48a8ced]
  - @cosmicdrift/kumiko-bundled-features@0.215.1
  - @cosmicdrift/kumiko-server-runtime@0.215.1
  - @cosmicdrift/kumiko-framework@0.215.1

## 0.215.0

### Minor Changes

- 7a7f6a9: Added a dedicated `@cosmicdrift/kumiko-dev-server/env-schema` subpath export for `frameworkCoreEnvSchema`, so app repos' `bin/env.ts` (which every app's prod boot path reads) no longer has to pull in the full `runDevApp`/`scaffoldApp`/tooling barrel just for the schema.

  Also marked `compose-stacks.ts` with a `// @runtime runtime` directive: despite living in this `"dev"`-marked package, every preset it exports composes `@cosmicdrift/kumiko-bundled-features` factories and is consumed by `run-config.ts`'s `runProdApp` boot path in 5 app repos today — the directive is the runtime-isolation guard's highest-priority classification layer and lets this one file opt out of the package-wide `"dev"` marker without reclassifying the whole package (which would also mislabel genuinely dev-only exports like `runDevApp`/`scaffoldApp`). No behavior change; this only affects the infra runtime-isolation guard's classification of the file.

### Patch Changes

- 54fa88c: `bun create kumiko-app --yes` now wires the generated `bin/main.ts`'s `runProdApp` call through `resolveKmsWiring` (existing framework helper), so the default `--yes` feature set no longer hits `BOOT ABORTED` on the first `bun run boot` / `bun run start`. Without a configured subject-keys KMS this falls back to plaintext PII with a loud boot warning — never silently — and the generated `.env.example`/README now document the `PLATFORM_KEK` / `SUBJECT_KEYS_DATABASE_URL` / `KUMIKO_BLIND_INDEX_KEY` trio needed for a real deploy.
- Updated dependencies [5cf7f9d]
- Updated dependencies [2bcf3c9]
  - @cosmicdrift/kumiko-framework@0.215.0
  - @cosmicdrift/kumiko-bundled-features@0.215.0
  - @cosmicdrift/kumiko-server-runtime@0.215.0

## 0.214.0

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.214.0
- @cosmicdrift/kumiko-framework@0.214.0
- @cosmicdrift/kumiko-server-runtime@0.214.0

## 0.213.0

### Patch Changes

- Updated dependencies [8e3a500]
- Updated dependencies [7ffd0f6]
- Updated dependencies [774ca7d]
- Updated dependencies [fd90843]
  - @cosmicdrift/kumiko-server-runtime@0.213.0
  - @cosmicdrift/kumiko-framework@0.213.0
  - @cosmicdrift/kumiko-bundled-features@0.213.0

## 0.212.0

### Patch Changes

- Updated dependencies [30bd330]
- Updated dependencies [120e585]
- Updated dependencies [da78a06]
- Updated dependencies [5372dce]
- Updated dependencies [35b0005]
- Updated dependencies [d006e42]
- Updated dependencies [28fc80a]
  - @cosmicdrift/kumiko-bundled-features@0.212.0
  - @cosmicdrift/kumiko-framework@0.212.0
  - @cosmicdrift/kumiko-server-runtime@0.212.0

## 0.211.0

### Patch Changes

- Updated dependencies [f38784b]
  - @cosmicdrift/kumiko-framework@0.211.0
  - @cosmicdrift/kumiko-bundled-features@0.211.0
  - @cosmicdrift/kumiko-server-runtime@0.211.0

## 0.210.0

### Patch Changes

- Updated dependencies [f2e6862]
- Updated dependencies [8b4467d]
- Updated dependencies [1ba89fb]
- Updated dependencies [d85987c]
- Updated dependencies [db14e69]
  - @cosmicdrift/kumiko-framework@0.210.0
  - @cosmicdrift/kumiko-bundled-features@0.210.0
  - @cosmicdrift/kumiko-server-runtime@0.210.0

## 0.209.1

### Patch Changes

- Updated dependencies [f387a20]
- Updated dependencies [2c05054]
  - @cosmicdrift/kumiko-framework@0.209.1
  - @cosmicdrift/kumiko-bundled-features@0.209.1
  - @cosmicdrift/kumiko-server-runtime@0.209.1

## 0.209.0

### Patch Changes

- Updated dependencies [f707d1b]
- Updated dependencies [49662ef]
- Updated dependencies [12df48b]
- Updated dependencies [f86cf43]
- Updated dependencies [b9fdc41]
- Updated dependencies [92a5361]
  - @cosmicdrift/kumiko-framework@0.209.0
  - @cosmicdrift/kumiko-bundled-features@0.209.0
  - @cosmicdrift/kumiko-server-runtime@0.209.0

## 0.208.3

### Patch Changes

- Updated dependencies [e595330]
- Updated dependencies [8087d17]
  - @cosmicdrift/kumiko-framework@0.208.3
  - @cosmicdrift/kumiko-bundled-features@0.208.3
  - @cosmicdrift/kumiko-server-runtime@0.208.3

## 0.208.2

### Patch Changes

- Updated dependencies [e364c7e]
  - @cosmicdrift/kumiko-bundled-features@0.208.2
  - @cosmicdrift/kumiko-server-runtime@0.208.2
  - @cosmicdrift/kumiko-framework@0.208.2

## 0.208.1

### Patch Changes

- Updated dependencies [f538bc0]
  - @cosmicdrift/kumiko-framework@0.208.1
  - @cosmicdrift/kumiko-bundled-features@0.208.1
  - @cosmicdrift/kumiko-server-runtime@0.208.1

## 0.208.0

### Patch Changes

- Updated dependencies [025c5b9]
  - @cosmicdrift/kumiko-framework@0.208.0
  - @cosmicdrift/kumiko-bundled-features@0.208.0
  - @cosmicdrift/kumiko-server-runtime@0.208.0

## 0.207.0

### Minor Changes

- dec6fd7: Spanish (`es`) is now a first-class locale across the framework's own UI. Every translation table ships a third locale: the renderer defaults (save/cancel/delete, empty states, pagination, validation messages), the complete email-password login and MFA flows, and every bundled feature's screens, nav entries and field labels. Previously a Spanish-speaking user resolved to `es` through `navigator.language` and then fell through to the hardcoded `en` fallback, so the entire product read English no matter what the language switcher offered.

  The per-file `LocalizedString` type now requires `es` alongside `de` and `en`, so a table cannot ship half-translated: the compiler rejects a missing locale rather than letting the bundle builder emit `undefined`. `LanguageSwitcher` no longer hardcodes the German string "Sprache" as its `aria-label` and `title`; it resolves `kumiko.nav.language` instead, so screen readers announce the control in the active language. The `kumiko new app` scaffold emits all three locales, so newly generated apps start out multilingual.

  Apps are not forced to follow. The boot validator's completeness gate still requires only `de` and `en`, so an app that translates its own features into those two keeps booting unchanged, and any locale an app registers through `r.translations` continues to merge in without needing an entry in a framework list.

### Patch Changes

- Updated dependencies [dec6fd7]
  - @cosmicdrift/kumiko-bundled-features@0.207.0
  - @cosmicdrift/kumiko-server-runtime@0.207.0
  - @cosmicdrift/kumiko-framework@0.207.0

## 0.206.0

### Patch Changes

- Updated dependencies [8c1c3d9]
- Updated dependencies [20d127c]
- Updated dependencies [d60cb15]
  - @cosmicdrift/kumiko-bundled-features@0.206.0
  - @cosmicdrift/kumiko-framework@0.206.0
  - @cosmicdrift/kumiko-server-runtime@0.206.0

## 0.205.0

### Patch Changes

- Updated dependencies [546c45c]
- Updated dependencies [6e7f20b]
  - @cosmicdrift/kumiko-bundled-features@0.205.0
  - @cosmicdrift/kumiko-framework@0.205.0
  - @cosmicdrift/kumiko-server-runtime@0.205.0

## 0.204.1

### Patch Changes

- Updated dependencies [4c6d8c2]
  - @cosmicdrift/kumiko-bundled-features@0.204.1
  - @cosmicdrift/kumiko-server-runtime@0.204.1
  - @cosmicdrift/kumiko-framework@0.204.1

## 0.204.0

### Patch Changes

- Updated dependencies [0d53fbd]
  - @cosmicdrift/kumiko-framework@0.204.0
  - @cosmicdrift/kumiko-bundled-features@0.204.0
  - @cosmicdrift/kumiko-server-runtime@0.204.0

## 0.203.0

### Patch Changes

- Updated dependencies [403912f]
- Updated dependencies [29e46a9]
- Updated dependencies [437d3fb]
- Updated dependencies [75a8fd7]
  - @cosmicdrift/kumiko-bundled-features@0.203.0
  - @cosmicdrift/kumiko-framework@0.203.0
  - @cosmicdrift/kumiko-server-runtime@0.203.0

## 0.202.0

### Patch Changes

- e91d4cb: `personal-access-tokens:write:create` now requires `currentPassword` (verified against the caller's password hash) before minting a token, and rejects when the caller has MFA enrolled and `mfaCode` is missing or wrong — a session cookie alone is no longer enough to stand up a durable API credential. `expiresInDays` now defaults to 90 days instead of never-expiring when omitted (the existing 3650-day cap is unchanged, so a genuinely long-lived token is still possible if requested explicitly). Changing a user's password, or enabling/disabling MFA, now revokes all of that user's live PAT tokens — mirrors the existing session auto-revoke-on-password-change behavior. `run-prod-app`/`run-dev-app` wire the new MFA↔PAT revoke callback automatically when both `auth-mfa` and `personal-access-tokens` are mounted; no app-level change needed for that part. Apps that already mint PATs (their own client code, scripts, or tests) need to add `currentPassword` to the request payload — this is a breaking change to the `create` request shape despite the minor bump (bundled-features doesn't follow strict semver across its handler schemas yet).

  `auth-email-password`'s `invite-create` handler gained an opt-in `canAssignRole?: (inviterRoles, targetRole) => boolean` option on `InviteCreateOptions` — when set, an invite whose target role fails the check is rejected before the invitation is created or the mail is sent. Framework-reserved roles (SystemAdmin, etc.) were already blocked; this closes the gap for app-defined role hierarchies (e.g. only some Admins may grant a "DPO" role) that the framework has no way to know about on its own. Omitting the option keeps the previous behavior unchanged — any non-reserved role remains assignable by any Admin.

- Updated dependencies [b1e2e56]
- Updated dependencies [e984211]
- Updated dependencies [9d350a6]
- Updated dependencies [e91d4cb]
- Updated dependencies [d41d75c]
- Updated dependencies [40f9cfd]
  - @cosmicdrift/kumiko-framework@0.202.0
  - @cosmicdrift/kumiko-bundled-features@0.202.0
  - @cosmicdrift/kumiko-server-runtime@0.202.0

## 0.201.0

### Patch Changes

- Updated dependencies [0904138]
- Updated dependencies [aa3f669]
- Updated dependencies [5c53db1]
- Updated dependencies [7d75f1b]
  - @cosmicdrift/kumiko-framework@0.201.0
  - @cosmicdrift/kumiko-bundled-features@0.201.0
  - @cosmicdrift/kumiko-server-runtime@0.201.0

## 0.200.1

### Patch Changes

- Updated dependencies [50d0f7e]
  - @cosmicdrift/kumiko-bundled-features@0.200.1
  - @cosmicdrift/kumiko-server-runtime@0.200.1
  - @cosmicdrift/kumiko-framework@0.200.1

## 0.200.0

### Patch Changes

- Updated dependencies [96d500b]
  - @cosmicdrift/kumiko-bundled-features@0.200.0
  - @cosmicdrift/kumiko-server-runtime@0.200.0
  - @cosmicdrift/kumiko-framework@0.200.0

## 0.199.2

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.199.2
- @cosmicdrift/kumiko-server-runtime@0.199.2
- @cosmicdrift/kumiko-framework@0.199.2

## 0.199.1

### Patch Changes

- Updated dependencies [8e7b495]
  - @cosmicdrift/kumiko-framework@0.199.1
  - @cosmicdrift/kumiko-bundled-features@0.199.1
  - @cosmicdrift/kumiko-server-runtime@0.199.1

## 0.199.0

### Patch Changes

- df2db70: The client `AppSchema` now carries `FeatureSchema.searchAdapterMissing`, set from the same `context.searchAdapter` presence check that already powers #2051's boot warning. `kumiko-screen.tsx`'s `entityList` search box is gated on it: when the server has no `SearchAdapter` wired, the box no longer renders at all, instead of rendering and then 422'ing on the first query (`search_adapter_not_wired`, #2032). Scoped to `entityList` screens only, matching #2051's own boot-check scope — `projectionList` screens are unaffected. Non-breaking: the flag defaults to "not missing" wherever a schema doesn't flow through `buildAppSchema()` (hand-authored fixtures, legacy `toAppSchema()`), preserving today's render behavior.
- Updated dependencies [7dd7d05]
- Updated dependencies [df2db70]
- Updated dependencies [107f9bb]
- Updated dependencies [8485e63]
- Updated dependencies [059f2cb]
- Updated dependencies [021c5df]
- Updated dependencies [3389b20]
- Updated dependencies [41eb28c]
- Updated dependencies [7135b86]
- Updated dependencies [5816935]
- Updated dependencies [fb8cbb7]
  - @cosmicdrift/kumiko-framework@0.199.0
  - @cosmicdrift/kumiko-server-runtime@0.199.0
  - @cosmicdrift/kumiko-bundled-features@0.199.0

## 0.198.0

### Patch Changes

- 80d03ba: `runDevApp` checked for a mounted sessions provider with a raw pre-registry scan (`features.some(f => f.extensionUsages...)`) instead of `registry.getExtensionUsages(EXT_SESSION_STORE)` like `runProdApp` — two different ways of asking the same question. Unified onto the registry-based check, and gave dev the same boot gate prod already had (`assertSessionBootInvariants`, now `mode: "prod" | "dev"`): prod still aborts boot when auth is mounted without a sessionStore provider, dev now warns instead of staying silent. New `@cosmicdrift/kumiko-server-runtime/session-boot-gate` export.

  Note: the two extensionUsages predicates read the same underlying array, so this did not reproduce a proven false negative — it removes a divergent mechanism and adds the missing dev-time signal. If a real app's sessions feature is mounted and its session-list is still empty, the new warn will not fire (no sessionStore is "missing" there) and that needs separate investigation.

- Updated dependencies [3be0d60]
- Updated dependencies [9b2c94a]
- Updated dependencies [b925dea]
- Updated dependencies [89ebe92]
- Updated dependencies [e3504b5]
- Updated dependencies [72eae1d]
- Updated dependencies [80d03ba]
  - @cosmicdrift/kumiko-bundled-features@0.198.0
  - @cosmicdrift/kumiko-framework@0.198.0
  - @cosmicdrift/kumiko-server-runtime@0.198.0

## 0.197.1

### Patch Changes

- Updated dependencies [a8e33c8]
- Updated dependencies [66c1283]
  - @cosmicdrift/kumiko-framework@0.197.1
  - @cosmicdrift/kumiko-bundled-features@0.197.1
  - @cosmicdrift/kumiko-server-runtime@0.197.1

## 0.197.0

### Patch Changes

- Updated dependencies [3446b2b]
  - @cosmicdrift/kumiko-bundled-features@0.197.0
  - @cosmicdrift/kumiko-server-runtime@0.197.0
  - @cosmicdrift/kumiko-framework@0.197.0

## 0.196.1

### Patch Changes

- Updated dependencies [110e770]
  - @cosmicdrift/kumiko-bundled-features@0.196.1
  - @cosmicdrift/kumiko-server-runtime@0.196.1
  - @cosmicdrift/kumiko-framework@0.196.1

## 0.196.0

### Patch Changes

- af7686d: Scaffolded `src/seed.ts` now carries a `// skip:` comment above its idempotency check, so freshly generated apps pass `kumiko-guard-silent-skip` in CI out of the box.
- Updated dependencies [6f4ce3e]
  - @cosmicdrift/kumiko-bundled-features@0.196.0
  - @cosmicdrift/kumiko-server-runtime@0.196.0
  - @cosmicdrift/kumiko-framework@0.196.0

## 0.195.0

### Patch Changes

- Updated dependencies [49538eb]
- Updated dependencies [49538eb]
- Updated dependencies [49538eb]
  - @cosmicdrift/kumiko-bundled-features@0.195.0
  - @cosmicdrift/kumiko-framework@0.195.0
  - @cosmicdrift/kumiko-server-runtime@0.195.0

## 0.194.0

### Patch Changes

- Updated dependencies [2b1b089]
- Updated dependencies [52b0ba6]
- Updated dependencies [7938610]
- Updated dependencies [52b0ba6]
- Updated dependencies [074ccd4]
- Updated dependencies [2b1b089]
  - @cosmicdrift/kumiko-bundled-features@0.194.0
  - @cosmicdrift/kumiko-framework@0.194.0
  - @cosmicdrift/kumiko-server-runtime@0.194.0

## 0.193.1

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.193.1
- @cosmicdrift/kumiko-server-runtime@0.193.1
- @cosmicdrift/kumiko-framework@0.193.1

## 0.193.0

### Patch Changes

- Updated dependencies [eb4da66]
- Updated dependencies [181003b]
- Updated dependencies [9100e19]
  - @cosmicdrift/kumiko-bundled-features@0.193.0
  - @cosmicdrift/kumiko-framework@0.193.0
  - @cosmicdrift/kumiko-server-runtime@0.193.0

## 0.192.0

### Patch Changes

- 58505c6: New `derivatives-sharp` feature: server-only image renderer that registers at the `derivativeRenderer` extension point for `image/*`. Resize (cover/inside/contain), format conversion with quality (webp/avif/jpeg), whole-image blur and `blurRegions` for burning blur into plates or faces. EXIF orientation is applied, all other EXIF (including GPS) is dropped. `blurRegions` is part of `VariantSpec`, so corrected regions hash to a fresh variant URL instead of serving a stale cache hit.
- Updated dependencies [58505c6]
  - @cosmicdrift/kumiko-bundled-features@0.192.0
  - @cosmicdrift/kumiko-server-runtime@0.192.0
  - @cosmicdrift/kumiko-framework@0.192.0

## 0.191.0

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.191.0
- @cosmicdrift/kumiko-server-runtime@0.191.0
- @cosmicdrift/kumiko-framework@0.191.0

## 0.190.0

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.190.0
- @cosmicdrift/kumiko-server-runtime@0.190.0
- @cosmicdrift/kumiko-framework@0.190.0

## 0.189.0

### Patch Changes

- cac0d04: `Form`'s new `stickyActions` prop pins the actions footer to the viewport bottom on narrow screens (`<640px`) instead of normal document flow, so a virtual keyboard shrinking the viewport can no longer push it out of reach. `RenderEdit` sets it automatically for wizard-mode screens. The default HTML shell's viewport meta also gains `interactive-widget=resizes-content`, so a real mobile keyboard shrinks the layout viewport (which the fixed footer anchors to) instead of only the visual viewport.
- Updated dependencies [64c5f92]
- Updated dependencies [321b375]
- Updated dependencies [5137ce5]
- Updated dependencies [833c4f7]
- Updated dependencies [88edff1]
- Updated dependencies [cac0d04]
  - @cosmicdrift/kumiko-framework@0.189.0
  - @cosmicdrift/kumiko-bundled-features@0.189.0
  - @cosmicdrift/kumiko-server-runtime@0.189.0

## 0.188.0

### Patch Changes

- Updated dependencies [f12b1b8]
- Updated dependencies [6ea31c7]
- Updated dependencies [9f2e2e5]
- Updated dependencies [e55c957]
- Updated dependencies [a9b8343]
- Updated dependencies [5ca5131]
  - @cosmicdrift/kumiko-bundled-features@0.188.0
  - @cosmicdrift/kumiko-framework@0.188.0
  - @cosmicdrift/kumiko-server-runtime@0.188.0

## 0.187.0

### Patch Changes

- Updated dependencies [1246ec0]
  - @cosmicdrift/kumiko-framework@0.187.0
  - @cosmicdrift/kumiko-bundled-features@0.187.0
  - @cosmicdrift/kumiko-server-runtime@0.187.0

## 0.186.3

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.186.3
- @cosmicdrift/kumiko-server-runtime@0.186.3
- @cosmicdrift/kumiko-framework@0.186.3

## 0.186.2

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.186.2
- @cosmicdrift/kumiko-server-runtime@0.186.2
- @cosmicdrift/kumiko-framework@0.186.2

## 0.186.1

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.186.1
- @cosmicdrift/kumiko-server-runtime@0.186.1
- @cosmicdrift/kumiko-framework@0.186.1

## 0.186.0

### Patch Changes

- Updated dependencies [9aeb008]
  - @cosmicdrift/kumiko-framework@0.186.0
  - @cosmicdrift/kumiko-bundled-features@0.186.0
  - @cosmicdrift/kumiko-server-runtime@0.186.0

## 0.185.0

### Patch Changes

- Updated dependencies [0a059a0]
- Updated dependencies [43e0291]
- Updated dependencies [3d1a0dd]
- Updated dependencies [c57e2be]
- Updated dependencies [18c7fc1]
  - @cosmicdrift/kumiko-framework@0.185.0
  - @cosmicdrift/kumiko-bundled-features@0.185.0
  - @cosmicdrift/kumiko-server-runtime@0.185.0

## 0.184.0

### Patch Changes

- Updated dependencies [9171858]
  - @cosmicdrift/kumiko-bundled-features@0.184.0
  - @cosmicdrift/kumiko-server-runtime@0.184.0
  - @cosmicdrift/kumiko-framework@0.184.0

## 0.183.2

### Patch Changes

- Updated dependencies [92c7948]
  - @cosmicdrift/kumiko-framework@0.183.2
  - @cosmicdrift/kumiko-bundled-features@0.183.2
  - @cosmicdrift/kumiko-server-runtime@0.183.2

## 0.183.1

### Patch Changes

- Updated dependencies [a6a3c42]
  - @cosmicdrift/kumiko-bundled-features@0.183.1
  - @cosmicdrift/kumiko-server-runtime@0.183.1
  - @cosmicdrift/kumiko-framework@0.183.1

## 0.183.0

### Patch Changes

- 4fecbb5: Dev-Server liefert das Default-HTML jetzt mit `<script type="module">`.

  Als classic script werden die Top-Level-Deklarationen des Bundles zu
  window-Properties. Eine Dependency mit `export function history()`
  (prosemirror-history, kommt mit tiptap) ersetzt damit `window.history` —
  danach wirft jedes `pushState`, und die Navigation ist tot, ohne dass die App
  irgendetwas falsch gemacht hätte. Der Prod-Build emittiert die Modul-Form
  seit jeher; nur der Dev-Server hing hinterher.

- Updated dependencies [08c5c8c]
- Updated dependencies [14853d9]
- Updated dependencies [b54a9e0]
- Updated dependencies [28c03cd]
  - @cosmicdrift/kumiko-bundled-features@0.183.0
  - @cosmicdrift/kumiko-framework@0.183.0
  - @cosmicdrift/kumiko-server-runtime@0.183.0

## 0.182.1

### Patch Changes

- Updated dependencies [958df88]
  - @cosmicdrift/kumiko-framework@0.182.1
  - @cosmicdrift/kumiko-bundled-features@0.182.1
  - @cosmicdrift/kumiko-server-runtime@0.182.1

## 0.182.0

### Patch Changes

- Updated dependencies [8a3b0a9]
- Updated dependencies [9c62bc8]
- Updated dependencies [9344050]
- Updated dependencies [0a50d9c]
- Updated dependencies [d722db8]
  - @cosmicdrift/kumiko-framework@0.182.0
  - @cosmicdrift/kumiko-bundled-features@0.182.0
  - @cosmicdrift/kumiko-server-runtime@0.182.0

## 0.181.0

### Patch Changes

- Updated dependencies [fda4dc6]
- Updated dependencies [758cc7c]
  - @cosmicdrift/kumiko-framework@0.181.0
  - @cosmicdrift/kumiko-bundled-features@0.181.0
  - @cosmicdrift/kumiko-server-runtime@0.181.0

## 0.180.0

### Patch Changes

- Updated dependencies [85102ca]
  - @cosmicdrift/kumiko-framework@0.180.0
  - @cosmicdrift/kumiko-bundled-features@0.180.0
  - @cosmicdrift/kumiko-server-runtime@0.180.0

## 0.179.0

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.179.0
- @cosmicdrift/kumiko-server-runtime@0.179.0
- @cosmicdrift/kumiko-framework@0.179.0

## 0.178.1

### Patch Changes

- Updated dependencies [9400ec1]
  - @cosmicdrift/kumiko-framework@0.178.1
  - @cosmicdrift/kumiko-bundled-features@0.178.1
  - @cosmicdrift/kumiko-server-runtime@0.178.1

## 0.178.0

### Patch Changes

- Updated dependencies [52753b6]
  - @cosmicdrift/kumiko-framework@0.178.0
  - @cosmicdrift/kumiko-bundled-features@0.178.0
  - @cosmicdrift/kumiko-server-runtime@0.178.0

## 0.177.0

### Patch Changes

- Updated dependencies [f49afdc]
  - @cosmicdrift/kumiko-framework@0.177.0
  - @cosmicdrift/kumiko-bundled-features@0.177.0
  - @cosmicdrift/kumiko-server-runtime@0.177.0

## 0.176.2

### Patch Changes

- Updated dependencies [3b5983a]
- Updated dependencies [63b6acf]
  - @cosmicdrift/kumiko-bundled-features@0.176.2
  - @cosmicdrift/kumiko-framework@0.176.2
  - @cosmicdrift/kumiko-server-runtime@0.176.2

## 0.176.1

### Patch Changes

- Updated dependencies [c7c4260]
  - @cosmicdrift/kumiko-bundled-features@0.176.1
  - @cosmicdrift/kumiko-server-runtime@0.176.1
  - @cosmicdrift/kumiko-framework@0.176.1

## 0.176.0

### Patch Changes

- Updated dependencies [90ceb78]
  - @cosmicdrift/kumiko-framework@0.176.0
  - @cosmicdrift/kumiko-bundled-features@0.176.0
  - @cosmicdrift/kumiko-server-runtime@0.176.0

## 0.175.0

### Minor Changes

- bc1377e: **BREAKING: `text-content` merged into `template-resolver`.**

  The `text-content` feature is gone. Its text blocks now live in
  `template-resolver` as `kind: "text-block"` rows of `read_template_resources`,
  which gains a nullable `title` and `folder` column. `ai-prompt` joins the kind
  set. `RENDER_KINDS` is unchanged (renderer plugins keep their exact domain);
  the full entity domain is the new `TEMPLATE_KINDS`.

  Migration for consuming apps:

  | before                                                    | after                                                                                                    |
  | --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
  | `createTextContentFeature()`                              | `createTemplateResolverFeature()`                                                                        |
  | `@cosmicdrift/kumiko-bundled-features/text-content`       | `.../template-resolver`                                                                                  |
  | `.../text-content/seeding` → `seedTextBlock`              | `.../template-resolver/seeding` → `seedTextBlock`                                                        |
  | `.../text-content/web` → `textContentClient()`            | `.../template-resolver/web` → `textBlocksClient()`                                                       |
  | `extraContext: { textContent: createTextContentApi(db) }` | `extraContext: { templateResolver: createTemplateResolverApi(db) }` (auto-wired by runProdApp/runDevApp) |
  | `textContent.getBlock({ tenantId, slug, lang })`          | `templateResolver.findExact({ tenantId, slug, kind: "text-block", locale })`                             |
  | `text-content:write:set` `{ slug, lang, title, body }`    | `template-resolver:write:set` `{ slug, locale, title, content }`                                         |
  | `text-content:query:by-slug` `{ slug, lang }`             | `template-resolver:query:by-slug` `{ slug, locale }`                                                     |
  | `text-content:query:by-tenant`                            | `template-resolver:query:by-tenant`                                                                      |
  | `TestStackPreset "text-content"`                          | `TestStackPreset "template-resolver"`                                                                    |

  `composePagesStack()` no longer mounts the content foundation — it now returns
  `legal-pages` only, because `template-resolver` ships in `composeRendererStack()`
  and `createRegistry` rejects duplicate features. Apps composing pages without
  the renderer stack add `createTemplateResolverFeature()` themselves.

  DB migration per app: add `title` + `folder` to `read_template_resources`, copy
  `read_text_blocks` rows over as `kind = 'text-block'` (`lang` → `locale`,
  `body` → `content`, `scope` = `'system'` for `SYSTEM_TENANT_ID` else
  `'tenant'`, `status` = `'active'`), then drop `read_text_blocks`.

### Patch Changes

- Updated dependencies [bc1377e]
  - @cosmicdrift/kumiko-bundled-features@0.175.0
  - @cosmicdrift/kumiko-server-runtime@0.175.0
  - @cosmicdrift/kumiko-framework@0.175.0

## 0.174.1

### Patch Changes

- 50b7d0c: PR-review fix batch (deferred careful-tier findings):

  - `document-ingest-foundation`'s `fileRef.created` MSP now appends a `documentIngest.skipped` event (with a `reason`) instead of silently dropping oversized/unsupported-mime uploads — the previous behavior gave neither the user nor ops any way to tell "not supported" from "ingest broken".
  - `pii-retention` boot-validator: the `blockDelete`-without-`anonymize` warning now also fires for entities whose only subject binding is a `{ subjectRef: true }` FK (no annotated content) — it previously missed those entirely.
  - `warnOnUniqueAccessRoles` now scans config-key and entity/field access rules too (not just handlers), and is opt-in via `validateBoot(features, { warnOnUniqueAccessRoles: true })` / `createApp({ validateBootOptions })` instead of always-on — a role scoped to exactly one endpoint on purpose is the normal shape of fine-grained access, not always a typo.
  - `seedUser`/`seedUserWithPassword`/`seedAdmin` now reconcile `emailVerified: true` onto an already-seeded row (via a real `.updated` event) instead of only applying it on first insert — a persistent dev DB re-seeded with the flag previously stayed stuck unverified.
  - Dev-server scaffold (`bin/dev.ts`) now seeds the admin with `emailVerified: true` so a fresh `bun dev` doesn't immediately hit the `422 email_not_verified` login gate; the prod scaffold (`bin/main.ts`) is unchanged on purpose.
  - `EntityEditCreateBody`/`ActionFormBody` (renderer): a URL search-param no longer sets a value for a field the screen's layout doesn't render — it previously could inject an invisible, unvalidated value into a create-form submission.
  - `ReferenceCreateDialog`: a create-handler success with no `id` in the payload (custom create variant) now still closes the dialog and refetches the reference list, with a visible banner explaining the record couldn't be auto-selected — it previously returned silently, leaving the dialog open with no feedback.
  - Two `config`/`auth-mfa` KEK-rotation jobs' duplicated envelope-classification logic is now one shared `classifyStoredEnvelope` (`bundled-features/shared`).
  - `jobs` feature's "is this job manually triggerable" check is now one shared predicate instead of two independently-maintained copies (`catalog.query.ts`, `trigger.write.ts`).
  - `login-gates`/`document-ingest-foundation`/dev-server integration tests hardened against several fake-test / flaky-timing gaps found in review (exact payload assertions instead of `ok === false`, deterministic abort-timing instead of a race against a heartbeat timer, a single read-loop instead of a per-iteration `Promise.race` that could drop an SSE chunk).

- Updated dependencies [de0da71]
- Updated dependencies [f5da76a]
- Updated dependencies [50b7d0c]
  - @cosmicdrift/kumiko-framework@0.174.1
  - @cosmicdrift/kumiko-bundled-features@0.174.1
  - @cosmicdrift/kumiko-server-runtime@0.174.1

## 0.174.0

### Patch Changes

- Updated dependencies [f4dc0d9]
- Updated dependencies [f4dc0d9]
- Updated dependencies [f4dc0d9]
- Updated dependencies [f4dc0d9]
- Updated dependencies [f4dc0d9]
- Updated dependencies [f4dc0d9]
- Updated dependencies [f4dc0d9]
- Updated dependencies [f4dc0d9]
- Updated dependencies [f4dc0d9]
  - @cosmicdrift/kumiko-framework@0.174.0
  - @cosmicdrift/kumiko-bundled-features@0.174.0
  - @cosmicdrift/kumiko-server-runtime@0.174.0

## 0.173.1

### Patch Changes

- Updated dependencies [f23aa36]
- Updated dependencies [f23aa36]
  - @cosmicdrift/kumiko-framework@0.173.1
  - @cosmicdrift/kumiko-bundled-features@0.173.1
  - @cosmicdrift/kumiko-server-runtime@0.173.1

## 0.173.0

### Patch Changes

- Updated dependencies [20dfb78]
- Updated dependencies [ffce47c]
  - @cosmicdrift/kumiko-framework@0.173.0
  - @cosmicdrift/kumiko-bundled-features@0.173.0
  - @cosmicdrift/kumiko-server-runtime@0.173.0

## 0.172.0

### Patch Changes

- Updated dependencies [1fcdfc5]
  - @cosmicdrift/kumiko-framework@0.172.0
  - @cosmicdrift/kumiko-bundled-features@0.172.0
  - @cosmicdrift/kumiko-server-runtime@0.172.0

## 0.171.2

### Patch Changes

- Updated dependencies [c717af3]
  - @cosmicdrift/kumiko-bundled-features@0.171.2
  - @cosmicdrift/kumiko-framework@0.171.2
  - @cosmicdrift/kumiko-server-runtime@0.171.2

## 0.171.1

### Patch Changes

- Updated dependencies [07b9c04]
- Updated dependencies [f8261c1]
- Updated dependencies [74a0fb3]
  - @cosmicdrift/kumiko-framework@0.171.1
  - @cosmicdrift/kumiko-bundled-features@0.171.1
  - @cosmicdrift/kumiko-server-runtime@0.171.1

## 0.171.0

### Patch Changes

- Updated dependencies [d125a49]
- Updated dependencies [32123ff]
- Updated dependencies [716acd6]
- Updated dependencies [9cc21ed]
- Updated dependencies [c284d61]
  - @cosmicdrift/kumiko-framework@0.171.0
  - @cosmicdrift/kumiko-bundled-features@0.171.0
  - @cosmicdrift/kumiko-server-runtime@0.171.0

## 0.170.0

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.170.0
- @cosmicdrift/kumiko-server-runtime@0.170.0
- @cosmicdrift/kumiko-framework@0.170.0

## 0.169.0

### Patch Changes

- Updated dependencies [63157c0]
- Updated dependencies [74e97f3]
- Updated dependencies [644274a]
  - @cosmicdrift/kumiko-bundled-features@0.169.0
  - @cosmicdrift/kumiko-framework@0.169.0
  - @cosmicdrift/kumiko-server-runtime@0.169.0

## 0.168.0

### Patch Changes

- fecbfe3: `extraRoutes` is now registered before `onAfterSetup` (seeds) instead of after. A seed that dispatches through `stack.http` builds Hono's matcher, and every route added afterwards threw `Can not add a route since the matcher is already built` — so an app could have seeds or its own routes, but not both.
- Updated dependencies [4c7d3c9]
- Updated dependencies [d149bab]
- Updated dependencies [136bc02]
  - @cosmicdrift/kumiko-framework@0.168.0
  - @cosmicdrift/kumiko-bundled-features@0.168.0
  - @cosmicdrift/kumiko-server-runtime@0.168.0

## 0.167.1

### Patch Changes

- 49eb6df: `RunProdAppAuthOptions`/`RunDevAppAuthOptions` now accept `accountLockout` (`maxFailedAttempts`, `lockoutDurationMinutes`), wired through the shared `composeFeatures`/`buildComposeAuthOptions` plumbing that already carries `accountUnlock`. Before this, both wrappers exposed `accountUnlock` — the self-service escape hatch for the lockout's failure counter — with no way to ever set the lockout it's meant to escape, so an app using either wrapper's convenience options couldn't turn on brute-force protection at all (kumiko-framework#1627).
- Updated dependencies [49eb6df]
- Updated dependencies [cf5302a]
- Updated dependencies [e75d079]
- Updated dependencies [cf5302a]
  - @cosmicdrift/kumiko-server-runtime@0.167.1
  - @cosmicdrift/kumiko-bundled-features@0.167.1
  - @cosmicdrift/kumiko-framework@0.167.1

## 0.167.0

### Patch Changes

- Updated dependencies [57c1da2]
- Updated dependencies [ce30a2c]
- Updated dependencies [6ed2e5d]
  - @cosmicdrift/kumiko-framework@0.167.0
  - @cosmicdrift/kumiko-bundled-features@0.167.0
  - @cosmicdrift/kumiko-server-runtime@0.167.0

## 0.166.0

### Patch Changes

- Updated dependencies [8b20a77]
- Updated dependencies [760b2eb]
- Updated dependencies [6679e45]
  - @cosmicdrift/kumiko-framework@0.166.0
  - @cosmicdrift/kumiko-bundled-features@0.166.0
  - @cosmicdrift/kumiko-server-runtime@0.166.0

## 0.165.4

### Patch Changes

- Updated dependencies [9bc5823]
  - @cosmicdrift/kumiko-bundled-features@0.165.4
  - @cosmicdrift/kumiko-server-runtime@0.165.4
  - @cosmicdrift/kumiko-framework@0.165.4

## 0.165.3

### Patch Changes

- Updated dependencies [e4a0b9b]
  - @cosmicdrift/kumiko-framework@0.165.3
  - @cosmicdrift/kumiko-bundled-features@0.165.3
  - @cosmicdrift/kumiko-server-runtime@0.165.3

## 0.165.2

### Patch Changes

- Updated dependencies [ed36555]
  - @cosmicdrift/kumiko-framework@0.165.2
  - @cosmicdrift/kumiko-bundled-features@0.165.2
  - @cosmicdrift/kumiko-server-runtime@0.165.2

## 0.165.1

### Patch Changes

- Updated dependencies [4193ec6]
- Updated dependencies [e92295d]
  - @cosmicdrift/kumiko-framework@0.165.1
  - @cosmicdrift/kumiko-bundled-features@0.165.1
  - @cosmicdrift/kumiko-server-runtime@0.165.1

## 2.0.0

### Patch Changes

- Updated dependencies [ea3b162]
- Updated dependencies [9b6e4ca]
- Updated dependencies [c58f20f]
- Updated dependencies [eb856c6]
  - @cosmicdrift/kumiko-bundled-features@2.0.0
  - @cosmicdrift/kumiko-framework@2.0.0
  - @cosmicdrift/kumiko-server-runtime@2.0.0

## 1.0.0

### Patch Changes

- Updated dependencies [53f83f5]
  - @cosmicdrift/kumiko-framework@1.0.0
  - @cosmicdrift/kumiko-bundled-features@1.0.0
  - @cosmicdrift/kumiko-server-runtime@1.0.0

## 0.165.0

### Minor Changes

- cf56745: Removes dead public API with zero verified consumers across all Kumiko repos:

  - `@cosmicdrift/kumiko-framework`: `getUnscopedAggregateStreamTenant` (event-store), `createEncryptionProvider`/`EncryptionProvider` (legacy single-key db encryption, superseded by `createEnvelopeCipher`), and the unused `tx` parameter on `executeStream`/`dispatcher.stream()`.
  - `@cosmicdrift/kumiko-types`: `ConfigResolver.getAllWithSource` and the corresponding resolver implementation.
  - `@cosmicdrift/kumiko-dispatcher-live`: `SseFrame`, `iterateSseChunks`, `parseSseFrames` re-exports (internal consumers already import from `./sse-stream` directly).
  - `@cosmicdrift/kumiko-dev-server`: `IdentityStackOptions.providers` (never wired by any app — provider features are appended positionally instead; `GdprStackOptions.providers` is unaffected, it has real callers/tests).

  Adds `toInstant` to `@cosmicdrift/kumiko-headless`'s public barrel (previously an unexported helper duplicated by `@cosmicdrift/kumiko-renderer`'s `formatWhen`).

### Patch Changes

- Updated dependencies [cf56745]
  - @cosmicdrift/kumiko-framework@0.165.0
  - @cosmicdrift/kumiko-bundled-features@0.165.0
  - @cosmicdrift/kumiko-server-runtime@0.165.0

## 0.164.0

### Patch Changes

- Updated dependencies [90b4221]
  - @cosmicdrift/kumiko-framework@0.164.0
  - @cosmicdrift/kumiko-bundled-features@0.164.0
  - @cosmicdrift/kumiko-server-runtime@0.164.0

## 0.163.3

### Patch Changes

- Updated dependencies [5c43259]
  - @cosmicdrift/kumiko-framework@0.163.3
  - @cosmicdrift/kumiko-bundled-features@0.163.3
  - @cosmicdrift/kumiko-server-runtime@0.163.3

## 0.163.2

### Patch Changes

- Updated dependencies [5dc5290]
  - @cosmicdrift/kumiko-framework@0.163.2
  - @cosmicdrift/kumiko-bundled-features@0.163.2
  - @cosmicdrift/kumiko-server-runtime@0.163.2

## 0.163.1

### Patch Changes

- Updated dependencies [75174f6]
  - @cosmicdrift/kumiko-server-runtime@0.163.1
  - @cosmicdrift/kumiko-framework@0.163.1
  - @cosmicdrift/kumiko-bundled-features@0.163.1

## 0.163.0

### Patch Changes

- Updated dependencies [0ee7b33]
- Updated dependencies [dc76328]
- Updated dependencies [867e236]
- Updated dependencies [c8b05f0]
  - @cosmicdrift/kumiko-bundled-features@0.163.0
  - @cosmicdrift/kumiko-framework@0.163.0
  - @cosmicdrift/kumiko-server-runtime@0.163.0

## 0.162.0

### Patch Changes

- Updated dependencies [08abac2]
- Updated dependencies [5066725]
- Updated dependencies [6d2063c]
  - @cosmicdrift/kumiko-framework@0.162.0
  - @cosmicdrift/kumiko-bundled-features@0.162.0
  - @cosmicdrift/kumiko-server-runtime@0.162.0

## 0.161.0

### Minor Changes

- c7ac572: Auth-foundation migration (#1372–#1375): tenantResolver/tenantExistence EPs, sessionStore wiring without auth.sessions, slim AnonymousAccessConfig, recipe auth-foundation-providers.

### Patch Changes

- 5eb3aa4: `composeIdentityStack` and `composeGdprStack` now mount `authFoundationFeature` alongside `sessions` — the registry hard-requires it (`sessions.requires("auth-foundation")`), so any consumer mounting sessions via either helper without it now fails at boot. `composeIdentityStack` also gained an optional `providers` array for the tokenVerifier provider(s) auth-foundation itself requires at least one of (e.g. `createPersonalAccessTokensFeature({ scopes })`) — scopes stay app-owned, not a framework default.

  Apps that already mount `authFoundationFeature` explicitly alongside these helpers (money-horse, publicstatus) will get a duplicate-feature boot error on the next bump — drop the explicit mount, the helper now owns it.

- Updated dependencies [c7ac572]
  - @cosmicdrift/kumiko-bundled-features@0.161.0
  - @cosmicdrift/kumiko-framework@0.161.0
  - @cosmicdrift/kumiko-server-runtime@0.161.0

## 0.160.0

### Patch Changes

- Updated dependencies [d3e815c]
  - @cosmicdrift/kumiko-framework@0.160.0
  - @cosmicdrift/kumiko-bundled-features@0.160.0
  - @cosmicdrift/kumiko-server-runtime@0.160.0

## 0.159.1

### Patch Changes

- Updated dependencies [6d37eb5]
  - @cosmicdrift/kumiko-framework@0.159.1
  - @cosmicdrift/kumiko-bundled-features@0.159.1
  - @cosmicdrift/kumiko-server-runtime@0.159.1

## 1.0.0

### Patch Changes

- Updated dependencies [9db805c]
- Updated dependencies [d0280c8]
- Updated dependencies [a997cc8]
- Updated dependencies [114faef]
- Updated dependencies [d97fcda]
- Updated dependencies [aa52aa1]
- Updated dependencies [2fc542b]
- Updated dependencies [6254cc8]
  - @cosmicdrift/kumiko-framework@1.0.0
  - @cosmicdrift/kumiko-server-runtime@1.0.0
  - @cosmicdrift/kumiko-bundled-features@1.0.0

## 0.158.2

### Patch Changes

- Updated dependencies [c6487d0]
  - @cosmicdrift/kumiko-server-runtime@0.158.2
  - @cosmicdrift/kumiko-framework@0.158.2
  - @cosmicdrift/kumiko-bundled-features@0.158.2

## 0.158.1

### Patch Changes

- Updated dependencies [da816ee]
  - @cosmicdrift/kumiko-framework@0.158.1
  - @cosmicdrift/kumiko-server-runtime@0.158.1
  - @cosmicdrift/kumiko-bundled-features@0.158.1

## 0.158.0

### Patch Changes

- Updated dependencies [7d230f2]
  - @cosmicdrift/kumiko-server-runtime@0.158.0
  - @cosmicdrift/kumiko-framework@0.158.0
  - @cosmicdrift/kumiko-bundled-features@0.158.0

## 0.157.3

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.157.3
- @cosmicdrift/kumiko-server-runtime@0.157.3
- @cosmicdrift/kumiko-framework@0.157.3

## 0.157.2

### Patch Changes

- Updated dependencies [08c40d6]
  - @cosmicdrift/kumiko-bundled-features@0.157.2
  - @cosmicdrift/kumiko-server-runtime@0.157.2
  - @cosmicdrift/kumiko-framework@0.157.2

## 0.157.1

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.157.1
- @cosmicdrift/kumiko-server-runtime@0.157.1
- @cosmicdrift/kumiko-framework@0.157.1

## 0.157.0

### Patch Changes

- Updated dependencies [1371d8b]
  - @cosmicdrift/kumiko-framework@0.157.0
  - @cosmicdrift/kumiko-bundled-features@0.157.0
  - @cosmicdrift/kumiko-server-runtime@0.157.0

## 0.156.3

### Patch Changes

- Updated dependencies [f768c8a]
  - @cosmicdrift/kumiko-framework@0.156.3
  - @cosmicdrift/kumiko-bundled-features@0.156.3
  - @cosmicdrift/kumiko-server-runtime@0.156.3

## 0.156.2

### Patch Changes

- f0a76da: `buildServerBundle` (used by `kumiko-build`) moves `meilisearch` from
  `BUILD_ONLY_EXTERNALS` to `RUNTIME_EXTERNALS`. Apps importing
  `createMeilisearchAdapter` from `@cosmicdrift/kumiko-framework/search/meilisearch`
  reference the package at runtime, not just transitively during the build —
  without this, the generated `dist-server/package.json` omits `meilisearch`
  and the production container crashes on boot with
  `Cannot find package 'meilisearch'` (found via a money-horse prod incident).
- Updated dependencies [838cd4e]
  - @cosmicdrift/kumiko-framework@0.156.2
  - @cosmicdrift/kumiko-bundled-features@0.156.2
  - @cosmicdrift/kumiko-server-runtime@0.156.2

## 0.156.1

### Patch Changes

- 9ec4841: Scaffolded demo `tasks` feature ships i18n keys, client translations, and list edit rowAction so `bun dev` boots on current validators.
  - @cosmicdrift/kumiko-framework@0.156.1
  - @cosmicdrift/kumiko-bundled-features@0.156.1
  - @cosmicdrift/kumiko-server-runtime@0.156.1

## 0.156.0

### Patch Changes

- Updated dependencies [c7ca222]
- Updated dependencies [77ea09f]
  - @cosmicdrift/kumiko-framework@0.156.0
  - @cosmicdrift/kumiko-bundled-features@0.156.0
  - @cosmicdrift/kumiko-server-runtime@0.156.0

## 0.155.1

### Patch Changes

- 36e30da: infra#285/#286 triage: rename `ScanWarning.reason` to `.message` (a `console.warn` display string, not a wire error code) — `guard-error-reasons` now actually scans this package instead of silently skipping it.
- Updated dependencies [69ac999]
  - @cosmicdrift/kumiko-server-runtime@0.155.1
  - @cosmicdrift/kumiko-bundled-features@0.155.1
  - @cosmicdrift/kumiko-framework@0.155.1

## 0.155.0

### Patch Changes

- Updated dependencies [137f31a]
  - @cosmicdrift/kumiko-framework@0.155.0
  - @cosmicdrift/kumiko-bundled-features@0.155.0
  - @cosmicdrift/kumiko-server-runtime@0.155.0

## 0.154.2

### Patch Changes

- Updated dependencies [05c3e11]
  - @cosmicdrift/kumiko-framework@0.154.2
  - @cosmicdrift/kumiko-bundled-features@0.154.2
  - @cosmicdrift/kumiko-server-runtime@0.154.2

## 0.154.1

### Patch Changes

- Updated dependencies [618be61]
  - @cosmicdrift/kumiko-bundled-features@0.154.1
  - @cosmicdrift/kumiko-server-runtime@0.154.1
  - @cosmicdrift/kumiko-framework@0.154.1

## 0.154.0

### Patch Changes

- Updated dependencies [0d30bf7]
- Updated dependencies [e40a980]
  - @cosmicdrift/kumiko-framework@0.154.0
  - @cosmicdrift/kumiko-bundled-features@0.154.0
  - @cosmicdrift/kumiko-server-runtime@0.154.0

## 0.153.0

### Patch Changes

- caed246: Extract `@cosmicdrift/kumiko-server-runtime` as a new package carrying `runProdApp` and its
  production-boot dependencies (compose-features, boot seeding/crypto/job-logger,
  extra-routes-deps, pii-boot-gate, static-file serving, prod bundle build, session-wiring).

  `@cosmicdrift/kumiko-dev-server` now depends on `kumiko-server-runtime` for these shared
  pieces instead of bundling them directly, and no longer exports `runProdApp` or
  `compose-features` from its own subpaths — apps must import those from
  `@cosmicdrift/kumiko-server-runtime` (see the package's README/exports). This is a breaking
  change for anyone importing `runProdApp`/`composeFeatures` from `@cosmicdrift/kumiko-dev-server`
  directly; `runDevApp` and the rest of `kumiko-dev-server`'s public API are unaffected.

  The net effect: a production app that only needs `runProdApp` no longer pulls `ts-morph` and
  the scaffolding/codegen toolchain into its `node_modules`.

- Updated dependencies [caed246]
  - @cosmicdrift/kumiko-server-runtime@0.153.0
  - @cosmicdrift/kumiko-framework@0.153.0
  - @cosmicdrift/kumiko-bundled-features@0.153.0

## 0.152.0

### Patch Changes

- Updated dependencies [e32807e]
- Updated dependencies [3dd1f99]
  - @cosmicdrift/kumiko-framework@0.152.0
  - @cosmicdrift/kumiko-bundled-features@0.152.0

## 0.151.1

### Patch Changes

- Updated dependencies [5c1dc93]
  - @cosmicdrift/kumiko-framework@0.151.1
  - @cosmicdrift/kumiko-bundled-features@0.151.1

## 0.151.0

### Patch Changes

- Updated dependencies [ca4edbf]
- Updated dependencies [624dcc5]
- Updated dependencies [97ca76d]
  - @cosmicdrift/kumiko-framework@0.151.0
  - @cosmicdrift/kumiko-bundled-features@0.151.0

## 0.150.0

### Minor Changes

- 0e4cec9: Fix-Batch aus dem PR-Review-Prozess (Quellen: #1035, #1036, #1037, #1041, #1042,
  #1043, #1049, #1050, #1052, #1053, #1056, #1064, #1034).

  - `@cosmicdrift/kumiko-framework/engine` exportiert neu `isEncryptedAtRest(def)` —
    ein Config-Key gilt als verschlüsselt wenn `encrypted: true` ODER
    `backing: "secrets"` gesetzt ist. Ersetzt drei bisher unabhängig abweichende
    Ableitungen (feature-manifest.ts, cascade/values.query.ts) und schließt eine
    Boot-Validator-Lücke: `computed`/`allowPerRequest` auf einem
    `backing: "secrets"`-Key failt jetzt am Boot statt zur Laufzeit durchzurutschen.
  - `RunProdAppOptions` bekommt `observabilityOptions` (Passthrough zur
    Auto-Instrumentation) — vorher nur über den Low-Level-Entrypoint erreichbar.
  - `@cosmicdrift/kumiko-bundled-features/auth-mfa`: `currentTotpCode` (Test-Hook,
    nie ein Runtime-Helper) zieht aus dem Haupt-Barrel in einen neuen
    `./auth-mfa/testing`-Subpath — Import-Pfad ändert sich für Tests, die den
    Live-Code direkt aus einem Secret ableiten wollen.
  - MFA-Enrollment-UI: `mfa-enable-screen.tsx` importiert `qrcode/lib/browser`
    statt `qrcode` (vermeidet Node-only Deps wie yargs/pngjs im Client-Bundle;
    Bundle-Impact lokal nicht verifiziert), fängt Fehler jetzt in try/catch statt
    den Busy-State hängen zu lassen. `mfa-verify-screen.tsx` bekommt ein
    optionales `onCancel`, damit dead-end-Fehler (challenge_expired,
    too_many_attempts) einen Weg zurück zum Login haben.
  - Diverse Low-Sev-Fixes: base32-Decode toleriert `=`-Padding und validiert
    Restbits, Rate-Limit-Fix im public-share-token-Recipe (ip+handler statt
    user+handler bei openToAll), i18n-Lücken (mfa_not_supported-Key,
    styleguide-Sample-Übersetzungen), tote Kommentar-Blöcke gekürzt,
    password-hashing-Imports innerhalb bundled-features auf die tatsächliche
    `shared/`-Quelle umgestellt (Barrel-Re-Export in `auth-email-password`
    bewusst NICHT entfernt — bleibt als öffentlicher Re-Export bestehen, da eine
    Entfernung ein Breaking Change für published Consumers wäre und ein eigenes
    Deprecation-Fenster braucht).

### Patch Changes

- Updated dependencies [216870d]
- Updated dependencies [0e4cec9]
- Updated dependencies [aeb79fa]
  - @cosmicdrift/kumiko-bundled-features@0.150.0
  - @cosmicdrift/kumiko-framework@0.150.0

## 0.149.2

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.149.2
- @cosmicdrift/kumiko-framework@0.149.2

## 0.149.1

### Patch Changes

- Updated dependencies [637b599]
  - @cosmicdrift/kumiko-bundled-features@0.149.1
  - @cosmicdrift/kumiko-framework@0.149.1

## 0.149.0

### Patch Changes

- Updated dependencies [ab7e41e]
- Updated dependencies [9a463ec]
  - @cosmicdrift/kumiko-bundled-features@0.149.0
  - @cosmicdrift/kumiko-framework@0.149.0

## 0.148.0

### Patch Changes

- Updated dependencies [c7600c7]
- Updated dependencies [cb5612d]
  - @cosmicdrift/kumiko-bundled-features@0.148.0
  - @cosmicdrift/kumiko-framework@0.148.0

## 0.147.3

### Patch Changes

- Updated dependencies [0f0f675]
  - @cosmicdrift/kumiko-bundled-features@0.147.3
  - @cosmicdrift/kumiko-framework@0.147.3

## 0.147.2

### Patch Changes

- Updated dependencies [3f121df]
- Updated dependencies [dfb3c26]
- Updated dependencies [c007b76]
  - @cosmicdrift/kumiko-framework@0.147.2
  - @cosmicdrift/kumiko-bundled-features@0.147.2

## 0.147.1

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.147.1
- @cosmicdrift/kumiko-framework@0.147.1

## 0.147.0

### Minor Changes

- bdc5e27: Add `./observability` subpath export to `@cosmicdrift/kumiko-framework` (the public barrel existed but wasn't wired into the exports map) and additive `observability`/`metrics` pass-through options to `runProdApp` (`@cosmicdrift/kumiko-dev-server`). Apps that don't set these keep the existing Noop-provider/no-`/metrics` behavior unchanged.

  Prep work for publicstatus#91 (Job-Queue-Lane-Alert needs a real Prometheus meter — publicstatus currently exposes no `/metrics` endpoint at all).

### Patch Changes

- Updated dependencies [bdc5e27]
- Updated dependencies [c93de1a]
  - @cosmicdrift/kumiko-framework@0.147.0
  - @cosmicdrift/kumiko-bundled-features@0.147.0

## 0.146.4

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.146.4
- @cosmicdrift/kumiko-framework@0.146.4

## 0.146.3

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.146.3
- @cosmicdrift/kumiko-framework@0.146.3

## 0.146.2

### Patch Changes

- Updated dependencies [cc25fd7]
  - @cosmicdrift/kumiko-bundled-features@0.146.2
  - @cosmicdrift/kumiko-framework@0.146.2

## 0.146.1

### Patch Changes

- Updated dependencies [706cea7]
  - @cosmicdrift/kumiko-framework@0.146.1
  - @cosmicdrift/kumiko-bundled-features@0.146.1

## 0.146.0

### Patch Changes

- Updated dependencies [e605b4f]
- Updated dependencies [b00c3ed]
- Updated dependencies [3bb719a]
  - @cosmicdrift/kumiko-bundled-features@0.146.0
  - @cosmicdrift/kumiko-framework@0.146.0

## 0.145.1

### Patch Changes

- 8367193: Scaffolded apps now typecheck cleanly out of the box.

  - Add `@types/react` + `@types/react-dom` to the generated app's devDependencies (fixes ~900 TS7xxx errors from untyped React/JSX).
  - Generated `src/client.tsx` wraps `DefaultAppShell` in a local `AppShell` that supplies the required `brand` prop, so `createKumikoApp({ shell })` typechecks against the renderer signature (fixes the TS2322 "Property 'brand' is missing" errors).
  - Post-create next-steps banner is now English.
  - @cosmicdrift/kumiko-framework@0.145.1
  - @cosmicdrift/kumiko-bundled-features@0.145.1

## 0.145.0

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.145.0
- @cosmicdrift/kumiko-framework@0.145.0

## 0.144.0

### Patch Changes

- Updated dependencies [c7d0ef8]
  - @cosmicdrift/kumiko-framework@0.144.0
  - @cosmicdrift/kumiko-bundled-features@0.144.0

## 0.143.1

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.143.1
- @cosmicdrift/kumiko-framework@0.143.1

## 0.143.0

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.143.0
- @cosmicdrift/kumiko-framework@0.143.0

## 0.142.0

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.142.0
- @cosmicdrift/kumiko-framework@0.142.0

## 0.141.0

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.141.0
- @cosmicdrift/kumiko-framework@0.141.0

## 0.140.0

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.140.0
- @cosmicdrift/kumiko-framework@0.140.0

## 0.139.0

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.139.0
- @cosmicdrift/kumiko-framework@0.139.0

## 0.138.0

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.138.0
- @cosmicdrift/kumiko-framework@0.138.0

## 0.137.0

### Patch Changes

- Updated dependencies [fdd7c40]
  - @cosmicdrift/kumiko-framework@0.137.0
  - @cosmicdrift/kumiko-bundled-features@0.137.0

## 0.136.1

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.136.1
- @cosmicdrift/kumiko-framework@0.136.1

## 0.136.0

### Patch Changes

- Updated dependencies [f5a7f51]
  - @cosmicdrift/kumiko-framework@0.136.0
  - @cosmicdrift/kumiko-bundled-features@0.136.0

## 0.135.0

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.135.0
- @cosmicdrift/kumiko-framework@0.135.0

## 0.134.0

### Patch Changes

- Updated dependencies [9eab762]
  - @cosmicdrift/kumiko-framework@0.134.0
  - @cosmicdrift/kumiko-bundled-features@0.134.0

## 0.133.0

### Patch Changes

- Updated dependencies [9521906]
  - @cosmicdrift/kumiko-framework@0.133.0
  - @cosmicdrift/kumiko-bundled-features@0.133.0

## 0.132.0

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.132.0
- @cosmicdrift/kumiko-framework@0.132.0

## 0.131.0

### Minor Changes

- ce77f02: `kumiko add feature` scaffoldet die volle App-Feature-Konvention (constants.ts, i18n.ts mit Boot-Pflichtkeys, schema/, web/-Client-Stub, validateBoot-Test) statt nur feature.ts+index.ts. Referenz-Doku: docs/reference/app-feature-structure.md.

### Patch Changes

- Updated dependencies [99008c9]
- Updated dependencies [d814026]
  - @cosmicdrift/kumiko-framework@0.131.0
  - @cosmicdrift/kumiko-bundled-features@0.131.0

## 0.130.2

### Patch Changes

- Updated dependencies [98ed535]
  - @cosmicdrift/kumiko-bundled-features@0.130.2
  - @cosmicdrift/kumiko-framework@0.130.2

## 0.130.1

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.130.1
- @cosmicdrift/kumiko-framework@0.130.1

## 0.130.0

### Minor Changes

- bb715dd: Add composable SaaS stack presets (`composeStacks`) and `setupTestStackFromFeatures` test helper.

### Patch Changes

- @cosmicdrift/kumiko-framework@0.130.0
- @cosmicdrift/kumiko-bundled-features@0.130.0

## 0.129.0

### Patch Changes

- Updated dependencies [3247676]
  - @cosmicdrift/kumiko-framework@0.129.0
  - @cosmicdrift/kumiko-bundled-features@0.129.0

## 0.128.0

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.128.0
- @cosmicdrift/kumiko-framework@0.128.0

## 0.127.0

### Patch Changes

- f5d37a1: Harden admin operator UI: stricter boot i18n/entityList validation, job run logger wiring, audit/job filters, shell breadcrumbs, and bundled entityList/i18n standards.
- Updated dependencies [f5d37a1]
  - @cosmicdrift/kumiko-framework@0.127.0
  - @cosmicdrift/kumiko-bundled-features@0.127.0

## 0.126.0

### Patch Changes

- Updated dependencies [0c482c3]
  - @cosmicdrift/kumiko-framework@0.126.0
  - @cosmicdrift/kumiko-bundled-features@0.126.0

## 0.125.2

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.125.2
- @cosmicdrift/kumiko-framework@0.125.2

## 0.125.1

### Patch Changes

- 8b21e66: dev-server: `define.ts`-Codegen für `TypedDispatcher`/`WriteHandlerQn` reexportierte den Typ nur (`export type { X } from "..."`), ohne ihn lokal zu binden — mit `verbatimModuleSyntax: true` (Standard-tsconfig aller Apps) brach das den eigenen `TypedDispatcher`-Typ mit "Cannot find name 'WriteHandlerQn'". Jetzt `import type` + separater `export type`-Reexport.
  - @cosmicdrift/kumiko-framework@0.125.1
  - @cosmicdrift/kumiko-bundled-features@0.125.1

## 0.125.0

### Patch Changes

- Updated dependencies [8d1353b]
  - @cosmicdrift/kumiko-bundled-features@0.125.0
  - @cosmicdrift/kumiko-framework@0.125.0

## 0.124.0

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.124.0
- @cosmicdrift/kumiko-framework@0.124.0

## 0.123.3

### Patch Changes

- Updated dependencies [57ebd1d]
  - @cosmicdrift/kumiko-bundled-features@0.123.3
  - @cosmicdrift/kumiko-framework@0.123.3

## 0.123.2

### Patch Changes

- Updated dependencies [581a3b6]
  - @cosmicdrift/kumiko-bundled-features@0.123.2
  - @cosmicdrift/kumiko-framework@0.123.2

## 0.123.1

### Patch Changes

- Updated dependencies [cf63778]
  - @cosmicdrift/kumiko-bundled-features@0.123.1
  - @cosmicdrift/kumiko-framework@0.123.1

## 0.123.0

### Patch Changes

- b0e70a7: headless: new `html` tagged template + `raw()`/`RawHtml` — auto-escapes every interpolation, `raw()` marks prerendered markup, nested `html` fragments compose without double-escaping. Structural companion to the new HTML-escape guard (infra#201).

  Hardening from the guard's first run: apex JSON-LD `<script>` block serializes `<` as `<` (no `</script>` breakout), dev-server `injectSchema` does the same for `window.__KUMIKO_SCHEMA__`; apex/page-render prerendered fragments renamed to the `*Html` convention.

- Updated dependencies [b0e70a7]
  - @cosmicdrift/kumiko-bundled-features@0.123.0
  - @cosmicdrift/kumiko-framework@0.123.0

## 0.122.5

### Patch Changes

- Updated dependencies [837e3b3]
  - @cosmicdrift/kumiko-bundled-features@0.122.5
  - @cosmicdrift/kumiko-framework@0.122.5

## 0.122.4

### Patch Changes

- Updated dependencies [2dd0d9e]
  - @cosmicdrift/kumiko-framework@0.122.4
  - @cosmicdrift/kumiko-bundled-features@0.122.4

## 0.122.3

### Patch Changes

- Updated dependencies [1693324]
  - @cosmicdrift/kumiko-framework@0.122.3
  - @cosmicdrift/kumiko-bundled-features@0.122.3

## 0.122.2

### Patch Changes

- Updated dependencies [a9a6d80]
  - @cosmicdrift/kumiko-framework@0.122.2
  - @cosmicdrift/kumiko-bundled-features@0.122.2

## 0.122.1

### Patch Changes

- Updated dependencies [8665f63]
  - @cosmicdrift/kumiko-framework@0.122.1
  - @cosmicdrift/kumiko-bundled-features@0.122.1

## 0.122.0

### Patch Changes

- Updated dependencies [e069b64]
- Updated dependencies [446f933]
- Updated dependencies [e069b64]
  - @cosmicdrift/kumiko-bundled-features@0.122.0
  - @cosmicdrift/kumiko-framework@0.122.0

## 0.121.1

### Patch Changes

- Updated dependencies [0af1fe1]
  - @cosmicdrift/kumiko-framework@0.121.1
  - @cosmicdrift/kumiko-bundled-features@0.121.1

## 0.121.0

### Patch Changes

- Updated dependencies [b679dc1]
  - @cosmicdrift/kumiko-framework@0.121.0
  - @cosmicdrift/kumiko-bundled-features@0.121.0

## 0.120.0

### Patch Changes

- Updated dependencies [29fbdc5]
- Updated dependencies [c22b711]
- Updated dependencies [433c060]
  - @cosmicdrift/kumiko-framework@0.120.0
  - @cosmicdrift/kumiko-bundled-features@0.120.0

## 0.119.0

### Minor Changes

- b01a4d2: Blind index for PII equality lookups + hard PII boot gate (#818, PRs #819/#821/#822/#823 + this one).

  **BREAKING for apps that mount PII-annotated features (user, tenant, sessions, …) without a KMS:** `runProdApp` now ABORTS boot instead of warning. Either wire `kms: createPgKmsAdapter({ databaseUrl, platformKek })` (plus `blindIndexKey`, env `KUMIKO_BLIND_INDEX_KEY`) or acknowledge explicitly with `allowPlaintextPii: "<reason>"` until your KMS is provisioned. Apps with their own `r.unmanagedTable` stores carrying subject annotations must encrypt on write (`encryptForDirectWrite`) and declare `piiEncryptedOnWrite: true`, or boot fails.

  New: `lookupable: true` on pii text fields maintains an HMAC blind-index column so equality lookups (login by email, dedup checks, invites, password reset) keep working on encrypted columns — query compilers rewrite `eq` filters to `(col = $1 OR col_bidx = $2)`, rollout-neutral for plaintext legacy rows. `user.email` and `tenant-invitation.email` are lookupable; `api-token.name` is `userOwned`; `config.userId`/`notification-preference.userId` are declared `allowPlaintext` (pseudonymous FKs). All bundled read paths that hand stored PII to mails, responses, comparisons or lookups decrypt via the new `decryptStoredPii` helper (13 fixed call sites — with a KMS active, all three invite-accept branches and password-reset mails were previously broken). GDPR exports decrypt every `kumiko-pii:` value centrally. Runtime tripwires: a PII ciphertext in a JSON API response is a loud 500 in dev/test and redacted+logged in prod; outgoing mail to a ciphertext recipient is always refused. Executor write-response echoes (`event.payload`) now carry plaintext (the persisted event log is unchanged). `runDevApp` accepts `kms` + `blindIndexKey` to exercise the full crypto path locally.

- 6ffb71e: Crypto-shredding phase C — event-store PII envelope engine (#724): fields annotated `pii` / `userOwned` / `tenantOwned` are encrypted with the erase subject's DEK at the same executor hook points as `encrypted: true`. Storage format `kumiko-pii:v1:<subjectKey>:<base64(iv|tag|ct)>` names the subject inline; event payload AND projection row carry ciphertext (live == rebuild by construction), legacy plaintext passes through on read. Subject keys are created on first write; reads after `eraseKey` render the `[[erased]]` sentinel; writes to an erased subject fail. `runProdApp({ kms })` wires the engine — without an adapter it stays off (plaintext, pre-phase-C behavior) and boot warns; the hard gate ships with the prod-grade PgKmsAdapter (phase E). Also: `forget()` now re-encrypts `previous` like `delete()` (plaintext of encrypted/pii fields no longer lands in the forgotten event), `userOwned.ownerField` accepts text fields (ES userId-by-convention), and `user-session.ip/userAgent` + `tenant-invitation.invitedBy` annotations now name the referenced user as their subject.

### Patch Changes

- Updated dependencies [b01a4d2]
- Updated dependencies [53da660]
- Updated dependencies [6ffb71e]
- Updated dependencies [02670c9]
  - @cosmicdrift/kumiko-framework@0.119.0
  - @cosmicdrift/kumiko-bundled-features@0.119.0

## 0.118.0

### Patch Changes

- Updated dependencies [c5ed4f0]
  - @cosmicdrift/kumiko-framework@0.118.0
  - @cosmicdrift/kumiko-bundled-features@0.118.0

## 0.117.0

### Minor Changes

- e5bae38: Crypto-shredding phase A — kms-adapter foundation (#724): new `@cosmicdrift/kumiko-framework/crypto` module with the `KmsAdapter` contract (user/tenant `SubjectId`, `local-key` vs `remote-crypto` capability modes for the later Vault transit adapter, `KeyErased`/`KeyNotFound`/`KeyAlreadyExists` errors) plus `InMemoryKmsAdapter` and a reusable adapter contract test suite. Erased subjects keep a tombstone — `createKey` after `eraseKey` throws, so forget cannot be undone by re-keying. `runProdApp({ kms })` exposes the adapter as `ctx.kms` and health-gates boot (an app configured for crypto-shredding refuses to start against an unreachable key store). No behavior change for apps that don't pass the option.

### Patch Changes

- Updated dependencies [e5bae38]
- Updated dependencies [03809b9]
  - @cosmicdrift/kumiko-framework@0.117.0
  - @cosmicdrift/kumiko-bundled-features@0.117.0

## 0.116.1

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.116.1
- @cosmicdrift/kumiko-framework@0.116.1

## 0.116.0

### Patch Changes

- Updated dependencies [d9bb774]
- Updated dependencies [ef58e34]
  - @cosmicdrift/kumiko-bundled-features@0.116.0
  - @cosmicdrift/kumiko-framework@0.116.0

## 0.115.1

### Patch Changes

- Updated dependencies [7054c74]
  - @cosmicdrift/kumiko-framework@0.115.1
  - @cosmicdrift/kumiko-bundled-features@0.115.1

## 0.115.0

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.115.0
- @cosmicdrift/kumiko-framework@0.115.0

## 0.114.0

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.114.0
- @cosmicdrift/kumiko-framework@0.114.0

## 0.113.1

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.113.1
- @cosmicdrift/kumiko-framework@0.113.1

## 0.113.0

### Patch Changes

- Updated dependencies [ba5053b]
  - @cosmicdrift/kumiko-framework@0.113.0
  - @cosmicdrift/kumiko-bundled-features@0.113.0

## 0.112.1

### Patch Changes

- Updated dependencies [0b9eb9a]
  - @cosmicdrift/kumiko-framework@0.112.1
  - @cosmicdrift/kumiko-bundled-features@0.112.1

## 0.112.0

### Patch Changes

- Updated dependencies [3714822]
  - @cosmicdrift/kumiko-framework@0.112.0
  - @cosmicdrift/kumiko-bundled-features@0.112.0

## 0.111.0

### Minor Changes

- 340acef: Unified encryption: encrypted config keys and encrypted entity fields now use
  the same versioned envelope mechanism as `ctx.secrets` (DEK per value, KEK from
  `KUMIKO_SECRETS_MASTER_KEY_V<n>`), making key rotation possible everywhere.

  - New `createEnvelopeCipher` (framework/secrets): JSON `StoredEnvelope` in TEXT
    columns, format detection, decrypt-only legacy fallback, shared DEK cache.
    `MasterKeyProvider.wrapDek/unwrapDek` gained an optional `KeyScope` param
    (BYOK hook; env provider ignores it).
  - Config: `ConfigResolverOptions.encryption` → `cipher` (EnvelopeCipher);
    reading an encrypted key without a cipher now THROWS instead of silently
    returning the ciphertext as the value. New manual `config:reencrypt` job
    migrates legacy `CONFIG_ENCRYPTION_KEY` rows and rotates old kekVersions.
  - Entity fields: `ENCRYPTION_KEY` singleton replaced by boot-injected cipher
    (`configureEntityFieldEncryption`); executor encrypt/decrypt paths are async;
    boot validation now probes keyring availability (malformed keys fail at
    boot). GDPR export decrypts encrypted fields (or emits an explicit
    `[encrypted:unavailable]` marker) instead of leaking ciphertext.
  - run{Prod,Dev}App auto-wire the cipher + `masterKeyProvider` from the
    environment; `CONFIG_ENCRYPTION_KEY` / `ENCRYPTION_KEY` remain supported as
    decrypt-only fallbacks until the reencrypt job has run.
  - `createEncryptionProvider` is deprecated (legacy decrypt-only). Tests:
    `createTestEnvelopeCipher` / `createTestMasterKeyProvider` in
    framework/testing.

  Migration: provision `KUMIKO_SECRETS_MASTER_KEY_V1`, deploy, run
  `config:reencrypt`, verify `failed: 0`, then drop the legacy env keys.

### Patch Changes

- Updated dependencies [340acef]
  - @cosmicdrift/kumiko-framework@0.111.0
  - @cosmicdrift/kumiko-bundled-features@0.111.0

## 0.110.0

### Patch Changes

- Updated dependencies [3fa4673]
  - @cosmicdrift/kumiko-framework@0.110.0
  - @cosmicdrift/kumiko-bundled-features@0.110.0

## 0.109.0

### Patch Changes

- Updated dependencies [b127293]
  - @cosmicdrift/kumiko-bundled-features@0.109.0
  - @cosmicdrift/kumiko-framework@0.109.0

## 0.108.0

### Patch Changes

- Updated dependencies [d1b91b1]
  - @cosmicdrift/kumiko-bundled-features@0.108.0
  - @cosmicdrift/kumiko-framework@0.108.0

## 0.107.0

### Patch Changes

- Updated dependencies [64ff082]
- Updated dependencies [3ff6025]
  - @cosmicdrift/kumiko-framework@0.107.0
  - @cosmicdrift/kumiko-bundled-features@0.107.0

## 0.106.0

### Minor Changes

- d6fbd00: Personal Access Tokens: long-lived, revocable bearer credentials for headless HTTP-API access.

  - New `personal-access-tokens` bundled-feature: `read_api_tokens` direct-write store, SHA-256 token hashing, show-once mint, `create`/`revoke`/`mine`/`available-scopes` handlers, and a mountable `PatTokensScreen` web UI (`personalAccessTokensClient()`).
  - Framework auth seam: bearer tokens prefixed `kpat_` resolve via a new `patResolver` (before jwt.verify) into a `SessionUser`; roles are resolved live per request (not snapshotted). Config-driven scopes (app declares named QN-glob bundles) are enforced fail-closed at the API boundary. Optional per-token rate limiting.
  - `runProdApp`/`runDevApp` auto-wire the resolver + rate limiter when the feature is mounted. All new `AuthRoutesConfig`/`SessionUser` fields are optional — no change for apps that don't mount it.

### Patch Changes

- Updated dependencies [7944923]
- Updated dependencies [d6fbd00]
  - @cosmicdrift/kumiko-framework@0.106.0
  - @cosmicdrift/kumiko-bundled-features@0.106.0

## 0.105.2

### Patch Changes

- Updated dependencies [a305251]
- Updated dependencies [a305251]
  - @cosmicdrift/kumiko-bundled-features@0.105.2
  - @cosmicdrift/kumiko-framework@0.105.2

## 0.105.1

### Patch Changes

- Updated dependencies [4f6e001]
  - @cosmicdrift/kumiko-bundled-features@0.105.1
  - @cosmicdrift/kumiko-framework@0.105.1

## 0.105.0

### Patch Changes

- Updated dependencies [1918250]
  - @cosmicdrift/kumiko-framework@0.105.0
  - @cosmicdrift/kumiko-bundled-features@0.105.0

## 0.104.0

### Minor Changes

- a3c973e: auth-email-password: migrate the tenant-invite flow off its app callback onto the `delivery` system, completing the #562 migration (all four magic-link flows now mail via `ctx.notify`).

  `invite-create` now dispatches the invite mail itself via `ctx.notify` (delivery), like reset/verify/signup — and no longer returns the token in its result, so a tenant admin can't see or accept with the invitee's token. `delivery` is now a hard boot requirement when invite is mounted.

  Breaking:

  - `InviteConfig` (framework auth-routes) drops `sendInviteEmail` / `appAcceptUrl` — only the three accept handlers remain.
  - `InviteOptions` / dev-server `InviteSetup` carry `appUrl` (+ optional `appName` / `locale`) instead of the callback.
  - `InviteCreateData` no longer includes `token`.
  - `renderInviteEmail` returns structured `AuthMailContent` (was `RenderedEmail`); `RenderInviteEmailArgs` switches `inviteUrl` → `url`.
  - `createAuthMailerConfig` / `AuthMailerConfig` / `CreateAuthMailerConfigArgs` are removed (invite was the last callback consumer); `RenderedEmail` is removed. `AuthPaths` / `DEFAULT_AUTH_PATHS` / `makeAuthPaths` keep their public names (moved to a dedicated module).

  Mount `delivery()` + a mail channel + a transport instead of wiring `sendInviteEmail`.

### Patch Changes

- Updated dependencies [a3c973e]
  - @cosmicdrift/kumiko-framework@0.104.0
  - @cosmicdrift/kumiko-bundled-features@0.104.0

## 0.103.0

### Minor Changes

- 961d0bb: auth-email-password: migrate the magic-link mail flows (password-reset, email-verification, signup) off app-supplied `send*Email` callbacks onto the `delivery` system (#562).

  `ctx.notify` is now wired in production: `runProdApp` / `runDevApp` build a `DeliveryService` and bind it as the dispatcher's per-user `_notifyFactory` when the `delivery` feature is mounted (previously only tests wired it, so every production notification was silently dropped). The three flows' request handlers now render structured content and dispatch via `ctx.notify({ route: { email }, priority: "critical" })`; `delivery` becomes a hard boot-time requirement when any of them is mounted.

  Breaking for app authors who wired these flows by hand:

  - `PasswordResetConfig` / `EmailVerificationConfig` / `SignupConfig` (framework auth-routes) no longer take `sendResetEmail` / `appResetUrl` / `sendVerificationEmail` / `appVerifyUrl` / `sendActivationEmail` / `appActivationUrl` — they shrink to `{ requestHandler, confirmHandler }`.
  - `PasswordResetOptions` / `EmailVerificationOptions` / `SignupOptions` (and the dev-server `*Setup` wrappers) now carry `appUrl` (+ optional `appName` / `locale`) instead of the callback; `signup` now requires `appUrl`.
  - `createAuthMailerConfig` / `AuthMailerConfig` shrink to invite only.
  - `renderActivationEmail` now returns structured `AuthMailContent` (was `RenderedEmail`); `RenderActivationEmailArgs` is removed (use `RenderTokenContentArgs`).

  Mount `delivery()` + a mail channel + a transport instead of writing the reset/verify/signup mail callbacks. Tenant invite is unchanged (still callback-based).

### Patch Changes

- Updated dependencies [961d0bb]
  - @cosmicdrift/kumiko-framework@0.103.0
  - @cosmicdrift/kumiko-bundled-features@0.103.0

## 0.102.2

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.102.2
- @cosmicdrift/kumiko-framework@0.102.2

## 0.102.1

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.102.1
- @cosmicdrift/kumiko-framework@0.102.1

## 0.102.0

### Patch Changes

- 0b90d0a: Auto-wired `secrets` no longer crashes boot when no KEK is available

  `buildBootExtraContext` now only auto-wires `ctx.secrets` when the `secrets` feature is mounted AND a key is actually available — either a `masterKey` override or a `KUMIKO_SECRETS_MASTER_KEY_V<n>` env var. Without one it skips the wiring instead of eagerly constructing an env master-key provider that throws. This unblocks dev servers that supply their own DEV key via explicit `extraContext.secrets` (the env KEK isn't set in dev); their explicit wiring wins. Production with a configured KEK is unchanged, and a genuinely missing prod KEK is still caught by `secretsEnvSchema` at boot.

- Updated dependencies [020d5e8]
  - @cosmicdrift/kumiko-framework@0.102.0
  - @cosmicdrift/kumiko-bundled-features@0.102.0

## 0.101.0

### Minor Changes

- a32f591: App-shell hoist (boot-wiring + presets): less per-app bootstrap duplication

  `runProdApp` now provides framework defaults that apps override only for the exception:

  - Auto-wires `textContent` (always) and `secrets` (when the `secrets` feature is mounted) into the AppContext — apps drop their hand-rolled extraContext factory. New optional `masterKey?` override for KMS backends instead of the env KEK provider.
  - New `auth.mail` block builds all four auth-mail flows (password-reset, email-verification, signup, invite) from an env-derived SMTP transport + standard templates, replacing the per-app SMTP block + `createAuthMailerConfig` wrapper + `AUTH_PATHS` plucking. Null-transport guard preserved (no `SMTP_HOST` → flows stay unwired); explicit per-flow setups still win.

  New helpers:

  - `createSmtpTransportFromEnv(env, { fallbackFrom })` (channel-email).
  - `seedLegalContentFromJson(db, blocks)` (text-content) — centralises the legal-block seed loop with the load-bearing `ifExists: "update"`.
  - `dsgvoSelfServiceFeatures(opts?)` (new `presets` entry) — the five-feature DSGVO + account-self-service chain in dependency order.
  - `DEFAULT_AUTH_PATHS` + `makeAuthPaths()`; `createAuthMailerConfig`'s `paths` argument is now optional (defaults to `DEFAULT_AUTH_PATHS`).
  - `SECRETS_FEATURE_NAME` constant.

  Additive and backward-compatible — existing apps that pass explicit wiring keep working unchanged.

- ab82597: runDevApp parity with runProdApp's app-shell hoist

  `runDevApp` now supports the same `auth.mail` convenience block and auto-wires `textContent` (always) + `secrets` (feature-gated) into the dev AppContext, plus a `masterKey?` override — so an app's `bin/server.ts` drops the same SMTP block, auth-mailer wrapper, and provider wiring as its `bin/main.ts`. `resolveAuthMail` is now generic over the prod/dev auth-option types, and the shared `AuthMailOptions` type is exported. Additive and backward-compatible.

### Patch Changes

- a9f5b75: `runProdApp` now wires sessions **secure-by-default**: mounting `createSessionsFeature()`
  turns on server-side session revocation + `sessionStrictMode` automatically, instead of
  _also_ requiring an explicit `auth.sessions`. Apps that mounted the sessions feature but
  never set `auth.sessions` — so their logout / password-reset never actually revoked any
  JWT — are now correct without a code change. `auth.sessions` still overrides the config,
  and the new `auth.sessions: false` is the explicit opt-out (back to stateless JWTs).
- Updated dependencies [a32f591]
  - @cosmicdrift/kumiko-bundled-features@0.101.0
  - @cosmicdrift/kumiko-framework@0.101.0

## 0.100.0

### Patch Changes

- Updated dependencies [aaf890e]
- Updated dependencies [17b44b3]
  - @cosmicdrift/kumiko-framework@0.100.0
  - @cosmicdrift/kumiko-bundled-features@0.100.0

## 0.99.0

### Patch Changes

- Updated dependencies [8146e5b]
  - @cosmicdrift/kumiko-framework@0.99.0
  - @cosmicdrift/kumiko-bundled-features@0.99.0

## 0.98.0

### Patch Changes

- Updated dependencies [4c39e11]
  - @cosmicdrift/kumiko-bundled-features@0.98.0
  - @cosmicdrift/kumiko-framework@0.98.0

## 0.97.1

### Patch Changes

- Updated dependencies [c5410a3]
  - @cosmicdrift/kumiko-framework@0.97.1
  - @cosmicdrift/kumiko-bundled-features@0.97.1

## 0.97.0

### Patch Changes

- Updated dependencies [4e2bd72]
  - @cosmicdrift/kumiko-framework@0.97.0
  - @cosmicdrift/kumiko-bundled-features@0.97.0

## 0.96.0

### Patch Changes

- Updated dependencies [38ed5f4]
  - @cosmicdrift/kumiko-bundled-features@0.96.0
  - @cosmicdrift/kumiko-framework@0.96.0

## 0.95.0

### Patch Changes

- Updated dependencies [23527e4]
- Updated dependencies [a236ed7]
- Updated dependencies [387f259]
- Updated dependencies [da32b71]
  - @cosmicdrift/kumiko-bundled-features@0.95.0
  - @cosmicdrift/kumiko-framework@0.95.0

## 0.94.0

### Patch Changes

- Updated dependencies [31a2abf]
  - @cosmicdrift/kumiko-framework@0.94.0
  - @cosmicdrift/kumiko-bundled-features@0.94.0

## 0.93.0

### Patch Changes

- Updated dependencies [37d0ea4]
  - @cosmicdrift/kumiko-framework@0.93.0
  - @cosmicdrift/kumiko-bundled-features@0.93.0

## 0.92.0

### Patch Changes

- Updated dependencies [6514695]
  - @cosmicdrift/kumiko-bundled-features@0.92.0
  - @cosmicdrift/kumiko-framework@0.92.0

## 0.91.0

### Patch Changes

- Updated dependencies [30d03de]
  - @cosmicdrift/kumiko-bundled-features@0.91.0
  - @cosmicdrift/kumiko-framework@0.91.0

## 0.90.3

### Patch Changes

- 9a90672: scaffold: generated `docker-compose.yml` now uses `postgres:18` (the project standard) instead of `postgres:17`.
  - @cosmicdrift/kumiko-framework@0.90.3
  - @cosmicdrift/kumiko-bundled-features@0.90.3

## 0.90.2

### Patch Changes

- Updated dependencies [5f623a9]
  - @cosmicdrift/kumiko-bundled-features@0.90.2
  - @cosmicdrift/kumiko-framework@0.90.2

## 0.90.1

### Patch Changes

- 04ec020: scaffold: ship a `docker-compose.yml` (Postgres 17 + Redis 7) with `kumiko new app`. The generated README already told users to run `docker compose up -d`, but no compose file was emitted — so the documented first-run path dead-ended. Ports and credentials match the `.env.example` `*_URL` defaults.
  - @cosmicdrift/kumiko-framework@0.90.1
  - @cosmicdrift/kumiko-bundled-features@0.90.1

## 0.90.0

### Patch Changes

- Updated dependencies [1712768]
  - @cosmicdrift/kumiko-bundled-features@0.90.0
  - @cosmicdrift/kumiko-framework@0.90.0

## 0.89.0

### Patch Changes

- ca33c52: HTTP-cache hardening + load reduction for the public-page caches (follow-up to the cache helpers in #630).

  - **`cachedResponse`: `If-None-Match` now decides alone.** Per RFC 7232 §3.3 a present `If-None-Match` makes `If-Modified-Since` irrelevant. Previously a mismatching ETag fell through to the `If-Modified-Since` branch and could still return a stale `304`. Benign in the current call sites (static ETags are mtime+size based, revision routes carry no `last-modified`), but now correct: ETag present → ETag alone.
  - **Multi-tenant `index.html` is served with `Vary: Host`.** `runProdApp`'s `hostDispatch` path picks the HTML file per Host and serves it `public`. Without `Vary: Host` a shared cache could key only on the URL; only the `max-age=0, must-revalidate` + per-Host ETag kept it from leaking one tenant's schema-injected shell to another. `Vary: Host` makes the isolation explicit instead of incidental, matching `managed-pages`.
  - **`legal-pages` / `managed-pages` cache for 60s.** Both served `public, max-age=0, must-revalidate`, so every request hit the origin to revalidate — and each `304` re-ran the content (and branding) query just to recompute the revision ETag. They now use `public, max-age=60, must-revalidate`: CDN/browser serve fresh for 60s without an origin round-trip, edits go live within 60s.

- Updated dependencies [be41f4d]
- Updated dependencies [8ae9ca3]
- Updated dependencies [ca33c52]
- Updated dependencies [dbc2c2d]
  - @cosmicdrift/kumiko-bundled-features@0.89.0
  - @cosmicdrift/kumiko-framework@0.89.0

## 0.88.0

### Patch Changes

- Updated dependencies [3ccc55e]
  - @cosmicdrift/kumiko-bundled-features@0.88.0
  - @cosmicdrift/kumiko-framework@0.88.0

## 0.87.3

### Patch Changes

- Updated dependencies [070c032]
  - @cosmicdrift/kumiko-framework@0.87.3
  - @cosmicdrift/kumiko-bundled-features@0.87.3

## 0.87.2

### Patch Changes

- b04ca86: Fix tenant privilege escalation via membership roles. `hasAccess` checks session roles flat with no notion of origin, so a platform-global role (`SystemAdmin`/`system`) landing in a tenant membership merged into the session and unlocked the SystemAdmin-gated, cross-tenant handler surface — a Tenant-Admin could invite `SystemAdmin` and the invitee gained platform-wide, cross-tenant access.

  Reject reserved/global roles (`system`, `SystemAdmin`, `all`, `anonymous`) at every tenant-membership write chokepoint: `seedTenantMembership` (covers the three invite-accept branches plus seeding), `add-member`, `update-member-roles`, and early in `invite-create`. The bootstrap path was already correct (SystemAdmin lives in global `users.roles`, never in a membership); this makes the invite path consistent.

  Also centralize the `tenantIdOverride` SystemAdmin gate into a new `crossTenantOverrideDenied` helper (exported from `@cosmicdrift/kumiko-framework/engine`), replacing the inline check duplicated across managed-pages, compliance-profiles, text-content and template-resolver so a future override handler can't skip it.

- Updated dependencies [b04ca86]
  - @cosmicdrift/kumiko-framework@0.87.2
  - @cosmicdrift/kumiko-bundled-features@0.87.2

## 0.87.1

### Patch Changes

- cb2abcd: Session bootstrap only mounts behind SessionAuthGate so public SPA gates (e.g. `/rechner`) no longer call `/api/auth/tenants`. Skip refresh when no `kumiko_csrf` cookie is present.
- Updated dependencies [cb2abcd]
  - @cosmicdrift/kumiko-bundled-features@0.87.1
  - @cosmicdrift/kumiko-framework@0.87.1

## 0.87.0

### Minor Changes

- c0cbfb5: Add HTTP cache helpers (`cachedResponse`, ETag computation, `CachePolicy`) to `@cosmicdrift/kumiko-framework/api` and wire them into prod static-fallback plus `legal-pages` / `managed-pages` public HTML routes.

### Patch Changes

- Updated dependencies [c0cbfb5]
  - @cosmicdrift/kumiko-framework@0.87.0
  - @cosmicdrift/kumiko-bundled-features@0.87.0

## 0.86.0

### Patch Changes

- e9feadd: fix(build): pino als RUNTIME_EXTERNAL — landet seit 0.83.0 (5xx-Logging) im Bundle und muss im Runtime-Container installiert sein
- Updated dependencies [0a80617]
  - @cosmicdrift/kumiko-framework@0.86.0
  - @cosmicdrift/kumiko-bundled-features@0.86.0

## 0.85.0

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.85.0
- @cosmicdrift/kumiko-framework@0.85.0

## 0.84.0

### Patch Changes

- Updated dependencies [189f0cb]
  - @cosmicdrift/kumiko-framework@0.84.0
  - @cosmicdrift/kumiko-bundled-features@0.84.0

## 0.83.0

### Patch Changes

- Updated dependencies [c2b7154]
- Updated dependencies [e36a2b0]
  - @cosmicdrift/kumiko-framework@0.83.0
  - @cosmicdrift/kumiko-bundled-features@0.83.0

## 0.82.0

### Patch Changes

- Updated dependencies [505f67c]
  - @cosmicdrift/kumiko-bundled-features@0.82.0
  - @cosmicdrift/kumiko-framework@0.82.0

## 0.81.1

### Patch Changes

- 9a798c5: Fix: any API handler reading `ctx.config` threw `errors.internal` in prod (first hit: the GDPR data-export download via `createFileProviderForTenant`). `runProdApp`/`runDevApp` wired `configResolver` into the AppContext but never `_configAccessorFactory`, so the dispatcher left `ctx.config` undefined. Boot now mints the factory from the **effective** resolver (an app-supplied configResolver override wins), restoring `ctx.config` for all handlers with dev/prod parity.
  - @cosmicdrift/kumiko-framework@0.81.1
  - @cosmicdrift/kumiko-bundled-features@0.81.1

## 0.81.0

### Patch Changes

- Updated dependencies [cf4d208]
  - @cosmicdrift/kumiko-bundled-features@0.81.0
  - @cosmicdrift/kumiko-framework@0.81.0

## 0.80.0

### Minor Changes

- 7e7e078: `scaffoldApp` now produces a bootable app out of the box. Three bugs the
  fresh-scaffold smoke uncovered after `bun create kumiko-app demo --yes &&
cd demo && bun install && bun dev`:

  - **`/client.js` 404 → blank SPA**: the default HTML referenced
    `/client.js` but `bin/dev.ts` never set `clientEntry`, so the dev-server
    had no bundle to serve. Scaffold now writes `src/client.tsx` (with
    `createKumikoApp({ shell: DefaultAppShell, clientFeatures:
[emailPasswordClient()] })`) and wires `clientEntry: "./src/client.tsx"`
    into `bin/dev.ts`. `@cosmicdrift/kumiko-renderer-web` is added as a
    scaffolded dependency.
  - **`Missing required env var: TEST_DATABASE_URL`**: `runDevApp →
setupTestStack` required `TEST_DATABASE_URL` but the template only
    listed `DATABASE_URL` (which `runProdApp` needs). `.env.example` now
    carries both with their respective comments.
  - **`[composeFeatures] "user/tenant/config/auth-email-password" already
auto-mounted` spam on every boot**: PR #599 stopped the
    `createRegistry` crash; this PR stops the warns at the source.
    `renderRunConfig` filters those four `composeFeatures`-auto-mounted
    feature names out of the generated `APP_FEATURES` even if the
    create-kumiko-app picker handed them in.

  Drive-by: new `e2e/hero-demos/` Playwright suite — scaffolds a fresh app
  via `runCreate()` (HEAD code), `bun install`s the published deps, boots
  it, and replays a shared `DemoDef` against the live app (the same object
  `scripts/record-demo.ts` consumes for the hero GIF). Steps marked
  `recordingOnly: true` (typing a new feature into `src/features/`) ship in
  the recording but the E2E runner skips them. A green E2E guarantees a
  hang-free recording session.

### Patch Changes

- Updated dependencies [407ed37]
  - @cosmicdrift/kumiko-bundled-features@0.80.0
  - @cosmicdrift/kumiko-framework@0.80.0

## 0.79.3

### Patch Changes

- Updated dependencies [cd34ef3]
  - @cosmicdrift/kumiko-bundled-features@0.79.3
  - @cosmicdrift/kumiko-framework@0.79.3

## 0.79.2

### Patch Changes

- Updated dependencies [914e84b]
- Updated dependencies [335ffef]
  - @cosmicdrift/kumiko-bundled-features@0.79.2
  - @cosmicdrift/kumiko-framework@0.79.2

## 0.79.1

### Patch Changes

- 4feba2b: `composeFeatures({ includeBundled: true })` now de-duplicates app-features
  whose name collides with one of the auto-mounted bundled foundation
  features (`config`, `user`, `tenant`, `auth-email-password`).

  Hit while recording the Phase 3 hero demo: the create-kumiko-app picker
  hands back `createAuthEmailPasswordFeature()` (it's `recommended: true`),
  runDevApp adds its own bundled copy via `includeBundled: true`, and
  createRegistry then crashes with `Duplicate feature: "auth-email-password"`
  — every freshly-scaffolded app was DOA on `bun dev`.

  The bundled instance wins (it carries the `authOptions` wiring for
  passwordReset / emailVerification / signup / invite); the app-side copy
  is dropped with a `console.warn` so the user can remove the line from
  `run-config.ts` to silence it.

  - @cosmicdrift/kumiko-framework@0.79.1
  - @cosmicdrift/kumiko-bundled-features@0.79.1

## 0.79.0

### Patch Changes

- Updated dependencies [969f006]
  - @cosmicdrift/kumiko-bundled-features@0.79.0
  - @cosmicdrift/kumiko-framework@0.79.0

## 0.78.0

### Minor Changes

- 7d27b06: `runProdApp` now boots `createAllInOneEntrypoint` by default (single-instance), running BOTH job lanes (api + worker) and the event-dispatcher inline. Previously it used `createApiEntrypoint` + `runLocalJobs`, which only consumed the **api** lane — so worker-lane crons (e.g. the GDPR data-export `run-export-jobs`, default `runIn:"worker"`) were silently never scheduled and stayed pending forever in single-container deploys.

  New `runSingleInstance` option (default `true`); set `false` only with a dedicated worker deployment (then this process is api-only and the worker must run the worker lane + MSPs). The old `jobs.runLocalJobs` runProdApp option is removed (it was internal-only); `eventDispatcher.disabled` is honoured as `runSingleInstance:false` for back-compat.

### Patch Changes

- @cosmicdrift/kumiko-framework@0.78.0
- @cosmicdrift/kumiko-bundled-features@0.78.0

## 0.77.1

### Patch Changes

- Updated dependencies [b91862b]
  - @cosmicdrift/kumiko-framework@0.77.1
  - @cosmicdrift/kumiko-bundled-features@0.77.1

## 0.77.0

### Minor Changes

- 452656c: UX-polish for `bun create kumiko-app` based on the first end-to-end smoke
  against `https://kumiko.rocks/install.sh`:

  - **Next-steps points at `bun dev`** (not the CI-only `bun run boot` smoke).
    Also reminds the user that PG + Redis need to be up (`docker compose up -d`)
    and adds a one-line description so the recommended command is obvious.
  - **Setup-impact preview**: a single `→ Scaffolding N features into ./<name>/`
    line lands before the actual file writes, so the user can correlate the
    picked feature count with what they selected.
  - **README lists the mounted features dynamically** (`## Mounted features`
    with the picker output) instead of the hardcoded `secrets + sessions`
    foundation paragraph. Makes the generated README usable as a starting point
    doc rather than something the user immediately rewrites.

  Deferred to a follow-up: `configurableOptions` sub-prompts (Plan-Doc D9
  sketch). Only `auth-email-password` declares them today, and it's
  auto-mounted via `includeBundled` rather than picker-mounted — wiring
  sub-prompts requires deciding whether to surface auto-mounted features
  in the picker or to annotate more picker-mounted features first.

### Patch Changes

- @cosmicdrift/kumiko-framework@0.77.0
- @cosmicdrift/kumiko-bundled-features@0.77.0

## 0.76.1

### Patch Changes

- Updated dependencies [491f034]
  - @cosmicdrift/kumiko-framework@0.76.1
  - @cosmicdrift/kumiko-bundled-features@0.76.1

## 0.76.0

### Minor Changes

- e7c164d: Scaffold a `dev`-ready app workspace.

  `scaffoldApp` now writes a `bin/dev.ts` entry alongside `bin/main.ts` and adds
  `scripts.dev = "bun --watch bin/dev.ts"` to `package.json`. The dev entry
  calls `runDevApp` with `welcomeBanner: true` and seeds an admin user via
  `auth.admin` — the first `bun dev` lands on a clickable URL with the login
  visible in the terminal.

  `.env.example` carries a `KUMIKO_DEV_DB_NAME=<app>_dev` default so each reboot
  reuses the same Postgres database and survives admin login + persisted data.
  Without it `createKumikoServer` would create a fresh `kumiko_test_<random>`
  DB on every restart and wipe state.

  The existing `boot`-script (`KUMIKO_DRY_RUN_ENV=boot bun bin/main.ts`) and
  `bin/main.ts` with `runProdApp` stay intact for CI boot-smoke and production
  deploy.

  The new `scaffold-dev-cycle.integration.test.ts` pins the Phase-2 Risk #1
  contract: `pushEntityProjectionTables` is idempotent across persistent-DB
  reboots and adding a new `r.entity` between boots creates only the new table
  (no duplicate-CREATE crash, no missing table). That's the path `bun --watch`
  triggers when a Dev-User edits `src/features/notes.ts` — without it the
  scaffolded onboarding would lie.

### Patch Changes

- Updated dependencies [5828e0c]
  - @cosmicdrift/kumiko-framework@0.76.0
  - @cosmicdrift/kumiko-bundled-features@0.76.0

## 0.75.0

### Patch Changes

- Updated dependencies [3cdad53]
  - @cosmicdrift/kumiko-bundled-features@0.75.0
  - @cosmicdrift/kumiko-framework@0.75.0

## 0.74.0

### Minor Changes

- 6775bf9: `bun create kumiko-app <name>` — interactive feature picker

  `scaffoldApp()` (in `@cosmicdrift/kumiko-dev-server`) gains an optional
  `features` parameter that drives the imports + `APP_FEATURES` array of the
  generated `src/run-config.ts`. Without it the historical secrets+sessions
  foundation still lands — fully backwards-compatible.

  The new `create-kumiko-app` package (unscoped, so `bun create kumiko-app`
  resolves to it) wraps `scaffoldApp` with:

  - a vendored copy of `samples/apps/use-all-bundled/feature-manifest.json`
    so the picker works without network access (drift-tested in CI)
  - an Inquirer multi-select grouped by `uiHints.category`, default-checked
    on `uiHints.recommended`, listing the 9 picker-MVP bundled features
    (auth-email-password, tenant, user, sessions, delivery, files,
    user-profile, mail-transport-inmemory, billing-foundation)
  - transitive `requires` resolution (`auth-email-password` auto-pulls
    `user` + `tenant`)
  - `--yes` for the non-interactive recommended stack and
    `--print-manifest` for CI snapshots

  Phase 1b of the create-kumiko-app plan. Remaining bundled features +
  configurableOptions sub-prompts + configKey routing land in Phase 1c.

### Patch Changes

- @cosmicdrift/kumiko-framework@0.74.0
- @cosmicdrift/kumiko-bundled-features@0.74.0

## 0.73.0

### Minor Changes

- 4a39cec: `runDevApp({ welcomeBanner: true })` — first-run banner after boot

  Adds an opt-in `welcomeBanner` option to `runDevApp`. When set, the
  dev-server prints a small box-art banner with the listen URL, the
  seeded admin login (when `auth.admin` is configured), a hint where to
  edit features for hot-reload, and a docs link.

  Default is off so existing apps keep their current quiet boot. The
  scaffold template (`create-kumiko-app`) flips it on so the first
  `bun dev` ends on something the user can click.

  Pass an object (`welcomeBanner: { featuresDir, docsUrl }`) to override
  the hint text. The `renderWelcomeBanner` helper is exported for callers
  that want to render the same banner outside `runDevApp`.

  Phase 1c (sub) of the create-kumiko-app plan.

### Patch Changes

- Updated dependencies [8aae416]
  - @cosmicdrift/kumiko-bundled-features@0.73.0
  - @cosmicdrift/kumiko-framework@0.73.0

## 0.72.0

### Patch Changes

- Updated dependencies [a6d3b3b]
- Updated dependencies [40c229f]
  - @cosmicdrift/kumiko-framework@0.72.0
  - @cosmicdrift/kumiko-bundled-features@0.72.0

## 0.71.0

### Patch Changes

- Updated dependencies [0be304e]
- Updated dependencies [7b8d405]
  - @cosmicdrift/kumiko-framework@0.71.0
  - @cosmicdrift/kumiko-bundled-features@0.71.0

## 0.70.0

### Patch Changes

- Updated dependencies [487734f]
  - @cosmicdrift/kumiko-framework@0.70.0
  - @cosmicdrift/kumiko-bundled-features@0.70.0

## 0.69.0

### Patch Changes

- Updated dependencies [18b5cc5]
  - @cosmicdrift/kumiko-bundled-features@0.69.0
  - @cosmicdrift/kumiko-framework@0.69.0

## 0.68.0

### Patch Changes

- Updated dependencies [d9a62f9]
  - @cosmicdrift/kumiko-bundled-features@0.68.0
  - @cosmicdrift/kumiko-framework@0.68.0

## 0.67.1

### Patch Changes

- Updated dependencies [f5a8a83]
  - @cosmicdrift/kumiko-bundled-features@0.67.1
  - @cosmicdrift/kumiko-framework@0.67.1

## 0.67.0

### Minor Changes

- d732bde: tier-engine: derive the trial from `tenant.inserted_at` and enforce it as a live gate

  Real auth-signups create the tenant via `seedTenant` (event-store executor), which
  bypasses the dispatcher `postSave` hook — so the auto-default `tier-assignment` row was
  never written and the cached trial-clock never warmed. A freshly signed-up tenant got
  neither a tier-assignment nor the 30-day trial on the server side.

  The trial is now derived from `tenant.inserted_at` (which always exists for every tenant)
  and checked live at the dispatcher feature-gate via a new optional `trialGate` on
  `EffectiveFeaturesResolver`, consulted only on the already-disabled cold path. The sync
  boot-cached resolver hot path is unchanged; `checkFeatureEnabled`/`ensureFeatureEnabled`
  become async (both call sites were already async). Removes the cached `trialClock` and the
  resolver trial-union. New exported type: `TrialGate`.

### Patch Changes

- Updated dependencies [d732bde]
  - @cosmicdrift/kumiko-bundled-features@0.67.0
  - @cosmicdrift/kumiko-framework@0.67.0

## 0.66.0

### Minor Changes

- 7eacfcb: The config-generated edit form now renders `file` / `image` fields as a real
  upload widget — image fields show a round avatar preview + Upload/Change/Remove
  buttons, file fields show an attach control. The file storage backend (POST/GET
  `/api/files`, `FileStorageProvider`, `fileRef` entity) already existed; this
  wires it through to the auto-UI, discovered by rebuilding the shadcn Profile
  design purely from a schema.

  - **Renderer**: `InputProps` gains a `file | image` kind; `RenderField` maps
    `createImageField()`/`createFileField()` to it and threads `accept`, `maxSize`,
    `entityType`, `fieldName`.
  - **Headless**: `EditFieldViewModel` carries those file-field metadata and
    `computeEditViewModel` copies them from the field def.
  - **renderer-web**: a `FileUploadInput` widget POSTs the picked file (multipart,
    with the `X-CSRF-Token` double-submit header) to `/api/files`, stores the
    returned FileRef id as the field value, and previews images via
    `GET /api/files/:id`.
  - **dev-server**: `runDevApp` / `createKumikoServer` gain a `files` option
    (`{ storageProvider }`) threaded to `setupTestStack` (which mounts the upload
    routes + `ctx.files`); an explicitly-wired provider now satisfies the
    `FILE_STORAGE_PROVIDER` boot gate so demos don't need the env bridge.

  The `styleguide` "Examples" feature adds a Profile screen with
  `avatar: createImageField()`; an e2e test proves the upload round-trip
  (pick → POST → preview).

### Patch Changes

- Updated dependencies [77ed9c1]
- Updated dependencies [15b06c1]
- Updated dependencies [32aa721]
  - @cosmicdrift/kumiko-framework@0.66.0
  - @cosmicdrift/kumiko-bundled-features@0.66.0

## 0.65.0

### Minor Changes

- dcdfe3f: dev-server: `runSchemaApply` / `runStandaloneSchemaCli` als Export unter `@cosmicdrift/kumiko-dev-server/schema-apply`. Apps delegieren ihr `bin/kumiko.ts` (`kumiko schema apply`) auf ~5 Zeilen statt ~100 Zeilen identisches Boilerplate (DATABASE_URL-Check, Migrations, Projection-Rebuild) pro App zu duplizieren. Der Greenfield-Infra-Bootstrap (event-store + pipeline-state-Tabellen, idempotent vor den App-Migrations) ist eingefaltet, sodass leere DBs (CNPG) und Bestands-DBs über denselben Code laufen — keine per-App-Divergenz mehr.

### Patch Changes

- Updated dependencies [09ff47e]
- Updated dependencies [6ac4ff6]
- Updated dependencies [773b368]
- Updated dependencies [6a200dd]
- Updated dependencies [1586c8c]
- Updated dependencies [0550ca4]
- Updated dependencies [8678242]
- Updated dependencies [8de0b3b]
  - @cosmicdrift/kumiko-bundled-features@0.65.0
  - @cosmicdrift/kumiko-framework@0.65.0

## 0.64.0

### Patch Changes

- Updated dependencies [dbd1606]
  - @cosmicdrift/kumiko-framework@0.64.0
  - @cosmicdrift/kumiko-bundled-features@0.64.0

## 0.63.0

### Patch Changes

- Updated dependencies [9e33766]
  - @cosmicdrift/kumiko-bundled-features@0.63.0
  - @cosmicdrift/kumiko-framework@0.63.0

## 0.62.0

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.62.0
- @cosmicdrift/kumiko-framework@0.62.0

## 0.61.0

### Patch Changes

- Updated dependencies [6b624d5]
  - @cosmicdrift/kumiko-bundled-features@0.61.0
  - @cosmicdrift/kumiko-framework@0.61.0

## 0.60.4

### Patch Changes

- Updated dependencies [7f55219]
  - @cosmicdrift/kumiko-framework@0.60.4
  - @cosmicdrift/kumiko-bundled-features@0.60.4

## 0.60.3

### Patch Changes

- Updated dependencies [af1b957]
  - @cosmicdrift/kumiko-framework@0.60.3
  - @cosmicdrift/kumiko-bundled-features@0.60.3

## 0.60.2

### Patch Changes

- Updated dependencies [68c5fee]
  - @cosmicdrift/kumiko-framework@0.60.2
  - @cosmicdrift/kumiko-bundled-features@0.60.2

## 0.60.1

### Patch Changes

- Updated dependencies [bde2443]
  - @cosmicdrift/kumiko-framework@0.60.1
  - @cosmicdrift/kumiko-bundled-features@0.60.1

## 0.60.0

### Patch Changes

- Updated dependencies [95a4a6c]
- Updated dependencies [9ae7ab8]
- Updated dependencies [16e1457]
- Updated dependencies [22c1ba2]
- Updated dependencies [34cb6e7]
- Updated dependencies [141d29b]
- Updated dependencies [fec57ca]
  - @cosmicdrift/kumiko-framework@0.60.0
  - @cosmicdrift/kumiko-bundled-features@0.60.0

## 0.59.2

### Patch Changes

- Updated dependencies [c6018f4]
- Updated dependencies [d57b42f]
- Updated dependencies [fe4dd50]
- Updated dependencies [29aae4d]
- Updated dependencies [6c7262f]
- Updated dependencies [a6c5bf5]
- Updated dependencies [f7e9666]
  - @cosmicdrift/kumiko-framework@0.59.2
  - @cosmicdrift/kumiko-bundled-features@0.59.2

## 0.59.1

### Patch Changes

- Updated dependencies [e8dacba]
- Updated dependencies [99b8220]
- Updated dependencies [31d2d99]
- Updated dependencies [103c5f5]
- Updated dependencies [8a55f62]
  - @cosmicdrift/kumiko-bundled-features@0.59.1
  - @cosmicdrift/kumiko-framework@0.59.1

## 0.59.0

### Patch Changes

- Updated dependencies [6ea62ca]
  - @cosmicdrift/kumiko-bundled-features@0.59.0
  - @cosmicdrift/kumiko-framework@0.59.0

## 0.58.0

### Patch Changes

- Updated dependencies [9733ddc]
- Updated dependencies [9733ddc]
- Updated dependencies [b02c52e]
- Updated dependencies [0202d38]
- Updated dependencies [a3dcb2c]
- Updated dependencies [625a4e2]
- Updated dependencies [f9897cd]
  - @cosmicdrift/kumiko-bundled-features@0.58.0
  - @cosmicdrift/kumiko-framework@0.58.0

## 0.57.2

### Patch Changes

- Updated dependencies [ea2d54d]
- Updated dependencies [99d4489]
  - @cosmicdrift/kumiko-bundled-features@0.57.2
  - @cosmicdrift/kumiko-framework@0.57.2

## 0.57.1

### Patch Changes

- Updated dependencies [d07ef3f]
  - @cosmicdrift/kumiko-framework@0.57.1
  - @cosmicdrift/kumiko-bundled-features@0.57.1

## 0.57.0

### Patch Changes

- Updated dependencies [2e78232]
  - @cosmicdrift/kumiko-framework@0.57.0
  - @cosmicdrift/kumiko-bundled-features@0.57.0

## 0.56.1

### Patch Changes

- Updated dependencies [a72f3a1]
  - @cosmicdrift/kumiko-bundled-features@0.56.1
  - @cosmicdrift/kumiko-framework@0.56.1

## 0.56.0

### Patch Changes

- Updated dependencies [c9a0ef8]
  - @cosmicdrift/kumiko-framework@0.56.0
  - @cosmicdrift/kumiko-bundled-features@0.56.0

## 0.55.1

### Patch Changes

- Updated dependencies [8ccc145]
  - @cosmicdrift/kumiko-bundled-features@0.55.1
  - @cosmicdrift/kumiko-framework@0.55.1

## 0.55.0

### Patch Changes

- Updated dependencies [17fa9ee]
  - @cosmicdrift/kumiko-framework@0.55.0
  - @cosmicdrift/kumiko-bundled-features@0.55.0

## 0.54.0

### Patch Changes

- Updated dependencies [a565b61]
- Updated dependencies [e7a7809]
- Updated dependencies [b2e3a56]
- Updated dependencies [1135437]
  - @cosmicdrift/kumiko-framework@0.54.0
  - @cosmicdrift/kumiko-bundled-features@0.54.0

## 0.53.0

### Minor Changes

- effc862: run-prod-app / run-dev-app: forward `allowedOrigins` + `unsafeSkipOriginCheck` to buildServer

  `RunProdAppAuthOptions` / `RunDevAppAuthOptions` exposed `cookieDomain` but not
  `allowedOrigins` (or `unsafeSkipOriginCheck`), while the buildServer Origin guard
  (#340) **fails closed** when `cookieDomain` is set without an allowlist. An app
  that widened its session cookie across subdomains therefore could not satisfy the
  guard through `runProdApp`/`runDevApp` — it could only CrashLoop on boot.

  Both fields are now part of the auth options and forwarded into the buildServer
  auth config alongside `cookieDomain`. Proven by a boot test: `cookieDomain` alone
  fails closed through `runProdApp`; `cookieDomain` + `allowedOrigins` clears the
  guard (the allowlist reaches buildServer).

### Patch Changes

- @cosmicdrift/kumiko-framework@0.53.0
- @cosmicdrift/kumiko-bundled-features@0.53.0

## 0.52.0

### Patch Changes

- Updated dependencies [c014f18]
  - @cosmicdrift/kumiko-bundled-features@0.52.0
  - @cosmicdrift/kumiko-framework@0.52.0

## 0.51.0

### Patch Changes

- Updated dependencies [ac282fb]
- Updated dependencies [f51c8a8]
- Updated dependencies [f51c8a8]
- Updated dependencies [b40187f]
  - @cosmicdrift/kumiko-framework@0.51.0
  - @cosmicdrift/kumiko-bundled-features@0.51.0

## 0.50.0

### Patch Changes

- 0d92100: dev/prod-parity: validateBoot in dev-server + standalone-stable renderer-web @source + CSS-completeness guard (#359)

  Two prod-only breakages closed, both caused by the dev path validating/building
  differently than the prod path:

  - **Boot-validation parity**: `runDevApp` now runs the same `validateBoot` as
    `runProdApp`, before the fs-watcher and server start. Unqualified nav-/handler
    QNs, unresolvable navigate-targets and screen-access errors now fail fast in
    dev instead of only crashing the prod pod (CrashLoopBackOff).
  - **renderer-web stylesheet scans its own shell standalone**: `renderer-web/src/styles.css`
    scanned its shell classes via a monorepo-relative `@source` (`../../renderer-web/src`),
    which only resolves through the workspace symlink. A standalone consumer install
    found nothing → unstyled prod (15KB vs 48KB). It is now self-relative (`./`),
    which resolves in every install layout since the package ships `src`. Behaviour
    in the monorepo is identical (`./` ≡ the old path at the real location).
  - **Build-time CSS-completeness guard**: when `kumiko-build` falls back to the
    packaged renderer-web stylesheet, it now asserts the compiled CSS contains the
    shell sentinel class and fails loud (with a `src/styles.css` hint) instead of
    shipping an unstyled image.

- Updated dependencies [f06e33a]
- Updated dependencies [d8330bc]
- Updated dependencies [8ca4a27]
- Updated dependencies [d8083ae]
- Updated dependencies [eabad73]
- Updated dependencies [6b16dd9]
- Updated dependencies [c5610ea]
  - @cosmicdrift/kumiko-framework@0.50.0
  - @cosmicdrift/kumiko-bundled-features@0.50.0

## 0.49.0

### Patch Changes

- Updated dependencies [5d8b8ca]
- Updated dependencies [5ffbc19]
  - @cosmicdrift/kumiko-framework@0.49.0
  - @cosmicdrift/kumiko-bundled-features@0.49.0

## 0.48.1

### Patch Changes

- Updated dependencies [ec22610]
- Updated dependencies [b8207de]
  - @cosmicdrift/kumiko-framework@0.48.1
  - @cosmicdrift/kumiko-bundled-features@0.48.1

## 0.48.0

### Patch Changes

- Updated dependencies [2852197]
  - @cosmicdrift/kumiko-framework@0.48.0
  - @cosmicdrift/kumiko-bundled-features@0.48.0

## 0.47.0

### Patch Changes

- Updated dependencies [f32f99d]
  - @cosmicdrift/kumiko-bundled-features@0.47.0
  - @cosmicdrift/kumiko-framework@0.47.0

## 0.46.0

### Patch Changes

- Updated dependencies [7751b71]
  - @cosmicdrift/kumiko-framework@0.46.0
  - @cosmicdrift/kumiko-bundled-features@0.46.0

## 0.45.1

### Patch Changes

- Updated dependencies [3053ef8]
  - @cosmicdrift/kumiko-framework@0.45.1
  - @cosmicdrift/kumiko-bundled-features@0.45.1

## 0.45.0

### Patch Changes

- Updated dependencies [2764993]
  - @cosmicdrift/kumiko-bundled-features@0.45.0
  - @cosmicdrift/kumiko-framework@0.45.0

## 0.44.0

### Patch Changes

- Updated dependencies [b082294]
  - @cosmicdrift/kumiko-framework@0.44.0
  - @cosmicdrift/kumiko-bundled-features@0.44.0

## 0.43.0

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.43.0
- @cosmicdrift/kumiko-framework@0.43.0

## 0.42.0

### Patch Changes

- Updated dependencies [81ac289]
  - @cosmicdrift/kumiko-bundled-features@0.42.0
  - @cosmicdrift/kumiko-framework@0.42.0

## 0.41.1

### Patch Changes

- Updated dependencies [1e7a66e]
  - @cosmicdrift/kumiko-framework@0.41.1
  - @cosmicdrift/kumiko-bundled-features@0.41.1

## 0.41.0

### Minor Changes

- 3f2d6ee: Event-Store-Doppelkodierungs-Fix, lokaler Event-Dispatcher in runProdApp, update-only entityEdit, actionForm-Extension-Kontext, konfigurierbare custom-fields-Rollen

  - **fix(event-store):** `insertSubsequentEventRow` (und die es-ops-Raw-Inserts
    - `upsertSnapshot`) banden vor-stringifiziertes JSON an `::jsonb` — Bun.SQL
      kodiert einen JS-String erneut, gespeichert wurde ein jsonb-**String-Skalar**
      statt einem Objekt. Betroffen waren alle Events mit version>1 seit dem
      bun-db-Cutover. payload/metadata/state binden jetzt als Objekte; SQL-seitige
      Konsumenten (`payload->>'x'`, GDPR-Pipeline, Ops-Tools) sehen wieder echte
      Objekte. Bestandsdaten brauchen einen einmaligen Repair
      (`SET payload = (payload #>> '{}')::jsonb WHERE jsonb_typeof(payload)='string'`).
  - **feat(runProdApp):** Lokaler Event-Dispatcher per Default an —
    Single-Container-Deployments hatten KEINEN Prozess, der
    `r.multiStreamProjection`-Projektionen anwendet (Read-Seiten blieben still
    leer). `createApiEntrypoint` bekommt `eventDispatcher: { runLocal: true }`
    (processLane "both"), runProdApp aktiviert das automatisch; Opt-out via
    `eventDispatcher: { disabled: true }` für Setups mit dezidiertem Worker.
  - **feat(entityEdit):** `allowCreate?: boolean` / `allowDelete?: boolean`
    (Default true) für Lifecycle-Entities ohne CRUD-create/-delete: unterdrückt
    den automatischen „+ Neu"-Button auf entityList-Screens bzw. den
    Löschen-Button im Update-Form; Aufruf ohne entityId rendert bei
    `allowCreate: false` einen Fehler statt eines Create-Forms.
  - **feat(actionForm):** Extension-Sections erhalten die initialen Form-Values
    (inkl. `?param=`-Prefill) als `initialValues` — Kontext-Sections wie eine
    Update-Timeline können den Row-Bezug daraus lesen.
  - **feat(custom-fields):** `createCustomFieldsFeature({ valueWriteRoles,
fieldDefinitionListRoles })` — Apps mit eigenem Rollen-Vokabular (z.B.
    "Admin"/"Editor") überschreiben damit die RBAC der von der
    CustomFieldsFormSection hart dispatchten Bundle-QNs (set/clear-custom-field,
    field-definition:list). Default unverändert TenantAdmin/TenantMember.

### Patch Changes

- Updated dependencies [3f2d6ee]
  - @cosmicdrift/kumiko-framework@0.41.0
  - @cosmicdrift/kumiko-bundled-features@0.41.0

## 0.40.1

### Patch Changes

- Updated dependencies [667c79b]
  - @cosmicdrift/kumiko-framework@0.40.1
  - @cosmicdrift/kumiko-bundled-features@0.40.1

## 0.40.0

### Minor Changes

- 64a51ac: Review-Findings Rest-Welle (PR #323, 35 Findings). Verhaltens-relevant:

  - **Boot strenger** (kann bisher durchlaufende Boots brechen): required
    Config-Keys mit computed bzw. non-empty default sind jetzt Boot-Fehler;
    Action-Field-Refs (pick/map/visible.field/entityId) werden gegen die
    Entity-Felder validiert; zwei Entities mit gleichem tableName werfen.
  - **readiness:** SystemAdmin-gated required-Keys zählen jetzt im Verdict
    jedes Callers (skipAccessFilter im Rollup) — `ready` kann von true auf
    false kippen, wo vorher Lücken unsichtbar waren; mail-foundation
    Provider-Key ist required.
  - **access.admin-Preset** enthält zusätzlich `TenantAdmin`.
  - **user-data-rights:** runForgetCleanup wählt savepoint-FIRST — nested
    BEGIN in Transaktionen (Prod-Incident-Klasse) behoben.
  - **dev-server:** `extraRoutes`-deps zwischen runProdApp und
    createKumikoServer geteilt (`ExtraRoutesSystemDeps`); createKumikoServer
    reicht jetzt den nackten ioredis-Client statt des TestRedis-Wrappers.
  - **renderer-web:** Theme-Restore concurrent-render-sicher (useState-Lazy);
    ConfigSourceBadge kollabiert Operator-Quellen auf Tenant-Screens.
  - **renderer/headless:** evalFieldCondition als Single-Source re-exportiert.

### Patch Changes

- Updated dependencies [d10ef7e]
- Updated dependencies [64a51ac]
  - @cosmicdrift/kumiko-framework@0.40.0
  - @cosmicdrift/kumiko-bundled-features@0.40.0

## 0.39.0

### Minor Changes

- 34cb1f7: Bug-Bash-2 Wave F2: Renderer-Fixes + Auth-Vorarbeit

  - Settings-Screens: "Vorgabe"-Block (Source-Badge + Cascade-Disclosure)
    erschien doppelt pro Feld — RenderEdit reichte denselben Callback als
    labelAppendix UND fieldAppendix durch. Jetzt zwei getrennte Callbacks.
  - timestamp-Felder: neues TimestampInput konvertiert zwischen lokaler
    Wall-Clock (datetime-local) und UTC-Instant mit `Z` — Saves endeten
    vorher in 422 invalid_format. locatedTimestamps bleiben Wall-Clock
    (neues wallClock-Flag im EditFieldViewModel/FieldInputProps).
  - Validierungsfehler: errors.validation.\*-Keys (Zod-4-Codes +
    Framework-Codes) in den de/en-Default-Bundles, Field interpoliert
    issue.params ({minimum} etc.) — vorher rohe Keys in der UI.
  - AuthRoutesConfig.cookieDomain: Domain-Attribut für beide Auth-Cookies
    (Cross-Subdomain-Login), Logout löscht Domain- und host-only-Variante.
    Pass-through via RunProdApp/RunDevApp-Auth-Options.
  - HostDispatchFn bekommt `search` (Query-String) für verlustfreie
    Host-Redirects (additiv).

### Patch Changes

- Updated dependencies [34cb1f7]
- Updated dependencies [12e1137]
  - @cosmicdrift/kumiko-framework@0.39.0
  - @cosmicdrift/kumiko-bundled-features@0.39.0

## 0.38.0

### Patch Changes

- 0f093f1: Review-findings behavior wave (15 findings, incl. 1 High):

  - **framework:** `buildAppSchema` dev-assertion actually fires now — the JSON-roundtrip comparison could never detect leaked functions (both sides drop them identically); replaced with a `findNonJsonSafePath` walker that reports the offending path and treats PlatformComponent slots as opaque (High). TenantDb `readWhere` now permits NARROWING within the enforced `[own, SYSTEM]` scope (callers can exclude SYSTEM reference rows at the DB instead of post-filtering after a limit; widening remains impossible — covered by new where-merge tests). Boot-validator survives a missing `section.component` with the intended boot error instead of crashing. msp-rebuild throws `InternalError` consistently.
  - **headless:** `applyFormatSpec` priority renders its `emptyLabel` ("—") for empty values again instead of collapsing to "" (regression vs. the old callback); `escapeHtmlAttr` escapes `'` (superset of `escapeHtml`, restores the apostrophe-escaping legal-pages had before the dedup).
  - **renderer:** `dispatcherErrorText` passes `error.i18nParams` to translate — placeholders no longer render raw.
  - **dev-server:** SPA fallback also answers HEAD (parity with prod).
  - **bundled-features:** invite-accept checks alreadyMember directly against the memberships projection (the filtered `tenant:query:memberships` made re-invites into disabled tenants hit the unique constraint); template-resolver list excludes SYSTEM rows at the DB (no post-filter starvation of the 500-row limit); custom-fields form: clearing a stored value dispatches `clear-custom-field` and dirty compares against initialValues (covered by new clear-path tests); Stripe env accepts restricted `rk_` keys; tenant-switcher uses `||` so empty names fall back; `inviteEmailMismatch` error factory.

- ffcce8a: Review-findings quick-win sweep (29 findings across 24 PR reviews):

  - framework: `asEntityTableMeta` removed from the `bun-db` barrel (import via `db/query` shim instead — minor because it drops a public export); `toStoredEvent` now exported from the `event-store` barrel; `EventRow.tenantId` typed as `TenantId`; fallback-logger format unified to `[ns] msg` on both paths; search-payload collision warning deduped per entity:key and no longer mislabels contributor-vs-contributor collisions as Stammfield overwrites; `extractTableName` calls in projection-table-index carry an identifying context; `isFormatSpec` without cast; FieldFormatRegistry augmentation example uses the real `engine/types` subpath (verified compiling).
  - dev-server: shared `isKebabSegment` replaces three copies of `KEBAB_RE`; `dispatchSystemWrite` roles use the `ROLES` constant.
  - bundled-features: `isFileProviderPlugin` type guard exported from file-foundation and used instead of the blind cast (provider registration without `build()` now fails with a descriptive error); `enforceStockCap` JSDoc documents the TOCTOU caveat; assorted dead code and stale/misleading comments fixed.
  - headless: applyFormatSpec dev-warning in English.
  - docs: all `*.integration.ts` references corrected to `*.integration.test.ts`; use-all-bundled feature-manifest generation sorts configKeys/secrets deterministically (manifest regenerated).

- Updated dependencies [8becbed]
- Updated dependencies [0f093f1]
- Updated dependencies [ffcce8a]
- Updated dependencies [7a00d80]
  - @cosmicdrift/kumiko-framework@0.38.0
  - @cosmicdrift/kumiko-bundled-features@0.38.0

## 0.37.0

### Patch Changes

- Updated dependencies
  - @cosmicdrift/kumiko-bundled-features@0.37.0
  - @cosmicdrift/kumiko-framework@0.37.0

## 0.36.0

### Patch Changes

- Updated dependencies [d84a515]
  - @cosmicdrift/kumiko-framework@0.36.0
  - @cosmicdrift/kumiko-bundled-features@0.36.0

## 0.35.0

### Patch Changes

- Updated dependencies [6553405]
  - @cosmicdrift/kumiko-framework@0.35.0
  - @cosmicdrift/kumiko-bundled-features@0.35.0

## 0.34.2

### Patch Changes

- Updated dependencies [ce4a16f]
  - @cosmicdrift/kumiko-bundled-features@0.34.2
  - @cosmicdrift/kumiko-framework@0.34.2

## 0.34.1

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.34.1
- @cosmicdrift/kumiko-framework@0.34.1

## 0.34.0

### Patch Changes

- Updated dependencies [9be544f]
  - @cosmicdrift/kumiko-framework@0.34.0
  - @cosmicdrift/kumiko-bundled-features@0.34.0

## 0.33.0

### Patch Changes

- Updated dependencies [0bb1b92]
  - @cosmicdrift/kumiko-bundled-features@0.33.0
  - @cosmicdrift/kumiko-framework@0.33.0

## 0.32.1

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.32.1
- @cosmicdrift/kumiko-framework@0.32.1

## 0.32.0

### Patch Changes

- Updated dependencies [05c4447]
- Updated dependencies [0009486]
  - @cosmicdrift/kumiko-framework@0.32.0
  - @cosmicdrift/kumiko-bundled-features@0.32.0

## 0.31.1

### Patch Changes

- Updated dependencies [6f79d05]
  - @cosmicdrift/kumiko-framework@0.31.1
  - @cosmicdrift/kumiko-bundled-features@0.31.1

## 0.31.0

### Patch Changes

- Updated dependencies [b74ddbe]
- Updated dependencies [5b1a594]
  - @cosmicdrift/kumiko-framework@0.31.0
  - @cosmicdrift/kumiko-bundled-features@0.31.0

## 0.30.0

### Patch Changes

- Updated dependencies [00020b4]
  - @cosmicdrift/kumiko-framework@0.30.0
  - @cosmicdrift/kumiko-bundled-features@0.30.0

## 0.29.0

### Patch Changes

- 581b5e9: run-prod-app: static-fallback served index.html nur noch für GET/HEAD — non-GET ohne Hono-Match liefert den Hono-404 durch (vorher 200 index.html, wodurch z.B. falsch konfigurierte Webhook-Endpoints als delivered galten).
- Updated dependencies [f9d41ae]
- Updated dependencies [290a05b]
- Updated dependencies [4398d02]
- Updated dependencies [3186d8a]
  - @cosmicdrift/kumiko-framework@0.29.0
  - @cosmicdrift/kumiko-bundled-features@0.29.0

## 0.28.0

### Minor Changes

- 743db9b: extraRoutes-deps liefern jetzt `registry` + `dispatchSystemWrite` (runProdApp + createKumikoServer/runDevApp) — das Wiring, das `createSubscriptionWebhookHandler` für Provider-Webhook-Routen braucht. Dazu: `KumikoServer`/`ApiEntrypoint`/`TestStack` exponieren den Command-Dispatcher, `createSystemUser` nimmt optionale `extraRoles` (kein Access-Bypass für die system-Rolle — Ziel-Handler gaten auf explizite Rollen wie SystemAdmin).

### Patch Changes

- Updated dependencies [743db9b]
- Updated dependencies [e42fef9]
  - @cosmicdrift/kumiko-framework@0.28.0
  - @cosmicdrift/kumiko-bundled-features@0.28.0

## 0.27.0

### Patch Changes

- Updated dependencies [ea365d1]
  - @cosmicdrift/kumiko-bundled-features@0.27.0
  - @cosmicdrift/kumiko-framework@0.27.0

## 0.26.0

### Patch Changes

- Updated dependencies [ed1ce4b]
- Updated dependencies [b539942]
  - @cosmicdrift/kumiko-bundled-features@0.26.0
  - @cosmicdrift/kumiko-framework@0.26.0

## 0.25.0

### Patch Changes

- Updated dependencies [924d48c]
  - @cosmicdrift/kumiko-framework@0.25.0
  - @cosmicdrift/kumiko-bundled-features@0.25.0

## 0.24.1

### Patch Changes

- 35d5833: Stop swallowing errors at six review-flagged sites (fail-closed / make visible
  instead of silently dropping).

  - **framework — dispatcher postQuery (single-object result):** a hook that
    returned 0 rows used to fall back to the unhooked original (`rows[0] ?? result`),
    and ≥2 rows silently dropped the extras. A single-object response can only
    carry one row, so this now throws instead of hiding the contract violation.
  - **bundled-features — custom-fields write access-gate:** when a field
    definition row exists but its `serialized_field` is corrupt, the per-field
    `fieldAccess.write` check fell open (`{ ok: true }`) and let the write through
    unvalidated. It now fails closed with `field_definition_corrupt` (secure-by-default).
  - **bundled-features — compliance-profiles override parser:** a corrupt stored
    override is still ignored, but the warning now preserves the parser's failure
    reason instead of flattening it to a generic message.
  - **dev-server — scaffold-deploy:** a malformed `package.json` no longer
    silently skips private-GitHub-package detection; it warns so the
    mis-detection (and a later `yarn install` YN0041) is traceable.

- 52cd396: Fix a batch of "wrong-api" issues surfaced in PR review:

  - **`runProdApp` boot-path now reads the injected `envSource`, not the real
    `process.env`.** `requireEnv`/`readEnv`, the `PORT` read, and the
    `KUMIKO_SKIP_ES_OPS` guard all thread the validated env-source (default
    `process.env`), so a caller injecting env (tests / mirrored boot) fully
    controls configuration instead of silently picking up ambient values.
  - **`set-custom-field` embedded validation is now type-shape only.** Embedded
    sub-fields had their `required`/`maxLength`/`format`/`default` constraints
    stripped at the top level but not per sub-field, so a required sub-field
    still rejected missing/empty values — contrary to the documented
    "type-mismatches and ONLY type-mismatches" contract. Embedded values with a
    missing or empty required sub-field are now accepted (the constraint is
    enforced elsewhere, not at set-time), matching the top-level behavior.
  - **`useExtensionSectionComponent(name?)` accepts an optional name**, mirroring
    `useColumnRenderer`, so callers can invoke the hook unconditionally without
    passing a `""` stub.
  - **`kumiko init-deploy` scaffolds into `ctx.cwd`** (not `process.cwd()`) and
    derives the displayed paths via `node:path` `relative(ctx.cwd, …)`, so the
    write target and the printed paths share one root under injected working
    directories.
  - Generated dev-app comment uses the valid `bunx kumiko dev` invocation.

- Updated dependencies [35d5833]
- Updated dependencies [6079a87]
- Updated dependencies [b497f4d]
- Updated dependencies [52cd396]
- Updated dependencies [c5fe2ba]
  - @cosmicdrift/kumiko-framework@0.24.1
  - @cosmicdrift/kumiko-bundled-features@0.24.1

## 0.24.0

### Patch Changes

- Updated dependencies [c5b7d99]
  - @cosmicdrift/kumiko-framework@0.24.0
  - @cosmicdrift/kumiko-bundled-features@0.24.0

## 0.23.1

### Patch Changes

- Updated dependencies [88d492a]
  - @cosmicdrift/kumiko-framework@0.23.1
  - @cosmicdrift/kumiko-bundled-features@0.23.1

## 0.23.0

### Patch Changes

- e27b7b7: Fix deploy-template drift after the drizzle→`kumiko schema` cutover. Three stale references in the scaffolded `Dockerfile` + `migrate-step.sh` broke every fresh deploy and would have re-broken existing deploys on the next re-scaffold:

  - `Dockerfile.template` copied `/app/dist-server/drizzle.config.ts`, which the single-bundle server build (0.20.0) no longer emits — Docker `COPY` of a missing source fails hard.
  - `Dockerfile.template` copied `/app/drizzle`, but apps on the new schema pipeline (0.21.0) ship `kumiko/migrations/` instead. The COPY broke for apps without a legacy `drizzle/` directory, and even when it succeeded the SQL the runtime needs (`${INIT_CWD}/kumiko/migrations/*.sql`) was missing. Replaced with `COPY /app/kumiko/migrations ./kumiko/migrations`.
  - `Dockerfile.template` set `ENV KUMIKO_MIGRATION_HOOKS=/app/migration-hooks.js`, pointing at a bundle output that 0.20.0 also dropped. The new `schema apply` path doesn't read this env — removed.
  - `migrate-step.sh.template` invoked `bun /app/kumiko.js migrate apply`, but the CLI registers no `migrate` command — only `schema apply`. The pre-deploy migrate step crashed with `Unknown command: migrate`. Fixed to `bun /app/kumiko.js schema apply`.

  Header comments + `KUMIKO_REPO_ROOT`/`INIT_CWD` annotations rewritten to describe the schema-CLI path instead of drizzle-kit. Two new regression tests in `scaffold-deploy.test.ts` lock the migrate command + pin the kumiko/migrations COPY so this drift can't silently return.

  This corrects the "no deploy change" claim in the 0.20.0 changelog entry: 0.20.0 was a deploy-template change, the templates just hadn't been updated.

- Updated dependencies [e27b7b7]
- Updated dependencies [8289134]
  - @cosmicdrift/kumiko-framework@0.23.0
  - @cosmicdrift/kumiko-bundled-features@0.23.0

## 0.22.0

### Patch Changes

- Updated dependencies [dcc8d4c]
- Updated dependencies [edebd91]
- Updated dependencies [dcc8d4c]
- Updated dependencies [4156981]
- Updated dependencies [62bf38b]
  - @cosmicdrift/kumiko-bundled-features@0.22.0
  - @cosmicdrift/kumiko-framework@0.22.0

## 0.21.1

### Patch Changes

- Updated dependencies [0809f08]
  - @cosmicdrift/kumiko-bundled-features@0.21.1
  - @cosmicdrift/kumiko-framework@0.21.1

## 0.21.0

### Patch Changes

- Updated dependencies [c1a044b]
  - @cosmicdrift/kumiko-framework@0.21.0
  - @cosmicdrift/kumiko-bundled-features@0.21.0

## 0.20.0

### Minor Changes

- 6777250: Server build: bundle all server entries in a single `Bun.build` with code splitting so the framework is emitted once as a shared chunk instead of inlined per entry. `dist-server/` shrinks ~66% (publicstatus ~41 MB → ~14 MB), boot/migrate stay separate entries, no deploy change. Drops the dead drizzle `migration-hooks.js` + `drizzle.config.ts` bundling and the `drizzle-kit`/`drizzle-orm` runtime externals — the migrate path uses `runMigrationsFromDir`.

  Schema migrations: `kumiko schema generate` now writes a `NNNN_<name>.rebuild.json` marker next to each migration listing the changed/new tables, so the apply step can rebuild the affected projections. New helpers `writeRebuildMarker` / `readRebuildMarker` / `rebuildTablesFromDiff` are exported from the `db` entrypoint.

### Patch Changes

- Updated dependencies [6777250]
  - @cosmicdrift/kumiko-framework@0.20.0
  - @cosmicdrift/kumiko-bundled-features@0.20.0

## 0.19.1

### Patch Changes

- a146fc4: Add shared boot-seed contract (`SeedIfExists`, `runEventStoreSeed`) and default skip-if-exists for `seedTextBlock` / `seedComplianceProfile`.
- Updated dependencies [a146fc4]
  - @cosmicdrift/kumiko-framework@0.19.1
  - @cosmicdrift/kumiko-bundled-features@0.19.1

## 0.19.0

### Minor Changes

- 2c84510: migrations: ship an app-facing `kumiko-schema` CLI bin.

  Apps could not run the drizzle-free migration commands: the `kumiko schema`
  subcommands live in the dev CLI, whose registry eager-loads ts-morph-heavy dev
  commands and isn't shipped to apps. This extracts the generate/apply/baseline/
  status core into `@cosmicdrift/kumiko-framework/schema-cli` (`runSchemaCli`) and
  ships a self-contained `kumiko-schema` bin from `@cosmicdrift/kumiko-dev-server`:

      bunx kumiko-schema generate <name>
      bunx kumiko-schema apply
      bunx kumiko-schema baseline   # adopt an existing DB (tables already exist)
      bunx kumiko-schema status

  The dev `kumiko schema` command now delegates to the same core — one
  implementation, no drift.

### Patch Changes

- Updated dependencies [2c84510]
  - @cosmicdrift/kumiko-framework@0.19.0
  - @cosmicdrift/kumiko-bundled-features@0.19.0

## 0.18.0

### Patch Changes

- Updated dependencies [ff49c38]
  - @cosmicdrift/kumiko-framework@0.18.0
  - @cosmicdrift/kumiko-bundled-features@0.18.0

## 0.17.0

### Minor Changes

- 239e9dc: migrations: drizzle-free boot-gate + repair the `kumiko schema` CLI.

  Phase 1 of the migration-system consolidation (docs/plans/migration-system-consolidation.md):

  - new `assertKumikoSchemaCurrent` / `detectKumikoDrift` boot-gate validates
    `_kumiko_migrations` (applied + checksum) + `kumiko/migrations/.snapshot.json`
    (tables exist), instead of the drizzle journal. `runProdApp` now uses it;
    `options.migrations.dir` default is `./kumiko/migrations`.
  - export the migrate-runner / migrate-generator API from `@cosmicdrift/kumiko-framework/db`
    (`runMigrationsFromDir`, `loadMigrationsFromDir`, `fetchAppliedMigrations`,
    `generateMigration`, `loadSnapshotJson`, …) — the `kumiko schema` CLI imported
    these from the barrel where they were never exported (the command was broken).
  - `kumiko schema status` no longer imports `drizzle-orm`; new `kumiko schema baseline`
    marks checked-in migrations as applied without running their SQL (DB-adoption /
    legacy cutover).

  The legacy drizzle gate (`schema-drift.ts`, `kumiko migrate`) is untouched here and
  removed in Phase 3.

### Patch Changes

- Updated dependencies [239e9dc]
  - @cosmicdrift/kumiko-framework@0.17.0
  - @cosmicdrift/kumiko-bundled-features@0.17.0

## 0.16.0

### Patch Changes

- Updated dependencies [1dcc743]
- Updated dependencies [9aeabb3]
  - @cosmicdrift/kumiko-framework@0.16.0
  - @cosmicdrift/kumiko-bundled-features@0.16.0

## 0.15.0

### Patch Changes

- Updated dependencies [79d5891]
- Updated dependencies [5a7f7ac]
  - @cosmicdrift/kumiko-bundled-features@0.15.0
  - @cosmicdrift/kumiko-framework@0.15.0

## 0.14.0

### Minor Changes

- b8e1d48: scaffoldApp baut `src/run-config.ts` + `bin/main.ts` jetzt via ts-morph
  (AST) statt template-strings. Selbes Tool wie scaffoldAppFeature →
  ein konsistenter Mechanismus für generate + later modify. Plus:
  ts-morph als explicit dependency aufgenommen (war bisher nur via
  hoisted root-dep verfügbar; broken bei publish).

### Patch Changes

- ce23d48: `walkthrough.integration.ts` — DX-3.1 walkthrough-snapshot-test. Pins
  scaffoldApp + scaffoldAppFeature output gegen die Behauptungen in
  docs.kumiko.rocks/en/walkthrough/. Catches doc-drift ohne actual
  `bunx … && yarn install && bun run boot` CI-run.

  5 Tests: file-list, auto-mount-diff, run-config text-content,
  composeFeatures(includeBundled:true) = 7 features, bin/main auth.admin
  stub.

  - @cosmicdrift/kumiko-framework@0.14.0
  - @cosmicdrift/kumiko-bundled-features@0.14.0

## 0.13.0

### Minor Changes

- 7bd5c88: `KUMIKO_DRY_RUN_ENV=boot` mode for runProdApp — runs env-validation +
  composeFeatures + validateBoot + createRegistry without DB/Redis
  connect, exits with status 0 on success. Used by the
  `samples/apps/use-all-bundled` smoke-app (Sprint 9.8 Phase C / Empfehlung
  1 / canonical bug-catcher) and downstream by enterprise's
  `use-all-features` mirror. Render-modes (human|json|pulumi|k8s|1)
  behavior unchanged.
- 575752f: `scaffoldAppFeature` + `kumiko add feature <name>` — DX-2 aus DX-Roadmap.
  Scaffolded ein neues Feature in `src/features/<name>/` einer bereits via
  `kumiko new app` scaffolded App + **auto-mountet** es in `src/run-config.ts`
  via ts-morph (import + `APP_FEATURES`-array-entry, idempotent).

  User-Promise "defineFeature → nichts woanders eintragen" erfüllt für die
  run-config-Seite. FEATURE_IMPORT_REGISTRY in drizzle/generate.ts ist
  DX-4's Refactor — bei DX-1+DX-2-App noch nicht vorhanden.

  Usage (in einer DX-1-gescaffoldeten App):

  ```sh
  bunx kumiko add feature product-catalog
  # → src/features/product-catalog/{feature.ts,index.ts}
  # → src/run-config.ts auto-edited: import + APP_FEATURES-entry
  ```

- 3d5e9ef: `kumiko-schema-check` CLI — Empfehlung 3 aus Sprint-9.8-Retro
  (`luminous-watching-moler.md`). Diff't APP_FEATURES (runtime, aus
  `src/run-config.ts`) gegen FEATURE_IMPORT_REGISTRY (statisch, aus
  `drizzle/generate.ts`). Fängt Studio's 9.8-Drama: registry 18 features
  hinter APP_FEATURES → migrations fehlten für mounted features.

  Usage (im app-workspace):

  ```sh
  bunx kumiko-schema-check
  # or with custom paths:
  bunx kumiko-schema-check --run-config src/run-config.ts --generate drizzle/generate.ts
  ```

  Plus: 5 bundled-features hatten camelCase feature-names statt kebab-case
  (Memory `feedback_kebab_aggregates`) — aufgedeckt durch den schema-check
  gegen use-all-bundled. Fix: `channelEmail` → `channel-email`,
  `channelInApp` → `channel-in-app`, `channelPush` → `channel-push`,
  `rateLimiting` → `rate-limiting`, `rendererSimple` → `renderer-simple`.

  Plus `CHANNEL_IN_APP_FEATURE` und `RATE_LIMITING_FEATURE` Konstanten
  angepasst (waren intern auf camelCase, jetzt kebab-case).

- 46b84d0: `scaffoldApp` + `kumiko new app <name>` — DX-1.0 aus DX-Roadmap. Generiert
  ein lauffähiges App-Skelett (package.json, tsconfig, run-config mit
  secrets+sessions, bin/main.ts mit auth-admin-stub + deterministische
  tenant-UUID, .env.example, README) in `<cwd>/<name>/`.

  Boot-Pfad: `KUMIKO_DRY_RUN_ENV=boot bun bin/main.ts` läuft ohne DB/Redis.

  Held-back für spätere DX-Phasen: drizzle-setup (DX-1.1, blocked-by DX-4
  auto-registry), Dockerfile (existing `kumiko init-deploy`), first feature
  scaffold (existing `kumiko create` bzw. DX-2 `kumiko add feature`).

  Usage:

  ```sh
  bunx kumiko new app my-shop
  cd my-shop && yarn install
  cp .env.example .env  # JWT_SECRET + KUMIKO_SECRETS_MASTER_KEY_V1 setzen
  bun run boot          # → boot validation OK
  ```

### Patch Changes

- 2bd60c1: `buildServerBundle` BUILD_ONLY_EXTERNALS erweitert um drizzle-kit's
  dialect-resolver dynamic-imports: `@planetscale/database`, `@libsql/client`,
  `better-sqlite3`, `@neondatabase/serverless`, `@vercel/postgres`, `mysql2`.

  Aufgedeckt durch C1 Empfehlung 4 (bundle-smoke). Bisher schlug
  `bun build` an dynamic-imports im drizzle-kit auch wenn der App nur
  postgres nutzt. Externalisieren = build durchläuft + tree-shake wirft
  die ungenutzten driver-modules eh raus.

- 8bfb284: Dockerfile.template setzt `YARN_ENABLE_SCRIPTS=false` im Build-Stage. Fixt msgpackr-extract native-build-Failures (ARM, CI) und generell jeden transitiven Native-Dep — der Build-Stage bundlet nur JS via `bun build`, Runtime-Native-Deps werden separat im Runtime-Stage via `bun install --production` installiert. Apps die bisher per-package-Workarounds via `dependenciesMeta.<pkg>.built=false` in der App-package.json brauchten (studio, enterprise) können diese Entries nach Upgrade auf diese dev-server-Version entfernen.
- cc0ddc0: `Dockerfile.template` emits an inline `start.sh` for createBunServer command-override target.

  `infra/pulumi/bun-server.ts`'s `createBunServer` overrides the container command with `exec ./start.sh` after injecting DATABASE_URL from the init-container. Apps deployed via createBunServer crashed with `./start.sh: not found` until each one added a per-app `start.sh` in repo root (= studio's PR #22).

  Now the Dockerfile-template emits the file inline (`RUN printf … > ./start.sh && chmod +x`). Apps no longer need to ship one — the runtime stage generates it. Apps that don't go through createBunServer's command-override still boot via the bottom CMD; start.sh is dead-code in that case.

- Updated dependencies [7f56b2f]
- Updated dependencies [68b8118]
- Updated dependencies [9121928]
- Updated dependencies [72518fa]
- Updated dependencies [0a00e7b]
- Updated dependencies [aca1443]
- Updated dependencies [c6cb96c]
- Updated dependencies [3d5e9ef]
  - @cosmicdrift/kumiko-framework@0.13.0
  - @cosmicdrift/kumiko-bundled-features@0.13.0

## 0.12.2

### Patch Changes

- Updated dependencies [597de52]
  - @cosmicdrift/kumiko-framework@0.12.2
  - @cosmicdrift/kumiko-bundled-features@0.12.2

## 0.12.1

### Patch Changes

- Updated dependencies [f2ad7c4]
  - @cosmicdrift/kumiko-framework@0.12.1
  - @cosmicdrift/kumiko-bundled-features@0.12.1

## 0.12.0

### Patch Changes

- Updated dependencies [0c1ebe5]
  - @cosmicdrift/kumiko-bundled-features@0.12.0
  - @cosmicdrift/kumiko-framework@0.12.0

## 0.11.2

### Patch Changes

- Updated dependencies [92a84f0]
  - @cosmicdrift/kumiko-framework@0.11.2
  - @cosmicdrift/kumiko-bundled-features@0.11.2

## 0.11.1

### Patch Changes

- Updated dependencies [e6f702f]
  - @cosmicdrift/kumiko-bundled-features@0.11.1
  - @cosmicdrift/kumiko-framework@0.11.1

## 0.11.0

### Patch Changes

- Updated dependencies [30ea981]
- Updated dependencies [9347212]
  - @cosmicdrift/kumiko-framework@0.11.0
  - @cosmicdrift/kumiko-bundled-features@0.11.0

## 0.10.0

### Patch Changes

- Updated dependencies [d06f029]
- Updated dependencies [753d392]
  - @cosmicdrift/kumiko-framework@0.10.0
  - @cosmicdrift/kumiko-bundled-features@0.10.0

## 0.9.0

### Minor Changes

- 51e22f5: Add deploy-template scaffolding (Sprint 9.6).

  **New API:**

  - `scaffoldDeploy({ appName, port?, githubOrg?, destination?, force? })` exported from `@cosmicdrift/kumiko-dev-server`. Generates `deploy/Dockerfile`, `deploy/Dockerfile.dockerignore`, and `deploy/migrate-step.sh` from canonical templates shipped with the package. Substitutes `{{appName}}`, `{{port}}`, `{{githubOrg}}` placeholders.
  - New CLI command: `kumiko init-deploy --app <name> [--port <n>] [--github-org <org>] [--out <dir>] [--force]`.

  The templates are extracted from publicstatus's production-tested `deploy/Dockerfile` (node-alpine build stage → bun-alpine runtime, drizzle migrations baked in, healthcheck wired). Refuses to overwrite existing files unless `--force` is passed so a tuned per-app Dockerfile isn't clobbered.

  **Templates are a starting point, not a contract.** Apps should review and adjust:

  - **Image tag** is hardcoded `:latest` in `migrate-step.sh.template`. Swap to `:${BUILD_SHA}` for atomic deploys.
  - **DB defaults** in `migrate-step.sh.template` assume `db user = db name = appName`, host `db`, port `5432`. Adjust to your stack.
  - **`COPY /app/seeds`** assumes the app uses ES-Operations seed migrations. Comment out if your app has no `seeds/` directory (otherwise `docker build` fails).
  - **`docker build`-smoke-test:** the templates run untested against a non-publicstatus app-tree. Verify locally before pushing to CI.

  **Deferred to Sprint 9.7+:** `.github/workflows/build-image.yml.suggested`, `pulumi/secrets-bootstrap.sh`, `pulumi/extraEnv.snippet.ts`.

  **Plan-Doc drift (for 9.9 update):** Plan-Doc-Tabelle nennt `start.sh` (in-container migrate-then-run); diese Implementation liefert `migrate-step.sh` (host-side deploy-pipeline). Beide Konzepte sind gültig — Plan-Doc-Update sollte das klarstellen.

- 37fe758: `scaffoldDeploy()` inspects the app source-tree and emits Dockerfile blocks conditionally (Sprint 9.6 follow-up).

  **Why this exists:** Sprint 9.6's first Dockerfile.template hardcoded `COPY --from=build /app/seeds ./seeds` with a "comment out if you don't use it" note in the changeset. Apps without a `seeds/` directory (e.g. studio.kumiko.rocks) crashed in Docker-build with `failed to compute cache key: "/app/seeds": not found`. Root-cause was a framework issue (template too rigid), not a per-app symptom — the framework should detect what the app actually has.

  **Detection:**

  - `hasSeeds` — `exists(sourceDir/seeds)`. Drives the ES-Ops `COPY ./seeds` block in the runtime stage.
  - `hasPrivateGhPackages` — scan `package.json` `dependencies` + `devDependencies` for any `@cosmicdriftgamestudio/*` entry. Drives the `ARG GITHUB_TOKEN` blocks (multi-stage with explicit re-declaration inside the build-stage) and the `ENV GITHUB_TOKEN=${GITHUB_TOKEN}` re-export before `yarn install --immutable`.

  **Template syntax:** mustache-style block conditionals `{{#flag}}…{{/flag}}` (multi-line via `[\s\S]`, surrounding line stripped on falsy). Plain `{{key}}` placeholder substitution is unchanged.

  **New API:**

  - `ScaffoldDeployOptions.sourceDir?: string` — defaults to `destination`. Lets the caller scaffold into one dir while detecting optional surfaces in another (rare).
  - `ScaffoldDeployResult.detected: { hasSeeds, hasPrivateGhPackages }` — surfaced so the CLI can report what was emitted.

  **6 new tests:** seeds detection (with + without), GH-Packages detection (private + public-only + malformed package.json).

  Sprint 9.6's "starting point not contract" disclaimer in the original changeset is now obsolete for these two surfaces — apps no longer need to manually comment out lines.

### Patch Changes

- Updated dependencies [51e22f5]
  - @cosmicdrift/kumiko-framework@0.9.0
  - @cosmicdrift/kumiko-bundled-features@0.9.0

## 0.8.1

### Patch Changes

- Updated dependencies [4b5f91e]
  - @cosmicdrift/kumiko-framework@0.8.1
  - @cosmicdrift/kumiko-bundled-features@0.8.1

## 0.8.0

### Minor Changes

- f34af9a: Add framework-core env-schema (Sprint 9.2, Migration Phase 1).

  **New API:**

  - `frameworkCoreEnvSchema` exported from `@cosmicdrift/kumiko-dev-server` — Zod-object covering the vars read by framework-core: `PORT` (default `"3000"`), `DATABASE_URL`, `REDIS_URL`, `KUMIKO_INSTANCE_ID`, `KUMIKO_SKIP_ES_OPS`. `DATABASE_URL` + `REDIS_URL` carry `.meta({ kumiko: { pulumi: { secret: true } } })` so `KUMIKO_DRY_RUN_ENV=pulumi` emits `--secret` flags. Plus `FrameworkCoreEnv` type via `z.infer`. `NODE_ENV` is excluded: build-prod-bundle inlines it as a literal at build-time (esbuild define), so runtime env-validation can't observe it.
  - `composeEnvSchema({ core, features, extend, optionalFeatures })` accepts a new `core?` option. Keys from `core` are tagged with source `"framework-core"` in the resulting sources map and in `KumikoBootError.format()` output. Conflict detection runs across core/features/extend — a feature or `extend` block that re-declares a core var throws `KumikoBootError` at compose-time.

  **Why:** Phase 1 of the Sprint 9 env-schema migration (`kumiko-studio/docs/plans/sprint-9-env-schemas.md`). Apps wire `composeEnvSchema({ core: frameworkCoreEnvSchema, features, extend })` into `runProdApp` to get aggregated boot-validation for the vars that framework-core reads. `KUMIKO_DRY_RUN_ENV=pulumi|k8s` then enumerates them with source attribution per row — operators see "(framework-core)" next to `DATABASE_URL` rather than guessing whether the framework or the app is the consumer.

  **Backward-compat:** Purely additive. `runProdApp`'s existing `requireEnv("DATABASE_URL")` / `process.env["KUMIKO_INSTANCE_ID"]` reads remain unchanged. Apps that don't pass `envSchema` behave exactly as before.

  **Feature-specific vars (Phase 2):** `JWT_SECRET` (auth-email-password), `KUMIKO_SECRETS_MASTER_KEY_*` (secrets), `SMTP_*` (channel-email-smtp), `STRIPE_*` / `MOLLIE_*` (subscription-\*) stay scoped to their owning feature's `r.envSchema()` and are NOT in `frameworkCoreEnvSchema`.

- dff4123: Add Zod-based env-schema declarations and boot-time validation (Sprint 9.1).

  **New API:**

  - `r.envSchema(z.object({...}))` — declare per-feature env-vars at registration time.
  - `@cosmicdrift/kumiko-framework/env`: `composeEnvSchema({features, extend, optionalFeatures})` merges feature schemas into one app-wide schema, returning `{schema, sources}`. `parseEnv(schema, env, {sources, pulumiPrefix})` validates `process.env` and throws `KumikoBootError` listing ALL problems at once (aggregated, not first-fail).
  - `@cosmicdrift/kumiko-framework/env/dry-run`: `renderDryRun(composed, mode, opts)` for `human|json|pulumi|k8s` introspection of the required env-vars without booting.
  - `runProdApp({envSchema, pulumiPrefix, bootErrorReporter, envSource})` runs schema validation before any DB/Redis connection. `KUMIKO_DRY_RUN_ENV=1|human|json|pulumi|k8s` prints the inventory and exits.
  - Per-var metadata via Zod's `.meta({ kumiko: { pulumi: { name, generator, secret } } })` for deploy-time tooling overrides.

  **Backward-compat:** Apps without `envSchema` keep working — existing `requireEnv("DATABASE_URL")` calls in `runProdApp` are untouched. Sprint-9.2-9.5 migrates framework + bundled-features + apps to schema-only env handling.

  **Why:** 2026-05-21 Studio deploy stacked 7 hacks chasing missing env-vars (10+ pipeline-fail iterations, ended in rollback). Schema-first boot validation surfaces ALL misconfigs upfront with `pulumi config set …` suggestions, replacing the discover-by-failing loop with a single dry-run + secrets-bootstrap pass.

### Patch Changes

- Updated dependencies [145b8df]
- Updated dependencies [f34af9a]
- Updated dependencies [dff4123]
  - @cosmicdrift/kumiko-bundled-features@0.8.0
  - @cosmicdrift/kumiko-framework@0.8.0

## 0.7.0

### Minor Changes

- bcf43b6: es-ops: `SeedMembershipRow` exposes `streamTenantId` (stream-tenant aus `kumiko_events.v1`) neben dem payload-`tenantId`. Seed-Authors müssen den `kumiko_events`-JOIN nicht mehr selbst bauen — `m.streamTenantId` ist der korrekte Wert für `systemWriteAs`'s `tenantIdOverride` wenn das Aggregate von einem fremden Executor angelegt wurde (typisches `seedTenantMembership(by=systemAdmin)`-Pattern).

### Patch Changes

- Updated dependencies [bcf43b6]
  - @cosmicdrift/kumiko-framework@0.7.0
  - @cosmicdrift/kumiko-bundled-features@0.7.0

## 0.6.0

### Minor Changes

- 8489d18: feat(es-ops): Phase 1.5 — tenantIdOverride + dry-run-validator + E2E-Test + Doku

  Phase 1.5 schließt die Lücken aus Phase 1 die den ersten Driver-Use-Case
  (publicstatus admin-roles) blockten. Siehe Retro:
  `kumiko-platform/docs/plans/features/es-ops-phase1-retro.md` (PR #9).

  **A1 — tenantIdOverride:**
  `SeedMigrationContext.systemWriteAs(qn, payload, tenantIdOverride?)`.
  Default SYSTEM_TENANT_ID (unverändert für System-scope-Aggregates wie
  config-values). Mit override: `createSystemUser(tenantIdOverride)` als
  Executor, damit der Event-Store-Executor den Aggregate-Stream im
  richtigen Tenant findet. Fix für die `version_conflict`-Klasse-Bug
  (Memory `feedback_event_store_tenant_consistency.md`).

  **A2 — dry-run-validator:**
  Runner parsed seed-files vor `migration.run()` per regex
  `systemWriteAs\(["']([^"']+)["']`, sammelt handler-QNs, validiert
  gegen `registry.getWriteHandler(qn)`. Fail-fast mit klarer Message

  - Datei + QN statt zur Runtime "handler not found". Catched camelCase-
    typos (kebab-case-vs-camelCase Drift) + andere QN-Drift zur Boot-Zeit.
    runProdApp reicht den richtigen Registry rein (`registry` neu in
    RunPendingSeedMigrationsArgs).

  **A3 — E2E-Test:**
  `packages/bundled-features/src/__tests__/es-ops-e2e.integration.ts`
  mit `setupTestStack`-Pattern: tenant+config Features echt geladen,
  echtes Membership-Aggregate via TenantHandlers.addMember im Demo-Tenant,
  seed-migration ruft update-member-roles mit tenantIdOverride → write
  geht durch, Marker landed, Event in Store, Read-Model aktualisiert.
  Plus typo-Test: seed mit camelCase fail-t Dry-Run mit
  `/dry-run found.*unknown handler-QN/`. **TDD-First**: ohne A1+A2 wäre
  der test rot.

  **A4 — Doku:**
  `framework/src/es-ops/README.md` erweitert um „Wann brauche ich
  tenantIdOverride?" + „Deployment-Anforderungen" (Docker COPY, Idempotenz,
  Multi-Replica) + „Lokaler Smoke vor Push". Recipe-README + seed-files
  auf neue API aktualisiert.

  **A5 — Smoke-Skript-Template:**
  `samples/recipes/seed-migration/scripts/smoke.ts` als copy-paste-Template
  für App-Authors: Bun-runnable, offline (read-only, kein DB-Write),
  validiert Module-Load + QN-Resolution + System-User-Access. Recipe-
  README dokumentiert Pflicht-Pattern.

  **Bonus-Fix:**
  `tenant:write:create`-access auf `["system", "SystemAdmin"]` erweitert
  (symmetrisch zu update-member-roles). Aufgedeckt durch Recipe-Smoke +
  initial-tenants-Seed. Pinning-Test in `tenant.integration.ts` updated.

  **Test-State:** 45/45 grün (Pre-Push). Typecheck clean. Biome clean.
  as-cast-Audit clean. Guard-silent-skip clean. Recipe-Smoke clean.

  **Folge-Step (separater PR):** publicstatus driver-sample reaktivieren
  mit lokalem Pre-Push-Smoke gegen publicstatus' echtes Feature-Set.

### Patch Changes

- Updated dependencies [8489d18]
  - @cosmicdrift/kumiko-framework@0.6.0
  - @cosmicdrift/kumiko-bundled-features@0.6.0

## 0.5.2

### Patch Changes

- 4f0d781: fix(tenant): updateMemberRoles erlaubt "system"-Rolle (symmetrisch zu create)

  Drift innerhalb des tenant-Features: `tenant:write:create` akzeptierte
  `["system", "SystemAdmin"]`, `tenant:write:update-member-roles` aber
  nur `["SystemAdmin"]`. Konsequenz: ops-tooling und seed-migrations
  (`createSystemUser` mit `roles: ["system"]`) konnten den Handler nicht
  aufrufen — `access_denied`.

  Live entdeckt beim ersten Driver-Sample der es-ops Phase 1: publicstatus
  seed `2026-05-20-fix-admin-roles.ts` rief `update-member-roles` via
  `systemWriteAs` → access_denied → Pod CrashLoopBackOff.

  Plus access-rule-Pinning-Test in `tenant.integration.ts`-scenario-7.

- Updated dependencies [4f0d781]
  - @cosmicdrift/kumiko-framework@0.5.2
  - @cosmicdrift/kumiko-bundled-features@0.5.2

## 0.5.1

### Patch Changes

- 0e00015: fix(es-ops): path.resolve statt path.join für seedsDir → seed-files

  Bun's `await import()` braucht absolute Pfade. Wenn der App-Author
  `runProdApp({ seedsDir: "./seeds" })` setzt (relativ), würde
  `path.join("./seeds", "foo.ts")` einen relativen Pfad liefern → Bun's
  Import-Resolver such relativ zum `runner.ts`-Modul (nicht zum
  `process.cwd()`) → `Cannot find module 'seeds/...' from '<runner-path>'`.

  `path.resolve` löst gegen `process.cwd()` auf → absolute Pfade →
  Import funktioniert. Aufgedeckt beim ersten Live-Boot der publicstatus-
  Driver-Migration (Pod CrashLoopBackOff).

- Updated dependencies [0e00015]
  - @cosmicdrift/kumiko-framework@0.5.1
  - @cosmicdrift/kumiko-bundled-features@0.5.1

## 0.5.0

### Minor Changes

- 7ff69ab: feat(es-ops): Phase 1 — file-based seed-migrations

  Neues first-class Operations-Pattern fürs Framework. Liefert `seed-migrations`
  als drizzle-migrate-equivalent für Event-Sourcing-Aggregate-Updates die
  idempotent-Seeder nicht erfassen können (z.B. „Member hat schon eine
  Rolle, aber jetzt soll noch eine dazukommen").

  Public-API:

  - `runProdApp({ seedsDir })` — Auto-apply pending Migrations beim Boot
  - `SeedMigration`-Interface (default-Export einer `seeds/<id>.ts`-File)
  - `SeedMigrationContext` mit `systemWriteAs` (ruft existing write-handler
    als System-User) + Read-Helpers (`findUserByEmail`,
    `findMembershipsOfUser`, `findTenants`)
  - CLI: `bunx kumiko ops seed:new|status|apply`
  - Tracking-Table `kumiko_es_operations` mit `operation_type`-Discriminator
    (vorbereitet auf Phase 2+ Operations: projection-rebuild, event-replay,
    stream-migration, ...)
  - Env-Flags: `KUMIKO_SKIP_ES_OPS=1` (alle skippen für Recovery),
    `KUMIKO_SKIP_ES_OPS_<ID>=1` (einzelne kaputte skippen)

  Garantien: single-run via tracking, atomic via per-migration-Tx,
  chronological order via filename-prefix, fail-stop bei Failure (kein
  Partial-Apply), ES-konform via Handler-Dispatch.

  Sub-path-Export: `@cosmicdrift/kumiko-framework/es-ops`

  Plan-Doc: `kumiko-platform/docs/plans/features/es-ops.md`
  Recipe: `samples/recipes/seed-migration/`
  Driver-Use-Case: publicstatus admin-roles-drift (parallel-Branch
  `feat/es-ops-driver-admin-roles`).

  Phase 2+ skizziert + offen markiert — Implementation pro Use-Case.

### Patch Changes

- Updated dependencies [7ff69ab]
  - @cosmicdrift/kumiko-framework@0.5.0
  - @cosmicdrift/kumiko-bundled-features@0.5.0

## 0.4.1

### Patch Changes

- 010b410: feat(auth-email-password): "Bestätigungs-Mail erneut senden" im LoginScreen

  LoginScreen bietet bei reason=email_not_verified jetzt einen Resend-Link
  im Fehler-Banner — der existierende `requestEmailVerification`-Endpoint
  wird direkt aufgerufen, der Banner wechselt nach Erfolg zum Info-Variant
  ("Wir haben dir eine neue Bestätigungs-Mail geschickt.").

  UX-Details:

  - Bei 429 → inline-Hint "Bitte warte kurz und versuche es erneut."
  - Bei Netzwerk/sonstigen Fehlern → inline-Hint "Konnte nicht senden."
  - Anti-Typo-Gate: ändert der User die Email-Eingabe nach dem Login-Fail,
    verschwindet der Resend-Link — sonst würde Resend silent-success an die
    geänderte (potentiell typoed) Adresse gehen ohne User-Feedback.
  - Andere Failure-Codes (invalid_credentials etc.) zeigen weiterhin keinen
    Resend-Link.

  i18n: 4 neue Keys (DE+EN) im `auth.login.resend*`-Namespace, additive.
  Apps die ihre Translations override-en müssen nichts ändern.

  Additive UI-Feature — keine API-Breaks, keine Schema-Migration.

- Updated dependencies [010b410]
  - @cosmicdrift/kumiko-framework@0.4.1
  - @cosmicdrift/kumiko-bundled-features@0.4.1

## 0.4.0

### Minor Changes

- 825e7d2: Visual-Tree V.1.4 → V.1.6 — Feature-complete Editor + Folder-Hierarchy + Roving-tabindex.

  **V.1.4** — explicit `folder?: string` Schema-Field auf text-block-entity. Slug bleibt
  kebab-only validiert, Folder explizit gesetzt. Tree gruppiert via `groupBlocksByFolder`
  (ersetzt `groupBlocksBySlugPrefix`). `Subscribe<T>` Signature um optional `emitError`
  erweitert für explicit async-error-Pfade. ProviderBranch zeigt Error-Banner mit
  Retry-Button. Drift-Test pinnt seedTextBlock-vs-set.write Slug-Validation.

  **V.1.4b** — URL-State-Routing für Editor-Target via `nav.searchParams`. F5 + Back-Button
  stellen den Editor-State wieder her. Format: `?t=text-content:edit&a_slug=...&a_lang=...`.
  Plus `useDispatchTarget` hook ersetzt globalen `dispatchTarget` als empfohlenen Production-
  Pfad (legacy bleibt für Test-Hooks).

  **V.1.5** — Arrow-Key-Navigation (`<aside role="tree">`, ARIA-tree-Pattern) + SSE-driven
  Tree-Refresh. `ClientFeatureDefinition.treeEntities?: string[]` listet Entity-Namen pro
  Provider; live-events triggern provider-re-mount → Stale-Tree-state="stub"→"filled"
  flippt nach save automatisch.

  **V.1.5c+d** — Active-Node-Highlight (explicit blue + 2px border-l + scrollIntoView),
  VS-Code-Polish (compact spacing, focus-visible, folder-icon-color text-amber, indent-
  guides per ancestor-depth), Folder-Wrapper für legal-pages ("📁 Legal" + slug-first
  Verschachtelung) und text-content ("📁 Content").

  **V.1.6** — Multi-level Folder-Splitting (`folder="page/marketing"` → nested folders,
  walk-or-create-pattern, folder/leaf-collision-tolerant). Roving-tabindex (nur focused-
  treeitem hat tabIndex=0, Tab cyclt aus dem Tree raus).

  35/35 kumiko check PASS, 13/13 group-blocks + 22/22 text-content integration tests grün.
  Browser + Keyboard lokal validated.

  **Breaking**: `TreeContext` Type entfernt (V.1.2 SR2-Rip — war nie genutzt). Provider sind
  session-bound: `TreeChildrenSubscribe = () => Subscribe<T>` statt `(ctx) => Subscribe<T>`.

  **V.1.7-Followups**: useEffect-deps in VisualTree-focus-init (Performance), Cancellation-
  Token in TreeProvider's fetch (emit-after-unmount-warning), inline-rename, drag-drop,
  file-icons per slug-extension, parent-jump bei ArrowLeft auf collapsed-item.

### Patch Changes

- Updated dependencies [825e7d2]
  - @cosmicdrift/kumiko-framework@0.4.0
  - @cosmicdrift/kumiko-bundled-features@0.4.0

## 0.3.0

### Minor Changes

- 0.3.0 bringt zwei neue Subsysteme (Step-Engine Tier-3 + Visual-Tree) plus
  eine AST-Codemod-Pipeline als Vorarbeit für den L2-AI-Layer.

  ### Breaking Changes

  - `skipTransitionGuard` → `unsafeSkipTransitionGuard` (Rename in
    feature-ast + engine). Der `unsafe`-Prefix macht die Tragweite des
    Casts sichtbar und ist konsistent zur `unsafeProjectionUpsert`- und
    `r.rawTable`-Konvention. Migration: 1:1-Ersetzung, keine Verhaltens-Änderung.

  ### Features

  - **Step-Engine M.4 — Tier-3 Workflow-Engine.** Neue Step-Vocabulary
    `wait`, `waitForEvent`, `retry` ermöglicht persistierte Long-Running-Flows
    über Job-Boundaries hinweg. Q7 Snapshot-at-Start hängt jedem Step-Run
    einen SHA-256-Fingerprint des Aggregat-Zustands an, sodass Replays
    deterministisch gegen den ursprünglichen Eingangszustand laufen.
  - **Visual-Tree V.1.x — Tree-API + Editor-Panel.** Neue `VisualTree`-
    Component plus TreeProvider-Pattern; erste TreeProviders für
    `text-content` und `legal-pages` (CMS-light + Impressum/Privacy).
    Fundament für den späteren No-Code-Designer (~3000 LOC, 98 Tests).
  - **Codemod-Pipeline.** AST-basierte Patcher-Module für strukturelle
    Feature-Edits — wird vom kommenden L2-AI-Layer als Tool-Surface
    verwendet, ist aber eigenständig nutzbar für ts-morph-style Migrationen.
  - **user-data-rights Sample-Recipe.** DSGVO Art. 15/17/18/20 vollständig
    als Sample-Recipe (`samples/recipes/`) inklusive README — zeigt die
    Export- und Forget-Pipeline gegen den `compliance-profiles`-Default
    (`eu-dsgvo`).

  ### Fixes

  - `tier-engine`: auto-default-tier-Hook benutzt jetzt `ctx.db.raw` für
    Event-Store-Operationen (#37, vorher: stiller Bug, 22 Tage live).
  - `engine`: unsafe-projection-upsert nutzt `as never` statt `as any` —
    schmaler Cast-Surface, weniger Compiler-Knebel.
  - `visual-tree`: runtime-isolation marker für client-konsumierte Files,
    damit der Multi-Entry-Build den richtigen Bundle-Split bekommt.
  - `feature-ast`: vollständiger `unsafeSkipTransitionGuard`-Rename (war
    in zwei Modulen noch der alte Name).
  - `framework`: Error-Reasons + `noConsole`-Lint + No-Date-API-Guard
    wieder push-ready.

  ### Library-Updates

  hono 4.12, jose 6.2, stripe 22.1, meilisearch 0.58, marked 18,
  bun-types 1.3.13, lucide-react 1.14, bullmq 5.76, ioredis 5.10,
  i18next 26.0, react + radix-ui-primitives auf aktuelle Minors.

### Patch Changes

- Updated dependencies
  - @cosmicdrift/kumiko-framework@0.3.0
  - @cosmicdrift/kumiko-bundled-features@0.3.0

## 0.2.3

### Patch Changes

- Updated dependencies [1dbd038]
  - @cosmicdrift/kumiko-bundled-features@0.2.3
  - @cosmicdrift/kumiko-framework@0.2.3

## 0.2.2

### Patch Changes

- 7a7da3e: Re-publish 0.2.1 → 0.2.2 mit korrekt aufgelösten cross-package-Versionen.
  0.2.1 hatte `workspace:*` als Wert in den dependencies (npm publish ohne
  yarn-pack rewrite), Konsumenten bekamen "Workspace not found".

  publish-with-oidc.sh nutzt jetzt `yarn pack` (rewrited workspace:\*) +
  `npm publish <tarball>` (OIDC + provenance).

- Updated dependencies [7a7da3e]
  - @cosmicdrift/kumiko-framework@0.2.2
  - @cosmicdrift/kumiko-bundled-features@0.2.2

## 0.2.1

### Patch Changes

- 48b7f6a: CI: switch publish to npm-CLI with OIDC Trusted Publishing + provenance.
  No source changes — verifies the new publish path produces a verified-
  provenance attestation on npmjs.com instead of token-based publish.
- Updated dependencies [48b7f6a]
  - @cosmicdrift/kumiko-framework@0.2.1
  - @cosmicdrift/kumiko-bundled-features@0.2.1

## 0.2.0

### Minor Changes

- 6c70b6f: fix(tenant): seedTenant idempotent gegen Event-Store-Projection-Drift.

  Verhindert version_conflict beim App-Boot wenn Aggregat existiert aber
  Projection-Row fehlt (rebuild-drift, async-lag, manueller DB-Eingriff).

### Patch Changes

- Updated dependencies [6c70b6f]
  - @cosmicdrift/kumiko-framework@0.2.0
  - @cosmicdrift/kumiko-bundled-features@0.2.0

## 0.1.0

### Minor Changes

- 59ba6d7: Initial public release of Kumiko — AI-native backend builder.

  What ships in 0.1.0:

  - **Engine** (`@cosmicdrift/kumiko-framework`): `defineFeature`, `r.entity`, `r.writeHandler`, `r.queryHandler`, `r.projection`, `r.multiStreamProjection`, `r.hook`, `r.translations`, `r.crud`, `r.referenceData`, `r.screen`, `r.nav`, `r.authClaims`, full lifecycle pipeline with field-level access checks
  - **Pipeline** (`@cosmicdrift/kumiko-framework`): `createDispatcher`, JWT auth via jose, Zod schema validation, role-based access checks, command/write/query split
  - **DB** (`@cosmicdrift/kumiko-framework`): Drizzle helpers (`buildDrizzleTable`, `applyCursorQuery`), CRUD executor, Postgres dialect, optimistic locking, soft delete, multi-tenant scoping
  - **Event sourcing** (`@cosmicdrift/kumiko-framework`): aggregate streams, single + multi-stream projections, event upcasters, asOf queries, archive support, AsyncDaemon-pattern dispatcher
  - **Bundled features** (`@cosmicdrift/kumiko-bundled-features`): auth-email-password, sessions, tenants, users, jobs, secrets, file-provider-s3, mail-transport-smtp/inmemory, billing-foundation, cap-counter, channel-in-app, delivery, feature-toggles, legal-pages
  - **Renderer** (`@cosmicdrift/kumiko-renderer`, `@cosmicdrift/kumiko-renderer-web`): schema-driven CRUD UI for React + Expo Web, override paths, list debounce, theme tokens
  - **Headless** (`@cosmicdrift/kumiko-headless`): view-models for list/edit screens, locale-aware
  - **Dev server** (`@cosmicdrift/kumiko-dev-server`): `runDevApp`, `runProdApp`, `kumiko-build` for production bundles (client + server), Docker-ready
  - **Realtime** (`@cosmicdrift/kumiko-dispatcher-live`): SSE broadcast across tenants, Redis Pub/Sub backend
  - **CLI** (`bin/kumiko.ts`): interactive dev menu, test runners, check pipeline (Biome + TypeScript + 18 guards + Vitest)

  This is a pre-1.0 release — APIs may change between minor versions. Breaking changes will be documented per release.

### Patch Changes

- Updated dependencies [59ba6d7]
  - @cosmicdrift/kumiko-framework@0.1.0
  - @cosmicdrift/kumiko-bundled-features@0.1.0
