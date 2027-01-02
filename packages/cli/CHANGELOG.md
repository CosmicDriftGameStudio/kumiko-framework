# @cosmicdrift/kumiko-cli

## 0.432.0

### Patch Changes

- aec85ed: The package descriptions on npm say in plain words what each package is for.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Package descriptions on npm say what each package is for
  detail: Twelve packages have a new `description` in their package.json. No code changes.
  -->
- Updated dependencies [51f369b]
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
- Updated dependencies [aec85ed]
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
- Updated dependencies [f618d02]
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
  - @cosmicdrift/kumiko-dev-server@0.432.0
  - @cosmicdrift/kumiko-bundled-features@0.432.0
  - @cosmicdrift/kumiko-renderer@0.432.0
  - @cosmicdrift/kumiko-server-runtime@0.432.0
  - @cosmicdrift/kumiko-framework@0.432.0
  - @cosmicdrift/kumiko-testing@0.432.0
  - @cosmicdrift/kumiko-guards@0.432.0
  - create-kumiko-app@0.432.0
  - @cosmicdrift/kumiko-feature-ast@0.432.0

## 0.431.0

### Patch Changes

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
- Updated dependencies [c740bc4]
- Updated dependencies [a91c571]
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
  - @cosmicdrift/kumiko-framework@0.431.0
  - @cosmicdrift/kumiko-renderer@0.431.0
  - @cosmicdrift/kumiko-server-runtime@0.431.0
  - @cosmicdrift/kumiko-bundled-features@0.431.0
  - @cosmicdrift/kumiko-testing@0.431.0
  - @cosmicdrift/kumiko-feature-ast@0.431.0
  - @cosmicdrift/kumiko-dev-server@0.431.0
  - create-kumiko-app@0.431.0
  - @cosmicdrift/kumiko-guards@0.431.0

## 0.430.0

### Patch Changes

- 7d0b76d: `createMcpServerFeature({ generatedTools: false })` offers over MCP only what `queryAllowlist` and `writeAllowlist` name. An MCP token can no longer be created for a tenant where `mcp-server` is switched off.
  
  <!-- kumiko-changes
  feature: mcp-server
  type: improvement
  title: MCP can be restricted to the allowlists, and no MCP token is created where MCP is off
  detail: The new option generatedTools (default true) turns off the generated get, list, search and find-by tools; they are neither listed nor callable, and the tool name snapshot follows the same rule. Creating a token of kind mcp is refused with 422 mcp_not_enabled (before the sign-in check) when mcp-server is mounted but it or audit is off for the tenant, instead of handing out a token the route answers with 403. Api tokens are unaffected.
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
- Updated dependencies [4266566]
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
  - @cosmicdrift/kumiko-feature-ast@0.430.0
  - @cosmicdrift/kumiko-dev-server@0.430.0
  - @cosmicdrift/kumiko-testing@0.430.0
  - create-kumiko-app@0.430.0

## 0.429.0

### Patch Changes

- b31e7ae: Every Kumiko app can be an MCP server at `/api/mcp`.
  
  <!-- kumiko-changes
  feature: mcp-server
  type: improvement
  title: Every Kumiko app can be an MCP server at `/api/mcp`
  detail: Mount `createMcpServerFeature()` and external agents (Claude, Claude Code, n8n) call your handlers as MCP tools with a personal access token. Only low-risk queries and allowlisted proposal writes are exposed, filtered by token scopes; tool names are a checked contract. List handlers take a new `changedSince` filter for reading changes.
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
  - @cosmicdrift/kumiko-dev-server@0.429.0
  - @cosmicdrift/kumiko-renderer@0.429.0
  - @cosmicdrift/kumiko-guards@0.429.0
  - @cosmicdrift/kumiko-testing@0.429.0
  - create-kumiko-app@0.429.0
  - @cosmicdrift/kumiko-feature-ast@0.429.0

## 0.428.0

### Patch Changes

- a5bfa04: `kumiko check` no longer reports a missing `prepare` script for an app that sits below another git root.
  
  <!-- kumiko-changes
  feature: cli
  type: fix
  title: The script check does not require prepare below another git root
  detail: In a monorepo subfolder `kumiko-managed` does not own `.husky`, so the standard script `prepare` (which points `core.hooksPath` at it) is only required for an app at its git root.
  -->
- bf811d2: Dependency updates (non-major) and Biome 2.6.10 in the app scaffold and presets.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Non-major dependency updates
  detail: Patch and minor updates of the runtime and dev dependencies. New apps are scaffolded with Biome 2.6.10, and the Biome presets point at the 2.6.10 schema.
  -->
- 05eb61c: handbook-knowledge gets a guides screen for people: search over the task pages, areas, guides that fit the last page, and a reading view per guide with "Start with AI". `HandbookHelpAction` is a header button that opens the guides for the page on screen in a side panel. helpdesk lists a signed-in user's own requests with status and the latest answer (`helpdesk:screen:my-requests`), and a report takes the page it came from. The renderer exports `useActiveScreenId`, `useLastWorkScreenId` and `useWorkspaceIdForScreen`. `renderSafeMarkdown` takes optional `gfm` and `rewriteHref`.
  
  <!-- kumiko-changes
  feature: handbook-knowledge
  type: improvement
  title: Guides screen with search, areas and a reading view, plus a "help for this page" panel
  detail: The screen is mounted with handbookKnowledgeClient() and navved by the app; exampleSearches, reportScreen and readerAccess (who may read the guides; defaults to access, which gates the AI tools) are new options. Screen pages in the handbook set the order of their guides with `prozesse` in the frontmatter (the catalog carries it as `processes`, guide ids like `prozess-mahnung`). Search ranks by the number of matching words; guides without a nav screen are placed by their feature. HandbookHelpAction goes into the shell's topbarActions. The AI tools list-pages and read-page are unchanged. renderSafeMarkdown accepts gfm and rewriteHref.
  -->
  
  <!-- kumiko-changes
  feature: helpdesk
  type: improvement
  title: "My requests" for signed-in users and the page a report came from
  detail: The query helpdesk:query:my-requests reads only the caller's own requests and returns the latest answer text without author or delivery data. The report form prefills `page` from the link (`?page=`) and shows it read-only. No new column, no migration.
  -->
- 0ba3911: The native shell draws charts and opens images full screen. A hand-built screen without a native component shows an "open on the web" page, and `kumiko check` warns about hand-built screens without a native decision.
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Native charts and image viewer
  detail: The native shell draws line, stacked column and segment bar charts and opens images in a full-screen viewer with paging and swipe-down to close.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: Web-only page for hand-built screens in the native shell
  detail: A custom screen without a native component shows "Only available on the web" with an "Open on the web" button that opens the screen's web address (`webUrl` of the shell, default the server address). In development the shell logs the affected screens once.
  -->
  
  <!-- kumiko-changes
  feature: cli
  type: improvement
  title: kumiko check warns about hand-built screens without a native decision
  detail: The agent step of `kumiko check` lists custom screens that declare neither `native: "web-only"` nor `native: "implemented"`. The warning does not fail the run.
  -->
  
  <!-- kumiko-changes
  feature: types
  type: improvement
  title: native field on custom screens
  detail: A custom screen can declare `native: "web-only"` or `native: "implemented"` to state whether the native app has its own component.
  -->
- c1d3342: kumiko-upgrade no longer marks the Migration-DML Guard entry as not applicable for apps the guard fails.
  
  <!-- kumiko-changes
  feature: guards
  type: fix
  title: kumiko-upgrade decides the Migration-DML Guard entry with the guard's own rule
  detail: The upgrade scan resolved the Migration-DML Guard entry as not applicable when no file contained the text INSERT INTO read_ or a similar phrase, which misses quoted and multi-line statements in old migrations; the push hook then failed. The entry now stays open whenever the guard finds DML on a read_* or kumiko_* table in a migration, and the upgrade output names the baseline command.
  migration: If kumiko-upgrade already marked the Migration-DML Guard entry as not applicable and the guard fails, freeze the old migrations once with bunx kumiko-guards guards --write-baseline --guard="Migration-DML Guard" and commit .kumiko-migration-dml-baseline.json.
  -->
- a5bfa04: Search lists refetch after the index holds the write, and `kek rewrap` prints how many subjects a concurrent run took over.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Search lists no longer refetch before the search index holds the write
  detail: The search consumer sends a `search.indexed` frame per tenant and entity type once the index accepted the write, because the entity's own event frame often arrives earlier. Held events send nothing, and a failing publish is logged without holding the cursor. `SearchEventConsumerOptions.onIndexed` exposes the hook.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: fix
  title: Queries with a search term refetch on the index-commit signal
  detail: `useQuery({ live: true })` refetches on `search.indexed` only when the payload has a non-empty `search`; other queries ignore it. `useLiveRefetch` refetches on it by default and takes `refetchOnSearchIndexed: false` to opt out. The event type is exported as `SEARCH_INDEXED_EVENT_TYPE`.
  -->
  
  <!-- kumiko-changes
  feature: cli
  type: fix
  title: kek rewrap reports subjects skipped because a concurrent run moved them
  detail: The summary of `kumiko kek rewrap` has a `skipped concurrent` line next to `skipped erased`.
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
- Updated dependencies [cb3344d]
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
- Updated dependencies [a5bfa04]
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
- Updated dependencies [4d88fe6]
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
- Updated dependencies [15a4b66]
- Updated dependencies [7007046]
- Updated dependencies [9c7a859]
- Updated dependencies [d48ec23]
  - @cosmicdrift/kumiko-bundled-features@0.428.0
  - @cosmicdrift/kumiko-framework@0.428.0
  - @cosmicdrift/kumiko-renderer@0.428.0
  - @cosmicdrift/kumiko-dev-server@0.428.0
  - @cosmicdrift/kumiko-server-runtime@0.428.0
  - @cosmicdrift/kumiko-feature-ast@0.428.0
  - @cosmicdrift/kumiko-testing@0.428.0
  - @cosmicdrift/kumiko-guards@0.428.0
  - create-kumiko-app@0.428.0

## 0.427.0

### Patch Changes

- f42def8: `rewrapSubjectKeys` accepts a KEK source per side (plaintext or KMS wiring), and `kumiko kek rewrap` / `kumiko kek rewrap-blind-index-key` run it from env.
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: KEK rewrap and blind-index key re-encryption across two KEK sources, plaintext or KMS
  detail: `rewrapSubjectKeys` and the new `kumiko kek` commands take source and target KEK in either form, so subject keys move between deployments without a plaintext KEK leaving the process.
  -->
  
  ## Release-Notiz
  
  Additive. Target side reads the standard KEK env names, source side the same names with a `SOURCE_` prefix; source and target `PLATFORM_KEK_VERSION` must differ. `kumiko kek rewrap` is a dry run unless `--apply` is passed and prints counts and grouped failure reasons only (no subject ids).
- 853f844: Log redaction, the custom CSS filter, string trims and text parsing no longer slow down quadratically on long runs of the same characters; results are unchanged.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: Log redaction, CSS filter and string trims scan long inputs once
  detail: URL and email redaction in logs, the custom CSS function check, trailing slash, dash, equals and newline trims, and several parsers in the CLI, dev server and guards rescanned long runs of the same characters once per character. They now scan each run once. Output is unchanged.
  -->
- Updated dependencies [c3994b1]
- Updated dependencies [4c23c5e]
- Updated dependencies [9c25606]
- Updated dependencies [c3994b1]
- Updated dependencies [c3994b1]
- Updated dependencies [c3994b1]
- Updated dependencies [a937e9d]
- Updated dependencies [149c946]
- Updated dependencies [de66efa]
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
- Updated dependencies [2b2f2e7]
- Updated dependencies [c3994b1]
- Updated dependencies [1fff5d3]
- Updated dependencies [3977706]
- Updated dependencies [909c26c]
- Updated dependencies [e4d3302]
- Updated dependencies [c3994b1]
  - @cosmicdrift/kumiko-framework@0.427.0
  - @cosmicdrift/kumiko-renderer@0.427.0
  - @cosmicdrift/kumiko-bundled-features@0.427.0
  - @cosmicdrift/kumiko-server-runtime@0.427.0
  - @cosmicdrift/kumiko-dev-server@0.427.0
  - @cosmicdrift/kumiko-feature-ast@0.427.0
  - create-kumiko-app@0.427.0
  - @cosmicdrift/kumiko-testing@0.427.0
  - @cosmicdrift/kumiko-guards@0.427.0

## 0.426.1

### Patch Changes

- Updated dependencies [b87d038]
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
  - @cosmicdrift/kumiko-dev-server@0.426.1
  - @cosmicdrift/kumiko-framework@0.426.1
  - @cosmicdrift/kumiko-bundled-features@0.426.1
  - @cosmicdrift/kumiko-server-runtime@0.426.1
  - @cosmicdrift/kumiko-testing@0.426.1
  - @cosmicdrift/kumiko-renderer@0.426.1
  - create-kumiko-app@0.426.1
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
  - @cosmicdrift/kumiko-bundled-features@0.426.0
  - @cosmicdrift/kumiko-framework@0.426.0
  - @cosmicdrift/kumiko-testing@0.426.0
  - @cosmicdrift/kumiko-dev-server@0.426.0
  - @cosmicdrift/kumiko-server-runtime@0.426.0
  - @cosmicdrift/kumiko-feature-ast@0.426.0
  - @cosmicdrift/kumiko-guards@0.426.0
  - create-kumiko-app@0.426.0

## 0.425.1

### Patch Changes

- Updated dependencies [e960a41]
  - @cosmicdrift/kumiko-framework@0.425.1
  - @cosmicdrift/kumiko-bundled-features@0.425.1
  - @cosmicdrift/kumiko-dev-server@0.425.1
  - @cosmicdrift/kumiko-guards@0.425.1
  - @cosmicdrift/kumiko-renderer@0.425.1
  - @cosmicdrift/kumiko-server-runtime@0.425.1
  - @cosmicdrift/kumiko-testing@0.425.1
  - create-kumiko-app@0.425.1
  - @cosmicdrift/kumiko-feature-ast@0.425.1

## 0.425.0

### Minor Changes

- 34cf35e: `kumiko agent lint` exits 1 when an agent-callable write handler lacks a title or field-label translation.
  
  <!-- kumiko-changes
  feature: agent-tools
  type: breaking
  title: Agent lint fails on missing handler translations
  detail: The handler translation gaps that `kumiko agent lint` listed as warnings now fail the command, and `kumiko check` with it. A fully spelled-out key counts from any mounted feature, as on the client, so an app labels handlers that a bundled feature derives from its config, such as template-resolver's `<id>-set` for each declared collection. App-local tests that asserted the same titles are no longer needed.
  migration: Add the reported title and field-label keys (`handlerTranslationKeys` from `@cosmicdrift/kumiko-framework/engine`), or hide the handler from the agent with `agent: { expose: false }`. For template-resolver collections register them in an app feature with `handlerTranslationKeys(TEMPLATE_RESOLVER_FEATURE, { writes: { "<id>-set": { title, fields } } })`. Delete app tests that only re-check handler titles.
  affects: all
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
- 34cf35e: Remove the upgrade codemods of releases up to 0.420.0; kumiko codemod lists import-extensions and feature-layout.
  
  <!-- kumiko-changes
  feature: cli
  type: breaking
  title: Upgrade codemods up to 0.420.0 removed
  detail: Every app is past 0.420.0, so the upgrade codemods of earlier releases are gone from @cosmicdrift/kumiko-feature-ast (src/scripts/codemod), among them package-merge, feature-factory, s3-imports, migrate-db-raw, migrate-cross-tenant, migrate-open-to-all, object-form, db-factory, tenant-db-options, testing-move, testing-injection, ctx-namespaces, pii-personal-migration and scaffold-kms-mode. import-extensions and feature-layout, the two codemods a guard points to, stay next to the upgrade codemods of later releases, and `kumiko codemod` lists those two; feature-layout was missing from that list, so the hint of the app-feature-structure guard failed.
  migration: An app whose .kumiko/upgrade-state.json is below 0.420.0 first runs `kumiko-upgrade --apply` with a framework release up to 0.420.0, then upgrades to this one.
  affects: all
  -->
- 34cf35e: Breaking changes now name what they affect, so `kumiko-upgrade --apply` skips the ones an app never touches.
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Breaking changesets declare affects
  detail: A `kumiko-changes` block of type breaking without a codemod (or with `manualAfterCodemod`) must carry `affects: <symbol or path>, …` or `affects: all`; parsing fails otherwise. `kumiko changes add` takes `--affects`. `kumiko-upgrade --apply` runs `git grep -F` for these strings in the app after the codemods and records an entry as resolved not-applicable only when nothing matches; any match, a non-git directory or an error leaves it pending.
  migration: Add `affects:` to every pending breaking changeset that needs manual work in your repo, or pass `--affects` to `kumiko changes add`.
  affects: kumiko-changes
  -->

### Patch Changes

- 34cf35e: `kumiko-guards checks` fails an app whose `biome.json` does not extend the Kumiko Biome preset.
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: biome-preset repo check for apps
  detail: The check that `biome.json` extends `@cosmicdrift/kumiko-framework/biome` now runs as the `biome-preset` repo check in `kumiko-guards checks` (kind app). `kumiko check` keeps its lint-step failure and uses the same `repoExtendsFrameworkPreset` function, exported from `@cosmicdrift/kumiko-guards`.
  -->
- 34cf35e: kumiko-cli depends on framework, bundled-features and renderer directly.
  
  <!-- kumiko-changes
  feature: cli
  type: improvement
  title: kumiko-cli declares framework, bundled-features and renderer as dependencies
  detail: The three packages were optional peer dependencies, but dev-server and server-runtime, which kumiko-cli depends on, install them anyway, and several commands import them statically. They are regular dependencies now and the missing-peer hint is gone. sharp stays an optional peer for `kumiko handbuch build`. kumiko-cli also depends on create-kumiko-app, whose scaffold `kumiko new app` uses.
  -->
- 34cf35e: `kumiko --version` prints the installed package version.
  
  <!-- kumiko-changes
  feature: cli
  type: fix
  title: kumiko --version prints the real package version
  detail: `kumiko --version` and the first line of `kumiko --help` read the version from the package's own package.json instead of the hard-coded 0.1.0.
  -->
- 34cf35e: `kumiko new app` scaffolds the same app as `bun create kumiko-app --yes`.
  
  <!-- kumiko-changes
  feature: cli
  type: improvement
  title: kumiko new app scaffolds the recommended feature set
  detail: `kumiko new app <name> [--blank]` runs the scaffold of `bun create kumiko-app <name> --yes`: the recommended features from the feature manifest, the demo tasks (none with --blank) and the same next steps. Before, it scaffolded a smaller app through a separate code path.
  -->
- 34cf35e: `kumiko ops seed:new` and `kumiko ops seed:status` are part of the app CLI.
  
  <!-- kumiko-changes
  feature: cli
  type: improvement
  title: kumiko ops seed:new and seed:status ship with the app CLI
  detail: `kumiko ops seed:new <slug> [--seeds-dir <path>]` scaffolds seeds/<date>-<slug>.ts, and `kumiko ops seed:status [--seeds-dir <path>]` lists applied and pending seed migrations from kumiko_es_operations without creating the table. Before, these commands existed only in the framework repository's own CLI, under the same name `kumiko ops` that the app CLI uses for backfill-pii and waitlist-migrate. Pending seeds are applied on app boot as before; there is no `seed:apply`.
  -->
- 34cf35e: `kumiko project` and `kumiko consumer` list/status only read the database.
  
  <!-- kumiko-changes
  feature: cli
  type: fix
  title: kumiko project and consumer list/status no longer create tables
  detail: `kumiko project list|status` and `kumiko consumer list|status` only read. On a database without kumiko_projections or kumiko_event_consumers they report that nothing has run yet instead of creating the table. `project rebuild` and `consumer restart|disable|enable|skip` still create their state table when it is missing. `project`, `consumer`, `agent` and `ops waitlist-migrate` share one check for kumiko.config.ts and DATABASE_URL with the same messages.
  -->
- 34cf35e: `apiDocs.translations` loads texts that only the API docs need, and `resolveApiDocsConfig` is async.
  
  <!-- kumiko-changes
  feature: agent-tools
  type: breaking
  title: Doc-only translations for kumiko api-docs
  detail: Apps that document their API in more locales than the app itself mounted one pseudo-feature per locale so the boot rule i18n/locale-inconsistent would accept the extra texts, and those texts were loaded on every server boot. `apiDocs.translations` in kumiko.config.ts is a function returning full translation keys, for example `() => import("./src/api-docs-texts").then((m) => m.texts)`. Only `kumiko api-docs` calls it. Per key and locale it fills only what the registry does not define. `resolveApiDocsConfig` from `@cosmicdrift/kumiko-bundled-features/agent-tools` now returns a Promise; callers await it.
  migration: Await `resolveApiDocsConfig(...)`, and replace per-locale pseudo-features that only carried API-doc texts with `apiDocs.translations` in kumiko.config.ts, for example `() => import("./src/api-docs-texts").then((m) => m.texts)`.
  affects: resolveApiDocsConfig, apiDocs
  -->
- 34cf35e: `kumiko create` and `kumiko add feature` load only the scaffolder instead of the whole dev-server.
  
  <!-- kumiko-changes
  feature: dev-server
  type: improvement
  title: Scaffold subpaths for the CLI
  detail: `@cosmicdrift/kumiko-dev-server/scaffold-feature` exports `scaffoldFeature` and `@cosmicdrift/kumiko-dev-server/scaffold-app-feature` exports `scaffoldAppFeature` and `runConfigPathForApp`. `kumiko create` and `kumiko add feature` import these subpaths, so they no longer load the dev-server barrel with its stack, schema and deploy code. The barrel still exports both functions.
  -->
- 34cf35e: `listProjectionsWithState` and `kumiko project list` include the implicit entity projections; the `includeImplicit` option is removed.
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Projection list shows implicit entity projections
  detail: `listProjectionsWithState(db, registry)` used to hide the projection that `r.entity` registers for each entity (`<feature>:projection:<entity>-entity`) unless the caller passed `{ includeImplicit: true }`. An `r.projection` on an entity table rebuilds through that implicit projection, so hiding it left `kumiko project list` without the names an operator actually rebuilds. The function now always returns every registered single-stream projection and has no third parameter, and `kumiko project list` prints the implicit projections too.
  migration: Drop the `{ includeImplicit: true }` argument from `listProjectionsWithState` calls. Code that relied on the old default and wants only explicit projections filters the result with `registry.getAllProjections().get(name)?.isImplicit !== true`.
  affects: includeImplicit, listProjectionsWithState
  -->
- 34cf35e: The API docs generator moves to `@cosmicdrift/kumiko-bundled-features/agent-tools/api-docs`.
  
  <!-- kumiko-changes
  feature: agent-tools
  type: breaking
  title: API docs generator on its own subpath
  detail: `@cosmicdrift/kumiko-bundled-features/agent-tools` re-exported the API docs generator, so every runtime import of the tool catalog or agent manifest loaded the generator and its texts in five languages. `generateApiDocs`, `resolveApiDocsConfig`, `diffApiDocsOutput`, `ApiExampleFileSchema`, `WebhookExampleFileSchema`, `apiDocsLocales`, `isApiDocsLocale`, `formatApiDocsText`, `formatApiDocsProblem`, `INDEX_FILE`, `OPENAPI_FILE` and their types are now imported from `@cosmicdrift/kumiko-bundled-features/agent-tools/api-docs`. `createAgentToolsFeature` and `AGENT_TOOLS_FEATURE_NAME` stay on the barrel.
  migration: Import `generateApiDocs`, `resolveApiDocsConfig`, `diffApiDocsOutput` and the other API docs symbols from `@cosmicdrift/kumiko-bundled-features/agent-tools/api-docs`.
  affects: kumiko-bundled-features/agent-tools, generateApiDocs, resolveApiDocsConfig, diffApiDocsOutput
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
- Updated dependencies [34cf35e]
  - @cosmicdrift/kumiko-bundled-features@0.425.0
  - @cosmicdrift/kumiko-guards@0.425.0
  - @cosmicdrift/kumiko-framework@0.425.0
  - @cosmicdrift/kumiko-renderer@0.425.0
  - @cosmicdrift/kumiko-testing@0.425.0
  - @cosmicdrift/kumiko-server-runtime@0.425.0
  - @cosmicdrift/kumiko-dev-server@0.425.0
  - @cosmicdrift/kumiko-feature-ast@0.425.0
  - create-kumiko-app@0.425.0

## 0.424.1

### Patch Changes

- Updated dependencies [3bcef0e]
- Updated dependencies [3116b76]
- Updated dependencies [557fd97]
- Updated dependencies [3bcef0e]
  - @cosmicdrift/kumiko-bundled-features@0.424.1
  - @cosmicdrift/kumiko-renderer@0.424.1
  - @cosmicdrift/kumiko-framework@0.424.1
  - @cosmicdrift/kumiko-server-runtime@0.424.1
  - @cosmicdrift/kumiko-dev-server@0.424.1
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
  - @cosmicdrift/kumiko-dev-server@0.424.0
  - @cosmicdrift/kumiko-server-runtime@0.424.0
  - @cosmicdrift/kumiko-testing@0.424.0
  - @cosmicdrift/kumiko-feature-ast@0.424.0
  - @cosmicdrift/kumiko-guards@0.424.0

## 0.423.0

### Patch Changes

- Updated dependencies [ed97ac9]
- Updated dependencies [ed97ac9]
- Updated dependencies [ed97ac9]
- Updated dependencies [e06bf70]
- Updated dependencies [900d7b0]
- Updated dependencies [3261e59]
  - @cosmicdrift/kumiko-bundled-features@0.423.0
  - @cosmicdrift/kumiko-framework@0.423.0
  - @cosmicdrift/kumiko-renderer@0.423.0
  - @cosmicdrift/kumiko-dev-server@0.423.0
  - @cosmicdrift/kumiko-server-runtime@0.423.0
  - @cosmicdrift/kumiko-testing@0.423.0
  - @cosmicdrift/kumiko-feature-ast@0.423.0
  - @cosmicdrift/kumiko-guards@0.423.0

## 0.422.0

### Patch Changes

- Updated dependencies [76880fe]
- Updated dependencies [bc3e5fd]
- Updated dependencies [8231064]
  - @cosmicdrift/kumiko-bundled-features@0.422.0
  - @cosmicdrift/kumiko-renderer@0.422.0
  - @cosmicdrift/kumiko-framework@0.422.0
  - @cosmicdrift/kumiko-dev-server@0.422.0
  - @cosmicdrift/kumiko-server-runtime@0.422.0
  - @cosmicdrift/kumiko-testing@0.422.0
  - @cosmicdrift/kumiko-feature-ast@0.422.0
  - @cosmicdrift/kumiko-guards@0.422.0

## 0.421.0

### Patch Changes

- Updated dependencies [94ce33c]
  - @cosmicdrift/kumiko-framework@0.421.0
  - @cosmicdrift/kumiko-bundled-features@0.421.0
  - @cosmicdrift/kumiko-server-runtime@0.421.0
  - @cosmicdrift/kumiko-dev-server@0.421.0
  - @cosmicdrift/kumiko-feature-ast@0.421.0
  - @cosmicdrift/kumiko-guards@0.421.0
  - @cosmicdrift/kumiko-renderer@0.421.0
  - @cosmicdrift/kumiko-testing@0.421.0

## 0.420.0

### Patch Changes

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
  - @cosmicdrift/kumiko-framework@0.420.0
  - @cosmicdrift/kumiko-renderer@0.420.0
  - @cosmicdrift/kumiko-dev-server@0.420.0
  - @cosmicdrift/kumiko-testing@0.420.0
  - @cosmicdrift/kumiko-bundled-features@0.420.0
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
  - @cosmicdrift/kumiko-dev-server@0.419.0
  - @cosmicdrift/kumiko-server-runtime@0.419.0
  - @cosmicdrift/kumiko-testing@0.419.0
  - @cosmicdrift/kumiko-feature-ast@0.419.0
  - @cosmicdrift/kumiko-guards@0.419.0

## 0.418.0

### Patch Changes

- aa8ee93: The handbook build writes a redirect page per chapter.
  
  <!-- kumiko-changes
  feature: cli
  type: fix
  title: Handbook chapter links resolve on static hosting
  detail: `kumiko handbuch build` now writes `<id>/index.html` for each chapter, a small page that redirects to `../#<id>` in the single handbook page, so the `<publicPath>/<id>` links from handbook-knowledge resolve without a rewrite rule.
  -->
- Updated dependencies [e9a7d69]
- Updated dependencies [21f0119]
- Updated dependencies [d7d1009]
- Updated dependencies [11bc811]
- Updated dependencies [aa8ee93]
- Updated dependencies [aa8ee93]
- Updated dependencies [aa8ee93]
- Updated dependencies [aa8ee93]
- Updated dependencies [01224e7]
- Updated dependencies [01224e7]
  - @cosmicdrift/kumiko-framework@0.418.0
  - @cosmicdrift/kumiko-renderer@0.418.0
  - @cosmicdrift/kumiko-dev-server@0.418.0
  - @cosmicdrift/kumiko-bundled-features@0.418.0
  - @cosmicdrift/kumiko-feature-ast@0.418.0
  - @cosmicdrift/kumiko-testing@0.418.0
  - @cosmicdrift/kumiko-guards@0.418.0
  - @cosmicdrift/kumiko-server-runtime@0.418.0

## 0.417.0

### Patch Changes

- Updated dependencies [0c6142d]
- Updated dependencies [b969c3e]
- Updated dependencies [6d80f27]
- Updated dependencies [b13dd37]
- Updated dependencies [4e7aa1c]
- Updated dependencies [e79f754]
- Updated dependencies [134338c]
  - @cosmicdrift/kumiko-server-runtime@0.417.0
  - @cosmicdrift/kumiko-renderer@0.417.0
  - @cosmicdrift/kumiko-framework@0.417.0
  - @cosmicdrift/kumiko-bundled-features@0.417.0
  - @cosmicdrift/kumiko-dev-server@0.417.0
  - @cosmicdrift/kumiko-feature-ast@0.417.0
  - @cosmicdrift/kumiko-testing@0.417.0
  - @cosmicdrift/kumiko-guards@0.417.0

## 0.416.0

### Patch Changes

- 934172f: The assistant can read the app's handbook: `kumiko handbuch knowledge` exports the pages as JSON and the new `handbook-knowledge` feature serves them as two query tools. A task page can name the write handler that starts its flow (`start` in the frontmatter), so the assistant offers to start it as a plan.
  
  <!-- kumiko-changes
  feature: handbook-knowledge
  type: improvement
  title: Handbook pages for the AI assistant, with a process axis in the handbuch CLI
  detail: `createHandbookKnowledgeFeature({ pages, access })` mounts the query handlers `list-pages` (catalog of id, kind, title and questions) and `read-page` (one page in the caller's language, falling back to the default language, cut at 12000 characters with a notice; with `publicPath` it links the page as `<publicPath>/<id>`). Both appear in the agent tool catalog for the roles in `access`; no entity, no migration. The handbuch config takes an optional `processTextsDir` (with `{locale}`): its pages show as an own group in the HTML, and the new command `kumiko handbuch knowledge <config> --out <file>` writes the pages per locale as deterministic JSON without images. A process page may carry `start` (qualified name of a write handler); `list-pages` and `read-page` return it, and their descriptions tell the assistant to answer with the page's steps, link the page and offer to start the task as a plan through exactly that handler. Without `processTextsDir` the built handbook stays byte-identical.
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
- Updated dependencies [743a45a]
- Updated dependencies [add54f1]
- Updated dependencies [a9a6c05]
- Updated dependencies [ea3ab4d]
- Updated dependencies [add54f1]
  - @cosmicdrift/kumiko-bundled-features@0.416.0
  - @cosmicdrift/kumiko-framework@0.416.0
  - @cosmicdrift/kumiko-renderer@0.416.0
  - @cosmicdrift/kumiko-dev-server@0.416.0
  - @cosmicdrift/kumiko-guards@0.416.0
  - @cosmicdrift/kumiko-server-runtime@0.416.0
  - @cosmicdrift/kumiko-testing@0.416.0
  - @cosmicdrift/kumiko-feature-ast@0.416.0

## 0.415.0

### Minor Changes

- 832e1c0: `kumiko check` refuses a lint step whose biome config does not extend the Kumiko preset.
  
  <!-- kumiko-changes
  feature: cli
  type: breaking
  title: kumiko check fails when biome.json does not extend the Kumiko Biome preset
  detail: The lint step now reads `biome.json` or `biome.jsonc` (comments allowed) before it starts Biome and follows relative `extends` entries. It passes only if the chain reaches `@cosmicdrift/kumiko-framework/biome-rules`, `@cosmicdrift/kumiko-framework/biome` or a relative path to the framework's `presets/biome-rules.json` or `presets/biome-app.json`. Without the preset the SSRF, path-traversal, event-store write and admin-API plugins are missing and the step used to stay green; now it exits 1 and does not start Biome.
  migration: Add `"extends": ["@cosmicdrift/kumiko-framework/biome"]` to the repo's `biome.json` (`@cosmicdrift/kumiko-framework/biome-rules` for repos that keep their own file layout).
  -->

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
  - @cosmicdrift/kumiko-feature-ast@0.415.0
  - @cosmicdrift/kumiko-bundled-features@0.415.0
  - @cosmicdrift/kumiko-testing@0.415.0
  - @cosmicdrift/kumiko-server-runtime@0.415.0
  - @cosmicdrift/kumiko-guards@0.415.0
  - @cosmicdrift/kumiko-dev-server@0.415.0

## 0.414.0

### Patch Changes

- 6604fad: Scaffold and typecheck use `bun check` (requires Bun 1.4.4 or newer).
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: Scaffolded apps typecheck with bun check
  detail: The typecheck script of newly scaffolded apps and of the framework workspace now runs `bun check --no-script` instead of `tsc --noEmit`, which needs Bun 1.4.4 or newer. Existing apps keep their script until they change it.
  -->
- e795fd9: Agent manifest, tool dispatch and API-docs generator fixes from the second review round.
  
  <!-- kumiko-changes
  feature: agent-tools
  type: fix
  title: agent manifest, tool dispatch and api-docs review fixes
  detail: The manifest takes feature ownership from the registry instead of qualified-id prefixes, keeps features that only contribute a visible workspace, shares the entity reachability rule with the tool catalog (`isExplicitlyAgentHidden` is no longer exported), splits feature descriptions at ./!/? while keeping abbreviations whole, and cuts long ones by code point with a trailing ellipsis. A write tool without a detail handler to read its version from is now a logged internal error instead of `invalid_tool_call`. API docs: root `$ref: "#"` in input schemas points at the payload schema, only the real token feature is documented, empty translations count as gaps, entity labels stay boundary- and feature-aware, webhook examples must match the contract version (new problems `webhookExampleVersionMismatch`, `unusedWebhookExample`, `scopeSlugCollision`), and `resolveApiDocsConfig` gives the CLI and the recipe golden test one config resolution.
  -->
- a27b14f: Schema CLI and scaffold tests no longer reach the shared dev database through DATABASE_URL.
  
  <!-- kumiko-changes
  feature: framework
  type: fix
  title: schema-cli validate and scaffold check tests run without DATABASE_URL
  detail: `schema validate` checks the live row-level security state whenever DATABASE_URL is set. The validate-boot-options tests and the scaffolded `kumiko check boot` test inherited the host value and hit the shared local dev database, so they failed locally on its old policies while CI stayed green. They now run without DATABASE_URL, which makes local and CI runs equal.
  -->
- Updated dependencies [d205705]
- Updated dependencies [4e33f01]
- Updated dependencies [6604fad]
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
  - @cosmicdrift/kumiko-renderer@0.414.0
  - @cosmicdrift/kumiko-server-runtime@0.414.0
  - @cosmicdrift/kumiko-dev-server@0.414.0
  - @cosmicdrift/kumiko-guards@0.414.0
  - @cosmicdrift/kumiko-feature-ast@0.414.0
  - @cosmicdrift/kumiko-testing@0.414.0

## 0.413.1

### Patch Changes

- Updated dependencies [495ebf3]
- Updated dependencies [b2d9939]
- Updated dependencies [d2db585]
- Updated dependencies [cd65eb5]
  - @cosmicdrift/kumiko-renderer@0.413.1
  - @cosmicdrift/kumiko-bundled-features@0.413.1
  - @cosmicdrift/kumiko-framework@0.413.1
  - @cosmicdrift/kumiko-dev-server@0.413.1
  - @cosmicdrift/kumiko-server-runtime@0.413.1
  - @cosmicdrift/kumiko-testing@0.413.1
  - @cosmicdrift/kumiko-feature-ast@0.413.1
  - @cosmicdrift/kumiko-guards@0.413.1

## 0.413.0

### Patch Changes

- ec8bf22: `kumiko --help`, `kumiko <command> --help` and `create-kumiko-app --help` no longer load the dev-server scaffolding stack. They start in about 30 ms instead of about 0.7 s.
  
  <!-- kumiko-changes
  feature: cli
  type: fix
  title: Help output of kumiko and create-kumiko-app starts without loading the scaffolder
  detail: Both CLIs imported the `@cosmicdrift/kumiko-dev-server` barrel at the top, so every call, including `--help`, loaded framework, server-runtime and renderer (about 0.7 s cold). `kumiko new app`, `kumiko add feature`, `kumiko ports` and the create-kumiko-app scaffold step now import those modules when they run. Measured on an idle machine: `kumiko --help` 0.67 s to 0.03 s, `kumiko check --help` 0.67 s to 0.03 s, `create-kumiko-app --help` 0.65 s to 0.02 s.
  -->
- Updated dependencies [06dfdb4]
- Updated dependencies [bc3aea0]
- Updated dependencies [0626fb7]
- Updated dependencies [b6c876d]
  - @cosmicdrift/kumiko-framework@0.413.0
  - @cosmicdrift/kumiko-bundled-features@0.413.0
  - @cosmicdrift/kumiko-renderer@0.413.0
  - @cosmicdrift/kumiko-dev-server@0.413.0
  - @cosmicdrift/kumiko-feature-ast@0.413.0
  - @cosmicdrift/kumiko-guards@0.413.0
  - @cosmicdrift/kumiko-server-runtime@0.413.0
  - @cosmicdrift/kumiko-testing@0.413.0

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

### Patch Changes

- Updated dependencies [5d9b870]
- Updated dependencies [f155fcb]
- Updated dependencies [93aba34]
- Updated dependencies [348275a]
- Updated dependencies [84dd88f]
- Updated dependencies [f6a8fa7]
  - @cosmicdrift/kumiko-framework@0.412.0
  - @cosmicdrift/kumiko-bundled-features@0.412.0
  - @cosmicdrift/kumiko-testing@0.412.0
  - @cosmicdrift/kumiko-dev-server@0.412.0
  - @cosmicdrift/kumiko-feature-ast@0.412.0
  - @cosmicdrift/kumiko-guards@0.412.0
  - @cosmicdrift/kumiko-renderer@0.412.0
  - @cosmicdrift/kumiko-server-runtime@0.412.0

## 0.411.0

### Patch Changes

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
- Updated dependencies [7985ab1]
- Updated dependencies [397c7d6]
- Updated dependencies [7985ab1]
- Updated dependencies [397c7d6]
- Updated dependencies [397c7d6]
- Updated dependencies [2ade68f]
- Updated dependencies [2ade68f]
  - @cosmicdrift/kumiko-bundled-features@0.411.0
  - @cosmicdrift/kumiko-framework@0.411.0
  - @cosmicdrift/kumiko-renderer@0.411.0
  - @cosmicdrift/kumiko-server-runtime@0.411.0
  - @cosmicdrift/kumiko-dev-server@0.411.0
  - @cosmicdrift/kumiko-testing@0.411.0
  - @cosmicdrift/kumiko-feature-ast@0.411.0
  - @cosmicdrift/kumiko-guards@0.411.0

## 0.410.0

### Patch Changes

- Updated dependencies [f51a369]
  - @cosmicdrift/kumiko-framework@0.410.0
  - @cosmicdrift/kumiko-feature-ast@0.410.0
  - @cosmicdrift/kumiko-bundled-features@0.410.0
  - @cosmicdrift/kumiko-renderer@0.410.0
  - @cosmicdrift/kumiko-dev-server@0.410.0
  - @cosmicdrift/kumiko-guards@0.410.0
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
  - @cosmicdrift/kumiko-framework@0.409.0
  - @cosmicdrift/kumiko-renderer@0.409.0
  - @cosmicdrift/kumiko-bundled-features@0.409.0
  - @cosmicdrift/kumiko-guards@0.409.0
  - @cosmicdrift/kumiko-feature-ast@0.409.0
  - @cosmicdrift/kumiko-server-runtime@0.409.0
  - @cosmicdrift/kumiko-testing@0.409.0
  - @cosmicdrift/kumiko-dev-server@0.409.0

## 0.408.0

### Patch Changes

- Updated dependencies [4a1ddd6]
- Updated dependencies [d7a16a4]
  - @cosmicdrift/kumiko-bundled-features@0.408.0
  - @cosmicdrift/kumiko-framework@0.408.0
  - @cosmicdrift/kumiko-renderer@0.408.0
  - @cosmicdrift/kumiko-server-runtime@0.408.0
  - @cosmicdrift/kumiko-dev-server@0.408.0
  - @cosmicdrift/kumiko-guards@0.408.0
  - @cosmicdrift/kumiko-testing@0.408.0
  - @cosmicdrift/kumiko-feature-ast@0.408.0

## 0.407.0

### Patch Changes

- Updated dependencies [0929505]
- Updated dependencies [5da2b15]
- Updated dependencies [452d7fa]
  - @cosmicdrift/kumiko-framework@0.407.0
  - @cosmicdrift/kumiko-bundled-features@0.407.0
  - @cosmicdrift/kumiko-dev-server@0.407.0
  - @cosmicdrift/kumiko-feature-ast@0.407.0
  - @cosmicdrift/kumiko-guards@0.407.0
  - @cosmicdrift/kumiko-renderer@0.407.0
  - @cosmicdrift/kumiko-server-runtime@0.407.0
  - @cosmicdrift/kumiko-testing@0.407.0

## 0.406.0

### Patch Changes

- Updated dependencies [bba71a9]
- Updated dependencies [bba71a9]
  - @cosmicdrift/kumiko-framework@0.406.0
  - @cosmicdrift/kumiko-bundled-features@0.406.0
  - @cosmicdrift/kumiko-dev-server@0.406.0
  - @cosmicdrift/kumiko-feature-ast@0.406.0
  - @cosmicdrift/kumiko-guards@0.406.0
  - @cosmicdrift/kumiko-renderer@0.406.0
  - @cosmicdrift/kumiko-server-runtime@0.406.0
  - @cosmicdrift/kumiko-testing@0.406.0

## 0.405.0

### Patch Changes

- 6a35c7c: The handbuch renderer uses the renderer's escapeHtmlAttr, and deriveKey shares its key split with the derivative helpers.
  
  <!-- kumiko-changes
  feature: cli
  type: improvement
  title: handbuch escapes HTML through the renderer helper
  detail: The handbuch renderer uses escapeHtmlAttr from @cosmicdrift/kumiko-renderer/headless instead of its own copy. The escaped characters are the same as before, including the single quote.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: One key split for file variants and derivatives
  detail: deriveKey and the derivative key helpers split a storage key into base and extension through the same function, so both always agree on where the extension starts. No behavior change.
  -->
- Updated dependencies [c0b5f51]
- Updated dependencies [403f98c]
- Updated dependencies [5f46e2b]
- Updated dependencies [6a35c7c]
- Updated dependencies [b3c8bc5]
  - @cosmicdrift/kumiko-framework@0.405.0
  - @cosmicdrift/kumiko-bundled-features@0.405.0
  - @cosmicdrift/kumiko-dev-server@0.405.0
  - @cosmicdrift/kumiko-feature-ast@0.405.0
  - @cosmicdrift/kumiko-guards@0.405.0
  - @cosmicdrift/kumiko-renderer@0.405.0
  - @cosmicdrift/kumiko-server-runtime@0.405.0
  - @cosmicdrift/kumiko-testing@0.405.0

## 0.404.1

### Patch Changes

- Updated dependencies [a4a43c2]
  - @cosmicdrift/kumiko-bundled-features@0.404.1
  - @cosmicdrift/kumiko-framework@0.404.1
  - @cosmicdrift/kumiko-dev-server@0.404.1
  - @cosmicdrift/kumiko-server-runtime@0.404.1
  - @cosmicdrift/kumiko-testing@0.404.1
  - @cosmicdrift/kumiko-feature-ast@0.404.1
  - @cosmicdrift/kumiko-guards@0.404.1
  - @cosmicdrift/kumiko-renderer@0.404.1

## 0.404.0

### Patch Changes

- Updated dependencies [7123167]
- Updated dependencies [7123167]
- Updated dependencies [1787f5d]
- Updated dependencies [7123167]
  - @cosmicdrift/kumiko-framework@0.404.0
  - @cosmicdrift/kumiko-bundled-features@0.404.0
  - @cosmicdrift/kumiko-server-runtime@0.404.0
  - @cosmicdrift/kumiko-feature-ast@0.404.0
  - @cosmicdrift/kumiko-guards@0.404.0
  - @cosmicdrift/kumiko-renderer@0.404.0
  - @cosmicdrift/kumiko-dev-server@0.404.0
  - @cosmicdrift/kumiko-testing@0.404.0

## 0.403.0

### Patch Changes

- Updated dependencies [5f0e683]
- Updated dependencies [28ffdc2]
  - @cosmicdrift/kumiko-dev-server@0.403.0
  - @cosmicdrift/kumiko-framework@0.403.0
  - @cosmicdrift/kumiko-renderer@0.403.0
  - @cosmicdrift/kumiko-testing@0.403.0
  - @cosmicdrift/kumiko-bundled-features@0.403.0
  - @cosmicdrift/kumiko-feature-ast@0.403.0
  - @cosmicdrift/kumiko-guards@0.403.0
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
  - @cosmicdrift/kumiko-dev-server@0.402.0
  - @cosmicdrift/kumiko-server-runtime@0.402.0
  - @cosmicdrift/kumiko-testing@0.402.0
  - @cosmicdrift/kumiko-feature-ast@0.402.0

## 0.401.0

### Patch Changes

- Updated dependencies [a11ae25]
- Updated dependencies [883016c]
- Updated dependencies [2ee38e5]
- Updated dependencies [2ee38e5]
- Updated dependencies [2ee38e5]
- Updated dependencies [2ee38e5]
  - @cosmicdrift/kumiko-bundled-features@0.401.0
  - @cosmicdrift/kumiko-framework@0.401.0
  - @cosmicdrift/kumiko-testing@0.401.0
  - @cosmicdrift/kumiko-dev-server@0.401.0
  - @cosmicdrift/kumiko-server-runtime@0.401.0
  - @cosmicdrift/kumiko-renderer@0.401.0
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
  - @cosmicdrift/kumiko-renderer@0.400.0
  - @cosmicdrift/kumiko-bundled-features@0.400.0
  - @cosmicdrift/kumiko-dev-server@0.400.0
  - @cosmicdrift/kumiko-feature-ast@0.400.0
  - @cosmicdrift/kumiko-guards@0.400.0
  - @cosmicdrift/kumiko-server-runtime@0.400.0
  - @cosmicdrift/kumiko-testing@0.400.0

## 0.399.0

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
  - @cosmicdrift/kumiko-dev-server@0.399.0
  - @cosmicdrift/kumiko-bundled-features@0.399.0
  - @cosmicdrift/kumiko-testing@0.399.0
  - @cosmicdrift/kumiko-renderer@0.399.0
  - @cosmicdrift/kumiko-server-runtime@0.399.0
  - @cosmicdrift/kumiko-feature-ast@0.399.0

## 0.398.0

### Patch Changes

- Updated dependencies [1b96c8c]
- Updated dependencies [bb422a5]
- Updated dependencies [0fe069a]
  - @cosmicdrift/kumiko-renderer@0.398.0
  - @cosmicdrift/kumiko-bundled-features@0.398.0
  - @cosmicdrift/kumiko-framework@0.398.0
  - @cosmicdrift/kumiko-dev-server@0.398.0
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
  - @cosmicdrift/kumiko-testing@0.397.0
  - @cosmicdrift/kumiko-dev-server@0.397.0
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
  - @cosmicdrift/kumiko-guards@0.396.0
  - @cosmicdrift/kumiko-bundled-features@0.396.0
  - @cosmicdrift/kumiko-dev-server@0.396.0
  - @cosmicdrift/kumiko-feature-ast@0.396.0
  - @cosmicdrift/kumiko-renderer@0.396.0
  - @cosmicdrift/kumiko-server-runtime@0.396.0
  - @cosmicdrift/kumiko-testing@0.396.0

## 0.395.0

### Patch Changes

- Updated dependencies [092c5d7]
- Updated dependencies [6599341]
- Updated dependencies [22ded17]
- Updated dependencies [092c5d7]
- Updated dependencies [6599341]
- Updated dependencies [9bce295]
- Updated dependencies [373a722]
  - @cosmicdrift/kumiko-dev-server@0.395.0
  - @cosmicdrift/kumiko-testing@0.395.0
  - @cosmicdrift/kumiko-bundled-features@0.395.0
  - @cosmicdrift/kumiko-renderer@0.395.0
  - @cosmicdrift/kumiko-feature-ast@0.395.0
  - @cosmicdrift/kumiko-framework@0.395.0
  - @cosmicdrift/kumiko-server-runtime@0.395.0
  - @cosmicdrift/kumiko-guards@0.395.0

## 0.394.0

### Patch Changes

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
  - @cosmicdrift/kumiko-dev-server@0.394.0
  - @cosmicdrift/kumiko-feature-ast@0.394.0
  - @cosmicdrift/kumiko-guards@0.394.0
  - @cosmicdrift/kumiko-server-runtime@0.394.0

## 0.393.0

### Patch Changes

- Updated dependencies [c01eb22]
  - @cosmicdrift/kumiko-bundled-features@0.393.0
  - @cosmicdrift/kumiko-dev-server@0.393.0
  - @cosmicdrift/kumiko-server-runtime@0.393.0
  - @cosmicdrift/kumiko-testing@0.393.0
  - @cosmicdrift/kumiko-renderer@0.393.0
  - @cosmicdrift/kumiko-feature-ast@0.393.0
  - @cosmicdrift/kumiko-framework@0.393.0
  - @cosmicdrift/kumiko-guards@0.393.0

## 0.392.2

### Patch Changes

- Updated dependencies [9bd6b78]
- Updated dependencies [970a751]
  - @cosmicdrift/kumiko-bundled-features@0.392.2
  - @cosmicdrift/kumiko-framework@0.392.2
  - @cosmicdrift/kumiko-dev-server@0.392.2
  - @cosmicdrift/kumiko-server-runtime@0.392.2
  - @cosmicdrift/kumiko-testing@0.392.2
  - @cosmicdrift/kumiko-feature-ast@0.392.2
  - @cosmicdrift/kumiko-guards@0.392.2
  - @cosmicdrift/kumiko-renderer@0.392.2

## 0.392.1

### Patch Changes

- Updated dependencies [51fc72c]
- Updated dependencies [620832b]
- Updated dependencies [1ded969]
  - @cosmicdrift/kumiko-bundled-features@0.392.1
  - @cosmicdrift/kumiko-dev-server@0.392.1
  - @cosmicdrift/kumiko-renderer@0.392.1
  - @cosmicdrift/kumiko-server-runtime@0.392.1
  - @cosmicdrift/kumiko-testing@0.392.1
  - @cosmicdrift/kumiko-feature-ast@0.392.1
  - @cosmicdrift/kumiko-framework@0.392.1
  - @cosmicdrift/kumiko-guards@0.392.1

## 0.392.0

### Patch Changes

- Updated dependencies [383b6a8]
- Updated dependencies [383b6a8]
- Updated dependencies [99eea8a]
- Updated dependencies [99eea8a]
- Updated dependencies [99eea8a]
- Updated dependencies [2d06eca]
- Updated dependencies [4810041]
- Updated dependencies [3cfb343]
- Updated dependencies [3d7f455]
- Updated dependencies [c22ca75]
- Updated dependencies [e92277d]
- Updated dependencies [05c9bef]
- Updated dependencies [383b6a8]
- Updated dependencies [c639de3]
- Updated dependencies [95227c3]
  - @cosmicdrift/kumiko-testing@0.392.0
  - @cosmicdrift/kumiko-feature-ast@0.392.0
  - @cosmicdrift/kumiko-framework@0.392.0
  - @cosmicdrift/kumiko-dev-server@0.392.0
  - @cosmicdrift/kumiko-guards@0.392.0
  - @cosmicdrift/kumiko-bundled-features@0.392.0
  - @cosmicdrift/kumiko-renderer@0.392.0
  - @cosmicdrift/kumiko-server-runtime@0.392.0

## 0.391.1

### Patch Changes

- Updated dependencies [3e81444]
- Updated dependencies [70ceb25]
- Updated dependencies [20b9632]
  - @cosmicdrift/kumiko-feature-ast@0.391.1
  - @cosmicdrift/kumiko-framework@0.391.1
  - @cosmicdrift/kumiko-bundled-features@0.391.1
  - @cosmicdrift/kumiko-dev-server@0.391.1
  - @cosmicdrift/kumiko-guards@0.391.1
  - @cosmicdrift/kumiko-renderer@0.391.1
  - @cosmicdrift/kumiko-server-runtime@0.391.1
  - @cosmicdrift/kumiko-testing@0.391.1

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
  - @cosmicdrift/kumiko-renderer@0.391.0
  - @cosmicdrift/kumiko-dev-server@0.391.0
  - @cosmicdrift/kumiko-guards@0.391.0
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
  - @cosmicdrift/kumiko-dev-server@0.390.1
  - @cosmicdrift/kumiko-feature-ast@0.390.1
  - @cosmicdrift/kumiko-bundled-features@0.390.1
  - @cosmicdrift/kumiko-guards@0.390.1
  - @cosmicdrift/kumiko-renderer@0.390.1
  - @cosmicdrift/kumiko-server-runtime@0.390.1
  - @cosmicdrift/kumiko-testing@0.390.1

## 0.390.0

### Minor Changes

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
- Updated dependencies [bb6a947]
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
- Updated dependencies [4d004e0]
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
  - @cosmicdrift/kumiko-testing@0.390.0
  - @cosmicdrift/kumiko-dev-server@0.390.0
  - @cosmicdrift/kumiko-guards@0.390.0

## 0.389.0

### Patch Changes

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
- d1355e4: `kumiko handbuch build` now also refuses an `--out` that lies inside a source repo or equals one of the `--texts`, `--shots`, `--web-texts` or `--web-shots` directories.
  
  <!-- kumiko-changes
  feature: cli
  type: fix
  title: handbuch build no longer wipes its own inputs
  detail: The out directory is deleted before the build, so it is now rejected when it sits inside the configured repo, a flow source repo or an input directory, not only when it contains one.
  -->
- d6940f1: `kumiko ops waitlist-migrate` now configures the PII key service from the environment like the app boot (`PLATFORM_KEK`, `SUBJECT_KEYS_DATABASE_URL`, `KUMIKO_BLIND_INDEX_KEY`). Before, it ran without one and wrote name, email and message of every imported entry as plaintext into the event log, out of reach of crypto-shredding. Without the key service it now aborts, unless `--allow-plaintext-pii <reason>` is passed for an app without subject encryption. Legacy offlot rows that hold ciphertext are decrypted with the same key service.
  
  <!-- kumiko-changes
  feature: cli
  type: fix
  title: waitlist-migrate encrypts imported personal data or aborts
  detail: waitlist-migrate wires the PII KMS and blind-index key from the environment before importing. Without them it aborts with a clear message; --allow-plaintext-pii <reason> opts out for apps without subject encryption.
  -->
- 82aeb09: `resolveFrameworkVersion` returns the exact framework version without a caret, and `scaffoldApp` resolves it itself instead of falling back to `"*"`. Freshly scaffolded apps now pass the exact-pin check of `kumiko check managed`. `scaffoldApp` throws when the version cannot be resolved and none is passed.
  
  <!-- kumiko-changes
  feature: dev-server
  type: fix
  title: Scaffolded apps get exact framework pins
  detail: resolveFrameworkVersion no longer prefixes ^ and scaffoldApp no longer falls back to "*", so a new app is green in kumiko check managed. Without a resolvable version and without an explicit frameworkVersion, scaffoldApp throws.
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
- Updated dependencies [82aeb09]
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
- Updated dependencies [2602c62]
- Updated dependencies [8449190]
- Updated dependencies [080c5e7]
- Updated dependencies [76c95ae]
  - @cosmicdrift/kumiko-bundled-features@0.389.0
  - @cosmicdrift/kumiko-framework@0.389.0
  - @cosmicdrift/kumiko-testing@0.389.0
  - @cosmicdrift/kumiko-server-runtime@0.389.0
  - @cosmicdrift/kumiko-guards@0.389.0
  - @cosmicdrift/kumiko-dev-server@0.389.0
  - @cosmicdrift/kumiko-renderer@0.389.0

## 0.388.0

### Patch Changes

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
- 2fb7e2b: Review fixes: the waitlist legacy migration dry run reports the streams it would archive, the document designer shares its mail layout constants and tenant currency lookup with the server and renderer, drops stale picked preview values, and reads singular tenant counts correctly.
  
  <!-- kumiko-changes
  feature: waitlist
  type: fix
  title: Legacy migration dry run counts the streams it would archive
  detail: The dry run now runs the read-only archive checks and reports archivedStreams without writing; the CLI prints "would archive" for it.
  -->
  
  <!-- kumiko-changes
  feature: document-designer
  type: fix
  title: Picked preview values are filtered to declared variables
  detail: A picked record value for a variable the template does not declare no longer travels into the preview or test mail, which the server rejected as an unknown variable.
  -->
  
  <!-- kumiko-changes
  feature: document-designer
  type: fix
  title: Singular tenant counts in the override texts
  detail: The override summary and the system origin bar use plural forms, so one customising tenant reads "1 tenant has its own version" in en, de and es.
  -->
  
  <!-- kumiko-changes
  feature: template-resolver
  type: fix
  title: Mail layout enums and hex color pattern are exported client-side
  detail: The layout editor imports the width, font, accent line and button style lists plus the hex pattern from the template-resolver web barrel instead of keeping copies, so editor and server validation cannot drift.
  -->
  
  <!-- kumiko-changes
  feature: renderer
  type: improvement
  title: useTenantCurrency hook
  detail: The tenant currency resolution of the entity edit prefill is exported as a hook with an explicit fallback for errors and missing values and no query when no currency is needed; the mail preview uses it only for templates with a money variable.
  -->
- Updated dependencies [7e54012]
- Updated dependencies [f81f639]
- Updated dependencies [bd38fdc]
- Updated dependencies [0c73470]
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
  - @cosmicdrift/kumiko-dev-server@0.388.0
  - @cosmicdrift/kumiko-renderer@0.388.0
  - @cosmicdrift/kumiko-bundled-features@0.388.0
  - @cosmicdrift/kumiko-testing@0.388.0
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
  - @cosmicdrift/kumiko-bundled-features@0.387.0
  - @cosmicdrift/kumiko-renderer@0.387.0
  - @cosmicdrift/kumiko-dev-server@0.387.0
  - @cosmicdrift/kumiko-guards@0.387.0
  - @cosmicdrift/kumiko-server-runtime@0.387.0
  - @cosmicdrift/kumiko-testing@0.387.0

## 0.386.0

### Patch Changes

- Updated dependencies [f0a9e8f]
- Updated dependencies [5759e39]
- Updated dependencies [36cc135]
  - @cosmicdrift/kumiko-framework@0.386.0
  - @cosmicdrift/kumiko-renderer@0.386.0
  - @cosmicdrift/kumiko-bundled-features@0.386.0
  - @cosmicdrift/kumiko-testing@0.386.0
  - @cosmicdrift/kumiko-dev-server@0.386.0
  - @cosmicdrift/kumiko-guards@0.386.0
  - @cosmicdrift/kumiko-server-runtime@0.386.0

## 0.385.0

### Patch Changes

- Updated dependencies [3b011a8]
- Updated dependencies [9950dd0]
- Updated dependencies [e345be5]
  - @cosmicdrift/kumiko-framework@0.385.0
  - @cosmicdrift/kumiko-bundled-features@0.385.0
  - @cosmicdrift/kumiko-renderer@0.385.0
  - @cosmicdrift/kumiko-guards@0.385.0
  - @cosmicdrift/kumiko-server-runtime@0.385.0
  - @cosmicdrift/kumiko-testing@0.385.0
  - @cosmicdrift/kumiko-dev-server@0.385.0

## 0.384.0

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
  - @cosmicdrift/kumiko-renderer@0.384.0
  - @cosmicdrift/kumiko-server-runtime@0.384.0
  - @cosmicdrift/kumiko-dev-server@0.384.0

## 0.383.1

### Patch Changes

- Updated dependencies [4ea38e1]
  - @cosmicdrift/kumiko-framework@0.383.1
  - @cosmicdrift/kumiko-bundled-features@0.383.1
  - @cosmicdrift/kumiko-dev-server@0.383.1
  - @cosmicdrift/kumiko-guards@0.383.1
  - @cosmicdrift/kumiko-renderer@0.383.1
  - @cosmicdrift/kumiko-server-runtime@0.383.1
  - @cosmicdrift/kumiko-testing@0.383.1

## 0.383.0

### Patch Changes

- Updated dependencies [72ac4b1]
- Updated dependencies [9ef4b39]
- Updated dependencies [9ef4b39]
- Updated dependencies [9ef4b39]
  - @cosmicdrift/kumiko-framework@0.383.0
  - @cosmicdrift/kumiko-renderer@0.383.0
  - @cosmicdrift/kumiko-guards@0.383.0
  - @cosmicdrift/kumiko-testing@0.383.0
  - @cosmicdrift/kumiko-server-runtime@0.383.0
  - @cosmicdrift/kumiko-bundled-features@0.383.0
  - @cosmicdrift/kumiko-dev-server@0.383.0

## 0.382.0

### Patch Changes

- Updated dependencies [7548064]
  - @cosmicdrift/kumiko-testing@0.382.0
  - @cosmicdrift/kumiko-bundled-features@0.382.0
  - @cosmicdrift/kumiko-dev-server@0.382.0
  - @cosmicdrift/kumiko-framework@0.382.0
  - @cosmicdrift/kumiko-renderer@0.382.0
  - @cosmicdrift/kumiko-server-runtime@0.382.0
  - @cosmicdrift/kumiko-guards@0.382.0

## 0.381.0

### Patch Changes

- Updated dependencies [0d2692f]
- Updated dependencies [5470b13]
  - @cosmicdrift/kumiko-renderer@0.381.0
  - @cosmicdrift/kumiko-testing@0.381.0
  - @cosmicdrift/kumiko-bundled-features@0.381.0
  - @cosmicdrift/kumiko-dev-server@0.381.0
  - @cosmicdrift/kumiko-server-runtime@0.381.0
  - @cosmicdrift/kumiko-framework@0.381.0
  - @cosmicdrift/kumiko-guards@0.381.0

## 0.380.0

### Patch Changes

- Updated dependencies [07ccdc9]
  - @cosmicdrift/kumiko-framework@0.380.0
  - @cosmicdrift/kumiko-testing@0.380.0
  - @cosmicdrift/kumiko-bundled-features@0.380.0
  - @cosmicdrift/kumiko-dev-server@0.380.0
  - @cosmicdrift/kumiko-guards@0.380.0
  - @cosmicdrift/kumiko-renderer@0.380.0
  - @cosmicdrift/kumiko-server-runtime@0.380.0

## 0.379.0

### Patch Changes

- 7b01b0d: Internal peer dependencies between the Kumiko packages are `workspace:*`, so publish pins them to the exact release version instead of an open range.
  
  <!-- kumiko-changes
  feature: cli
  type: improvement
  title: Internal peer dependencies are published as exact versions
  detail: The peer dependencies between the Kumiko packages (cli, guards, bundled-features, testing) are workspace:* in the repo, so publish pins them to the release version instead of an open range.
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
- Updated dependencies [ece210b]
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
  - @cosmicdrift/kumiko-bundled-features@0.379.0
  - @cosmicdrift/kumiko-server-runtime@0.379.0
  - @cosmicdrift/kumiko-dev-server@0.379.0
  - @cosmicdrift/kumiko-testing@0.379.0
  - @cosmicdrift/kumiko-guards@0.379.0

## 0.378.0

### Patch Changes

- Updated dependencies [b029d91]
- Updated dependencies [b029d91]
- Updated dependencies [a08f6d6]
- Updated dependencies [6352d97]
  - @cosmicdrift/kumiko-guards@0.378.0
  - @cosmicdrift/kumiko-dev-server@0.378.0
  - @cosmicdrift/kumiko-server-runtime@0.378.0
  - @cosmicdrift/kumiko-testing@0.378.0

## 0.377.0

### Patch Changes

- 60a29a8: HandlerContext cleanup and persistence docs. `outsideTransaction` is deprecated in favour of `runInOwnTransaction(ctx.dbOutsideTransaction, fn)`. `JobContext._userId` is gone. `ProviderPluginContext` is the public context for provider plugins, built with `providerPluginContextFromHandler` or `providerPluginContextFromJob`; `configAccessorFactory` replaces `_configAccessorFactory`. The migration splitter and the replay parser handle dollar-quoted bodies, RENAME, CREATE TABLE AS and DO blocks. A new guard flags `unsafeAppendEvent` outside migrations, upcasters and tests.
  
  <!-- kumiko-changes
  feature: types
  type: improvement
  title: outsideTransaction deprecated, ProviderPluginContext added
  detail: HandlerContext.outsideTransaction is marked deprecated; use runInOwnTransaction(ctx.dbOutsideTransaction, fn). ProviderPluginContext is a Pick of HandlerContext for provider plugins. SharedContextFields gains configAccessorFactory; _configAccessorFactory stays as a deprecated alias. dbOutsideTransaction stays TenantDb | undefined (undefined only in the member-resolution and before-transaction denial phases and in platform-metering tenant mode); hasOutsideTransactionDb(ctx) narrows it and requireOutsideTransactionDb(ctx) throws when it is missing.
  migration: Replace ctx.outsideTransaction(fn) with runInOwnTransaction(ctx.dbOutsideTransaction, fn). Read configAccessorFactory instead of _configAccessorFactory.
  -->
  
  <!-- kumiko-changes
  feature: types
  type: breaking
  title: JobContext._userId removed
  detail: The job runner never set JobContext._userId; only user-data-rights read it, falling back to SYSTEM_USER_ID. Hand-built JobContext objects that still set it fail to type-check, and code that read it must use SYSTEM_USER_ID or the job's system user.
  migration: Drop _userId from hand-built JobContext objects (tests, job helpers) and replace reads of ctx._userId with SYSTEM_USER_ID. Known hits - money-horse data-export integration test, offlot-app channel-text generate-texts.job.ts.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Replay parser and migration splitter cover dollar quotes, RENAME, CREATE TABLE AS and DO
  detail: splitSqlStatements keeps dollar-quoted bodies whole and throws on an unterminated one. The replay parser follows RENAME TO, RENAME COLUMN, CREATE TABLE AS and DO blocks; tables with columns it cannot derive are skipped in the schema diff. The Bun.SQL wording in db/query.ts errors and logger names now says postgres-js.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: providerPluginContextFromHandler and providerPluginContextFromJob
  detail: Build a ProviderPluginContext from a HandlerContext or JobContext (jobs use the system user and have no dbOutsideTransaction).
  -->
  
  <!-- kumiko-changes
  feature: waitlist
  type: fix
  title: migrateLegacyWaitlist no longer replays legacy events on rebuild
  detail: The legacy event stream of each migrated row is archived, so a projection rebuild does not resurrect the old id next to the imported entry. The report gains archivedStreams.
  -->
  
  <!-- kumiko-changes
  feature: guards
  type: improvement
  title: guard-unsafe-append-event
  detail: Flags ctx.unsafeAppendEvent outside migrations/, upcasters/ and tests. Existing call sites are frozen per file in .kumiko-unsafe-append-event-baseline.json and the count may only shrink; repos without the file get a warning only.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: hasOutsideTransactionDb and requireOutsideTransactionDb
  detail: Public helpers in the db barrel. hasOutsideTransactionDb(ctx) narrows ctx.dbOutsideTransaction to TenantDb; requireOutsideTransactionDb(ctx) returns it or throws an InternalError.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: breaking
  title: Provider contexts expose auditUserId instead of _userId
  detail: FileProviderContext, MailTransportContext, InboundMailContext and the context read by requireSecretsContext name the audit identity auditUserId. The old underscore field is gone.
  migration: Rename _userId to auditUserId wherever a provider context is built by hand (tests, custom resolvers, worker wiring). requireSecretsContext still falls back to ctx.user.id when it is unset.
  -->
  
  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Boot always sets configAccessorFactory and overrides an app value
  detail: addConfigAccessorFactory writes configAccessorFactory and the _configAccessorFactory alias from the effective configResolver, replacing any app-supplied factory. The replay parser also rejects DO blocks without a dollar-quoted body and accepts tags like $do1$.
  -->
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
- Updated dependencies [60a29a8]
- Updated dependencies [9400d43]
- Updated dependencies [c00af64]
- Updated dependencies [c00af64]
  - @cosmicdrift/kumiko-guards@0.377.0
  - @cosmicdrift/kumiko-dev-server@0.377.0
  - @cosmicdrift/kumiko-testing@0.377.0
  - @cosmicdrift/kumiko-server-runtime@0.377.0

## 0.376.0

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
  - @cosmicdrift/kumiko-dev-server@0.376.0
  - @cosmicdrift/kumiko-guards@0.376.0
  - @cosmicdrift/kumiko-repo-manifest@0.376.0
  - @cosmicdrift/kumiko-testing@0.376.0

## 0.375.0

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.375.0
  - @cosmicdrift/kumiko-testing@0.375.0
  - @cosmicdrift/kumiko-guards@0.375.0
  - @cosmicdrift/kumiko-repo-manifest@0.375.0

## 0.374.0

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.374.0
  - @cosmicdrift/kumiko-testing@0.374.0
  - @cosmicdrift/kumiko-guards@0.374.0
  - @cosmicdrift/kumiko-repo-manifest@0.374.0

## 0.373.0

### Patch Changes

- Updated dependencies [6913834]
  - @cosmicdrift/kumiko-dev-server@0.373.0
  - @cosmicdrift/kumiko-testing@0.373.0
  - @cosmicdrift/kumiko-guards@0.373.0
  - @cosmicdrift/kumiko-repo-manifest@0.373.0

## 0.372.0

### Patch Changes

- Updated dependencies [67238d2]
- Updated dependencies [a4401ab]
- Updated dependencies [7c04d2a]
- Updated dependencies [a45b3ee]
- Updated dependencies [27b759f]
- Updated dependencies [221f81c]
- Updated dependencies [2cb8b4f]
  - @cosmicdrift/kumiko-dev-server@0.372.0
  - @cosmicdrift/kumiko-testing@0.372.0
  - @cosmicdrift/kumiko-guards@0.372.0
  - @cosmicdrift/kumiko-repo-manifest@0.372.0

## 0.371.1

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.371.1
  - @cosmicdrift/kumiko-guards@0.371.1
  - @cosmicdrift/kumiko-repo-manifest@0.371.1
  - @cosmicdrift/kumiko-testing@0.371.1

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

- Updated dependencies [0b5267f]
- Updated dependencies [5a822b2]
  - @cosmicdrift/kumiko-guards@0.371.0
  - @cosmicdrift/kumiko-testing@0.371.0
  - @cosmicdrift/kumiko-dev-server@0.371.0
  - @cosmicdrift/kumiko-repo-manifest@0.371.0

## 0.370.0

### Minor Changes

- a02e354: New command kumiko ops backfill-pii
  
  <!-- kumiko-changes
  feature: cli
  type: improvement
  title: kumiko ops backfill-pii encrypts plaintext PII events of the app in kumiko.config.ts
  detail: kumiko ops backfill-pii [--dry-run] [--resolve-owner-from-projection] [--rekey-tenant-keyed-owner-fields] [--erase-unresolvable-subjects] runs the framework PII backfill over the features of kumiko.config.ts with DATABASE_URL, PLATFORM_KEK (and PLATFORM_KEK_PREVIOUS) and KUMIKO_BLIND_INDEX_KEY from the environment. It does not rebuild projections; run kumiko ops backfill-pii --rebuild afterwards, which rebuilds only the projections of entities with personal fields. A second backfill run changes nothing. Apps with their own backfill-pii script switch to this command and to the two-step runbook.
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
- 7fa8420: Waitlist: linkOnSignup, configurable submit rate limit, export and purge, legacy migration
  
  <!-- kumiko-changes
  feature: waitlist
  type: breaking
  title: Waitlist gets linkOnSignup, a configurable submit rate limit, export and purge handlers and a status provisioned
  detail: createWaitlistFeature({ linkOnSignup: true }) marks an invited entry provisioned, with linkedTenantId and provisionedAt, when its email becomes the first TenantAdmin member of a tenant; a multi-stream consumer on the membership event does this asynchronously. rateLimit replaces the default of 5 submits per IP per 10 minutes, or { disabled: true, reason } turns it off. waitlist:write:export and waitlist:write:purge are SystemAdmin-only (exportPurge: false leaves them out); purge needs confirmCount to match the current number of entries and shreds the personal-data keys only after every entry was forgotten. The entity gains the status provisioned and the column provisionedAt, so apps that mount the feature generate a schema migration. kumiko ops waitlist-migrate --from offlot|publicstatus [--dry-run] copies a legacy waitlist table into the entity idempotently. Details in docs/guides/waitlist.md.
  migration: Apps that mount the waitlist feature run `kumiko schema generate <name>` and commit the migration: read_waitlist_entries gains the nullable column provisioned_at, and the status value provisioned is added. An app with its own waitlist (offlot-app, publicstatus, solon) mounts createWaitlistFeature() and copies the old rows with `kumiko ops waitlist-migrate --from offlot|publicstatus --dry-run` first. offlot-app keeps its legacy rows in the table read_waitlist_entries, the name the framework projection uses: copy or rename that table before the first boot and pass --source-table. The submit limit is keyed per IP and handler; behind a reverse proxy set trustedProxyHops, otherwise all visitors share one bucket of 5 submits per 10 minutes. With linkOnSignup the new consumer starts at the beginning of the event log and also provisions entries invited earlier.
  -->

### Patch Changes

- Updated dependencies [8ff5d19]
- Updated dependencies [a02e354]
- Updated dependencies [79a0aa6]
- Updated dependencies [4a6e151]
- Updated dependencies [c051152]
- Updated dependencies [8ff5d19]
  - @cosmicdrift/kumiko-dev-server@0.370.0
  - @cosmicdrift/kumiko-testing@0.370.0
  - @cosmicdrift/kumiko-guards@0.370.0
  - @cosmicdrift/kumiko-repo-manifest@0.370.0

## 0.369.0

### Patch Changes

- Updated dependencies [57c0cff]
  - @cosmicdrift/kumiko-dev-server@0.369.0
  - @cosmicdrift/kumiko-testing@0.369.0
  - @cosmicdrift/kumiko-guards@0.369.0
  - @cosmicdrift/kumiko-repo-manifest@0.369.0

## 0.368.0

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
- Updated dependencies [fbc0759]
- Updated dependencies [7949df2]
- Updated dependencies [541adc0]
- Updated dependencies [478ee1f]
- Updated dependencies [1404b33]
  - @cosmicdrift/kumiko-testing@0.368.0
  - @cosmicdrift/kumiko-dev-server@0.368.0
  - @cosmicdrift/kumiko-guards@0.368.0
  - @cosmicdrift/kumiko-repo-manifest@0.368.0

## 0.367.0

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.367.0
  - @cosmicdrift/kumiko-testing@0.367.0
  - @cosmicdrift/kumiko-guards@0.367.0
  - @cosmicdrift/kumiko-repo-manifest@0.367.0

## 0.366.0

### Patch Changes

- Updated dependencies [7053800]
- Updated dependencies [22b7f6e]
- Updated dependencies [7053800]
- Updated dependencies [3d58dea]
  - @cosmicdrift/kumiko-guards@0.366.0
  - @cosmicdrift/kumiko-dev-server@0.366.0
  - @cosmicdrift/kumiko-testing@0.366.0
  - @cosmicdrift/kumiko-repo-manifest@0.366.0

## 0.365.1

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.365.1
  - @cosmicdrift/kumiko-testing@0.365.1
  - @cosmicdrift/kumiko-guards@0.365.1
  - @cosmicdrift/kumiko-repo-manifest@0.365.1

## 0.365.0

### Patch Changes

- b6b75fa: handbuch build refuses to wipe the working directory or a source repo, and a too-old framework install is no longer reported as missing
  
  <!-- kumiko-changes
  feature: cli
  type: fix
  title: kumiko handbuch build refuses a dangerous --out; missing-peer message tells an outdated install from a missing one
  detail: handbuch build deletes the output directory before building, so `--out .` or `--out <root>` removed the checkout. The command now exits 2 when --out is, or contains, the working directory, --root or a configured source repo. When an installed @cosmicdrift package lacks a requested subpath, the error asks for an upgrade instead of recommending bun add.
  -->
- Updated dependencies [8a59aa4]
- Updated dependencies [9424924]
- Updated dependencies [efa6253]
- Updated dependencies [82dc9a4]
- Updated dependencies [82dc9a4]
- Updated dependencies [45abe9d]
- Updated dependencies [45abe9d]
- Updated dependencies [26854dd]
- Updated dependencies [b6b75fa]
- Updated dependencies [b6b75fa]
- Updated dependencies [0f8bff5]
- Updated dependencies [45abe9d]
  - @cosmicdrift/kumiko-dev-server@0.365.0
  - @cosmicdrift/kumiko-testing@0.365.0
  - @cosmicdrift/kumiko-guards@0.365.0
  - @cosmicdrift/kumiko-repo-manifest@0.365.0

## 0.364.0

### Patch Changes

- Updated dependencies [cfbffba]
- Updated dependencies [15039ce]
- Updated dependencies [dfb2523]
- Updated dependencies [15039ce]
- Updated dependencies [a0dcd31]
- Updated dependencies [15039ce]
- Updated dependencies [2b255c2]
- Updated dependencies [7e36bfe]
  - @cosmicdrift/kumiko-guards@0.364.0
  - @cosmicdrift/kumiko-dev-server@0.364.0
  - @cosmicdrift/kumiko-testing@0.364.0
  - @cosmicdrift/kumiko-repo-manifest@0.364.0

## 0.363.0

### Patch Changes

- 045f886: Fewer unchecked casts in bundled features, dev-server, server-runtime, testing and cli

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Fewer unchecked casts in bundled features, dev-server, server-runtime, testing and cli
  detail: Casts are replaced by shared type guards, typed query rows and direct Bun typings. Behavior stays the same, except that a tier-resolver registration without a build() factory now fails with a clear error at boot, the kumiko CLI prints the thrown value of non-Error failures instead of "undefined".
  -->

- Updated dependencies [045f886]
- Updated dependencies [a12e094]
- Updated dependencies [ef689d8]
- Updated dependencies [9120f65]
- Updated dependencies [a12e094]
  - @cosmicdrift/kumiko-dev-server@0.363.0
  - @cosmicdrift/kumiko-testing@0.363.0
  - @cosmicdrift/kumiko-guards@0.363.0
  - @cosmicdrift/kumiko-repo-manifest@0.363.0

## 0.362.0

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.362.0
- @cosmicdrift/kumiko-testing@0.362.0
- @cosmicdrift/kumiko-guards@0.362.0
- @cosmicdrift/kumiko-repo-manifest@0.362.0

## 0.361.0

### Patch Changes

- Updated dependencies [4bf01ba]
- Updated dependencies [828a782]
  - @cosmicdrift/kumiko-dev-server@0.361.0
  - @cosmicdrift/kumiko-guards@0.361.0
  - @cosmicdrift/kumiko-testing@0.361.0
  - @cosmicdrift/kumiko-repo-manifest@0.361.0

## 0.360.0

### Patch Changes

- Updated dependencies [cc46b78]
- Updated dependencies [94abdbb]
- Updated dependencies [cc46b78]
  - @cosmicdrift/kumiko-guards@0.360.0
  - @cosmicdrift/kumiko-dev-server@0.360.0
  - @cosmicdrift/kumiko-testing@0.360.0
  - @cosmicdrift/kumiko-repo-manifest@0.360.0

## 0.359.0

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.359.0
- @cosmicdrift/kumiko-testing@0.359.0
- @cosmicdrift/kumiko-guards@0.359.0
- @cosmicdrift/kumiko-repo-manifest@0.359.0

## 0.358.0

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.358.0
- @cosmicdrift/kumiko-testing@0.358.0
- @cosmicdrift/kumiko-guards@0.358.0
- @cosmicdrift/kumiko-repo-manifest@0.358.0

## 0.357.0

### Minor Changes

- 922274a: New command `kumiko handbuch build` generates the user manual as a static page from a JSON config

  `kumiko handbuch build <config.json> [--root <dir>] [--out <dir>] [--shots <dir>] [--texts <dir>] [--web-shots <dir>] [--web-texts <dir>] [--web-repo <dir>] [--repo <dir>] [--locale <l>] [--no-large]`. Relative config paths resolve against `--root` (default: the working directory); the default output is `<root>/.handbuch/<config-name>`. Image conversion needs `sharp`, which is an optional peer dependency: without it the command prints an install hint and exits 1. The command also needs the app's `@cosmicdrift/kumiko-framework` and `@cosmicdrift/kumiko-headless` (optional peers, loaded only when `handbuch build` runs). Replaces the workspace handbuch builder script.

  <!-- kumiko-changes
  feature: cli
  type: improvement
  title: kumiko handbuch build generates the user manual from a JSON config
  -->

### Patch Changes

- Updated dependencies [32ffb5a]
- Updated dependencies [71b4f59]
  - @cosmicdrift/kumiko-guards@0.357.0
  - @cosmicdrift/kumiko-testing@0.357.0
  - @cosmicdrift/kumiko-dev-server@0.357.0
  - @cosmicdrift/kumiko-repo-manifest@0.357.0

## 0.356.0

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.356.0
- @cosmicdrift/kumiko-testing@0.356.0
- @cosmicdrift/kumiko-guards@0.356.0
- @cosmicdrift/kumiko-repo-manifest@0.356.0

## 0.355.0

### Patch Changes

- Updated dependencies [52c16c5]
- Updated dependencies [8d253d6]
  - @cosmicdrift/kumiko-guards@0.355.0
  - @cosmicdrift/kumiko-dev-server@0.355.0
  - @cosmicdrift/kumiko-testing@0.355.0
  - @cosmicdrift/kumiko-repo-manifest@0.355.0

## 0.354.1

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.354.1
- @cosmicdrift/kumiko-testing@0.354.1
- @cosmicdrift/kumiko-guards@0.354.1
- @cosmicdrift/kumiko-repo-manifest@0.354.1

## 0.354.0

### Minor Changes

- a2bafb2: Handler titles and field labels as an i18n convention, plus the `references` Zod meta

  - `handlerTitleKey(qn)` gives `<qn>:title`, `handlerFieldLabelKey(qn, field)` gives `<qn>:field:<field>`. Exported from `@cosmicdrift/kumiko-framework/engine` and `@cosmicdrift/kumiko-framework/ui-types`. The client resolves keys verbatim, so a feature writes the full keys in `r.translations`, e.g. `channel-texts:write:generate:title` and `channel-texts:write:generate:field:vehicleId`, best built with `handlerTitleKey(qn)`.
  - A translation key that already starts with the kebab form of the feature name (`channel-texts:write:x:title` for `channelTexts`) is no longer prefixed a second time.
  - `handlerFieldReference(schema, field)` and `HANDLER_FIELD_REFERENCES_META_KEY` (`@cosmicdrift/kumiko-framework/engine`) read `.meta({ references: "<entity>" })` on a handler input field, through optional, nullable and default wrappers. Boot fails when the value names no registered entity (`"<entity>"` or `"<feature>:<entity>"`). The value also appears in the agent tool JSON Schema.
  - `findHandlerTranslationGaps(features)` (`@cosmicdrift/kumiko-bundled-features/agent-tools`) reports `handler-without-translation` for agent-exposed write handlers without an entity mapping or actionForm screen that lack title or field-label keys (system-only fields are skipped). `kumiko agent lint` prints these in a separate warning section that never changes the exit code; the boot prints a single summary line. `findAgentDocGaps` is deliberately unchanged, because the agent-manifest guard fails hard on every gap it returns.

  <!-- kumiko-changes
  feature: framework
  type: improvement
  title: Handler titles and field labels as i18n keys, plus the references Zod meta
  detail: `handlerTitleKey(qn)` (`<qn>:title`) and `handlerFieldLabelKey(qn, field)` (`<qn>:field:<field>`) define where a handler's title and input labels live; a feature declares the full keys (e.g. `channel-texts:write:generate:title`, built with `handlerTitleKey(qn)`) in `r.translations`, because the client resolves keys without a feature prefix. Mark a handler input field that points at an entity with `vehicleId: z.string().meta({ references: "vehicle" })` (or `"feature:entity"`); boot throws when the entity is unknown and `handlerFieldReference(schema, field)` reads it. `findHandlerTranslationGaps` reports agent-exposed write handlers without an entity or actionForm screen and without these keys as `handler-without-translation`. `kumiko agent lint` lists them as warnings without affecting the exit code, and the boot prints one summary line. `findAgentDocGaps` stays unchanged on purpose, since the agent-manifest guard fails on every gap it returns.
  -->

### Patch Changes

- 8307320: kumiko-cli declares @cosmicdrift/kumiko-framework and @cosmicdrift/kumiko-bundled-features as optional peer dependencies instead of hard dependencies, so `kumiko new app` no longer pulls them in; commands that need them report a missing install instead of a resolver stacktrace

  <!-- kumiko-changes
  feature: cli
  type: improvement
  title: kumiko-cli declares framework and bundled-features as optional peer dependencies
  -->

- e222fa3: kumiko-cli declares its optional peers framework and bundled-features with an explicit 0.x range, and changesets only bumps peer dependents when that range is left, so a minor framework release no longer pushes the fixed package group to 1.0.0

  <!-- kumiko-changes
  feature: cli
  type: fix
  title: kumiko-cli optional peers no longer force a 1.0.0 release
  -->

- Updated dependencies [f060e44]
- Updated dependencies [b0fbbd4]
- Updated dependencies [4d058fb]
- Updated dependencies [beab610]
- Updated dependencies [67d8d41]
- Updated dependencies [a7bbfc3]
- Updated dependencies [15e6930]
  - @cosmicdrift/kumiko-dev-server@0.354.0
  - @cosmicdrift/kumiko-guards@0.354.0
  - @cosmicdrift/kumiko-testing@0.354.0
  - @cosmicdrift/kumiko-repo-manifest@0.354.0

## 0.353.0

### Patch Changes

- Updated dependencies [1d1ff03]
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
  - @cosmicdrift/kumiko-testing@0.353.0
  - @cosmicdrift/kumiko-bundled-features@0.353.0
  - @cosmicdrift/kumiko-framework@0.353.0
  - @cosmicdrift/kumiko-dev-server@0.353.0
  - @cosmicdrift/kumiko-guards@0.353.0
  - @cosmicdrift/kumiko-repo-manifest@0.353.0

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
- Updated dependencies [9fb0657]
- Updated dependencies [9fb0657]
  - @cosmicdrift/kumiko-framework@0.352.0
  - @cosmicdrift/kumiko-bundled-features@0.352.0
  - @cosmicdrift/kumiko-guards@0.352.0
  - @cosmicdrift/kumiko-dev-server@0.352.0
  - @cosmicdrift/kumiko-testing@0.352.0
  - @cosmicdrift/kumiko-repo-manifest@0.352.0

## 0.351.0

### Minor Changes

- 44be746: `kumiko-upgrade` ships with kumiko-cli and reads the repo's own version

  Repos that depend only on `@cosmicdrift/kumiko-cli` and `@cosmicdrift/kumiko-guards` now get the `kumiko-upgrade` bin, which the upgrade-state guard runs. The installed version comes from the repo itself: its `node_modules`, the framework's package directories, then its `bun.lock`. It no longer walks up into a parent workspace, and with the isolated linker `installedVersion` is no longer `null`. Changelog entries newer than the installed version are not reported as pending, even when a parent workspace holds a newer install.

  <!-- kumiko-changes
  feature: cli
  type: fix
  title: kumiko-upgrade ships with kumiko-cli and takes the installed version from the repo's own install or bun.lock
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
- Updated dependencies [44be746]
- Updated dependencies [44be746]
  - @cosmicdrift/kumiko-testing@0.351.0
  - @cosmicdrift/kumiko-dev-server@0.351.0
  - @cosmicdrift/kumiko-framework@0.351.0
  - @cosmicdrift/kumiko-guards@0.351.0
  - @cosmicdrift/kumiko-bundled-features@0.351.0
  - @cosmicdrift/kumiko-repo-manifest@0.351.0

## 0.350.0

### Patch Changes

- Updated dependencies [80ca7d3]
  - @cosmicdrift/kumiko-bundled-features@0.350.0
  - @cosmicdrift/kumiko-dev-server@0.350.0
  - @cosmicdrift/kumiko-testing@0.350.0
  - @cosmicdrift/kumiko-framework@0.350.0
  - @cosmicdrift/kumiko-guards@0.350.0
  - @cosmicdrift/kumiko-repo-manifest@0.350.0

## 0.349.0

### Patch Changes

- Updated dependencies [6e850b8]
- Updated dependencies [6e850b8]
- Updated dependencies [6e850b8]
- Updated dependencies [6e850b8]
  - @cosmicdrift/kumiko-framework@0.349.0
  - @cosmicdrift/kumiko-dev-server@0.349.0
  - @cosmicdrift/kumiko-bundled-features@0.349.0
  - @cosmicdrift/kumiko-testing@0.349.0
  - @cosmicdrift/kumiko-guards@0.349.0
  - @cosmicdrift/kumiko-repo-manifest@0.349.0

## 0.348.1

### Patch Changes

- Updated dependencies [f047a97]
  - @cosmicdrift/kumiko-bundled-features@0.348.1
  - @cosmicdrift/kumiko-dev-server@0.348.1
  - @cosmicdrift/kumiko-testing@0.348.1
  - @cosmicdrift/kumiko-framework@0.348.1
  - @cosmicdrift/kumiko-guards@0.348.1
  - @cosmicdrift/kumiko-repo-manifest@0.348.1

## 0.348.0

### Patch Changes

- Updated dependencies [400490e]
- Updated dependencies [400490e]
- Updated dependencies [d7fd7e0]
  - @cosmicdrift/kumiko-bundled-features@0.348.0
  - @cosmicdrift/kumiko-framework@0.348.0
  - @cosmicdrift/kumiko-testing@0.348.0
  - @cosmicdrift/kumiko-dev-server@0.348.0
  - @cosmicdrift/kumiko-guards@0.348.0
  - @cosmicdrift/kumiko-repo-manifest@0.348.0

## 0.347.0

### Patch Changes

- Updated dependencies [a35ad24]
- Updated dependencies [69c182c]
- Updated dependencies [a35ad24]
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
  - @cosmicdrift/kumiko-guards@0.347.0
  - @cosmicdrift/kumiko-testing@0.347.0
  - @cosmicdrift/kumiko-repo-manifest@0.347.0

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
  - @cosmicdrift/kumiko-testing@0.346.0
  - @cosmicdrift/kumiko-guards@0.346.0
  - @cosmicdrift/kumiko-repo-manifest@0.346.0

## 0.345.0

### Patch Changes

- Updated dependencies [cef5fa0]
- Updated dependencies [c325eb2]
- Updated dependencies [07495cf]
- Updated dependencies [c325eb2]
- Updated dependencies [07495cf]
- Updated dependencies [07495cf]
- Updated dependencies [07495cf]
- Updated dependencies [07495cf]
- Updated dependencies [c325eb2]
- Updated dependencies [c325eb2]
- Updated dependencies [db68d67]
  - @cosmicdrift/kumiko-framework@0.345.0
  - @cosmicdrift/kumiko-bundled-features@0.345.0
  - @cosmicdrift/kumiko-dev-server@0.345.0
  - @cosmicdrift/kumiko-testing@0.345.0
  - @cosmicdrift/kumiko-guards@0.345.0
  - @cosmicdrift/kumiko-repo-manifest@0.345.0

## 0.344.0

### Patch Changes

- Updated dependencies [2a07102]
- Updated dependencies [2a07102]
- Updated dependencies [2a07102]
  - @cosmicdrift/kumiko-bundled-features@0.344.0
  - @cosmicdrift/kumiko-dev-server@0.344.0
  - @cosmicdrift/kumiko-testing@0.344.0
  - @cosmicdrift/kumiko-framework@0.344.0
  - @cosmicdrift/kumiko-guards@0.344.0
  - @cosmicdrift/kumiko-repo-manifest@0.344.0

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
  - @cosmicdrift/kumiko-testing@0.343.0
  - @cosmicdrift/kumiko-guards@0.343.0
  - @cosmicdrift/kumiko-repo-manifest@0.343.0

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
  - @cosmicdrift/kumiko-testing@0.342.0
  - @cosmicdrift/kumiko-dev-server@0.342.0
  - @cosmicdrift/kumiko-framework@0.342.0
  - @cosmicdrift/kumiko-guards@0.342.0
  - @cosmicdrift/kumiko-repo-manifest@0.342.0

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
- Updated dependencies [0600763]
- Updated dependencies [e0c2320]
- Updated dependencies [4b01c83]
- Updated dependencies [37c0974]
  - @cosmicdrift/kumiko-bundled-features@0.341.0
  - @cosmicdrift/kumiko-framework@0.341.0
  - @cosmicdrift/kumiko-dev-server@0.341.0
  - @cosmicdrift/kumiko-guards@0.341.0
  - @cosmicdrift/kumiko-testing@0.341.0
  - @cosmicdrift/kumiko-repo-manifest@0.341.0

## 0.340.0

### Patch Changes

- Updated dependencies [483bb16]
- Updated dependencies [483bb16]
- Updated dependencies [483bb16]
- Updated dependencies [b71234a]
  - @cosmicdrift/kumiko-framework@0.340.0
  - @cosmicdrift/kumiko-bundled-features@0.340.0
  - @cosmicdrift/kumiko-guards@0.340.0
  - @cosmicdrift/kumiko-dev-server@0.340.0
  - @cosmicdrift/kumiko-testing@0.340.0
  - @cosmicdrift/kumiko-repo-manifest@0.340.0

## 0.339.0

### Patch Changes

- Updated dependencies [8b3228a]
- Updated dependencies [d4872a8]
- Updated dependencies [0e065d2]
- Updated dependencies [80ecf93]
- Updated dependencies [5b6e5f7]
- Updated dependencies [4495f98]
- Updated dependencies [c1e6186]
- Updated dependencies [096abc1]
- Updated dependencies [58dd1cb]
- Updated dependencies [fcbf184]
- Updated dependencies [e3adda3]
- Updated dependencies [dc3a61e]
- Updated dependencies [1954386]
- Updated dependencies [b040ca7]
- Updated dependencies [252f749]
  - @cosmicdrift/kumiko-bundled-features@0.339.0
  - @cosmicdrift/kumiko-framework@0.339.0
  - @cosmicdrift/kumiko-guards@0.339.0
  - @cosmicdrift/kumiko-testing@0.339.0
  - @cosmicdrift/kumiko-dev-server@0.339.0
  - @cosmicdrift/kumiko-repo-manifest@0.339.0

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
- Updated dependencies [c331807]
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
  - @cosmicdrift/kumiko-repo-manifest@0.338.0
  - @cosmicdrift/kumiko-testing@0.338.0
  - @cosmicdrift/kumiko-guards@0.338.0

## 0.337.1

### Patch Changes

- Updated dependencies [b1b01b8]
- Updated dependencies [9074b71]
- Updated dependencies [6c1c1d4]
  - @cosmicdrift/kumiko-framework@0.337.1
  - @cosmicdrift/kumiko-dev-server@0.337.1
  - @cosmicdrift/kumiko-bundled-features@0.337.1
  - @cosmicdrift/kumiko-testing@0.337.1
  - @cosmicdrift/kumiko-guards@0.337.1
  - @cosmicdrift/kumiko-repo-manifest@0.337.1

## 0.337.0

### Patch Changes

- c508752: `kumiko project` and `kumiko consumer` now reject an unknown or missing subcommand with the usage text before importing the config or touching the database. A failing state-table DDL no longer leaks the connection pool and is reported as an error with exit code 1.

  <!-- kumiko-changes
  feature: cli
  type: fix
  title: project and consumer validate the subcommand before any database work
  -->

- Updated dependencies [c68ebb6]
- Updated dependencies [3ad5398]
- Updated dependencies [3ad5398]
- Updated dependencies [3ad5398]
- Updated dependencies [3ad5398]
- Updated dependencies [a7fcca9]
- Updated dependencies [469df86]
- Updated dependencies [7bd2624]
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
- Updated dependencies [d2737f9]
- Updated dependencies [acde687]
- Updated dependencies [e889f3f]
  - @cosmicdrift/kumiko-framework@0.337.0
  - @cosmicdrift/kumiko-bundled-features@0.337.0
  - @cosmicdrift/kumiko-testing@0.337.0
  - @cosmicdrift/kumiko-dev-server@0.337.0
  - @cosmicdrift/kumiko-guards@0.337.0
  - @cosmicdrift/kumiko-repo-manifest@0.337.0

## 0.336.1

### Patch Changes

- Updated dependencies [ad3999e]
- Updated dependencies [0dd3b1e]
- Updated dependencies [4554270]
- Updated dependencies [c4a1155]
- Updated dependencies [c4a1155]
  - @cosmicdrift/kumiko-framework@0.336.1
  - @cosmicdrift/kumiko-bundled-features@0.336.1
  - @cosmicdrift/kumiko-testing@0.336.1
  - @cosmicdrift/kumiko-dev-server@0.336.1
  - @cosmicdrift/kumiko-guards@0.336.1
  - @cosmicdrift/kumiko-repo-manifest@0.336.1

## 0.336.0

### Patch Changes

- Updated dependencies [e91de78]
- Updated dependencies [e19453a]
- Updated dependencies [d850929]
- Updated dependencies [c2e04a4]
- Updated dependencies [63f7b52]
- Updated dependencies [83378b1]
- Updated dependencies [c95f017]
- Updated dependencies [f0b4aa1]
- Updated dependencies [f124575]
- Updated dependencies [58154f0]
- Updated dependencies [b83c348]
- Updated dependencies [4618e1d]
- Updated dependencies [7d5428e]
  - @cosmicdrift/kumiko-framework@0.336.0
  - @cosmicdrift/kumiko-bundled-features@0.336.0
  - @cosmicdrift/kumiko-guards@0.336.0
  - @cosmicdrift/kumiko-dev-server@0.336.0
  - @cosmicdrift/kumiko-testing@0.336.0
  - @cosmicdrift/kumiko-repo-manifest@0.336.0

## 0.335.0

### Patch Changes

- 0ae79d4: `kumiko check` now runs the boot validation against the repo root instead of the current directory, so running it from a subdirectory no longer reports a missing `kumiko/schema.ts`.

  <!-- kumiko-changes
  feature: cli
  type: fix
  title: kumiko check runs boot validation against the repo root when started from a subdirectory
  -->

- 6fee777: `kumiko check` counts a step that throws as a failure and still runs the remaining steps, and `--explain` now returns the guards' exit code. The `agent`, `consumer` and `project` commands report a readable message when `kumiko.config.ts` has no default export with a `features` array instead of crashing. Invalid-manifest errors name the root as `<root>` instead of an empty path.

  <!-- kumiko-changes
  feature: cli
  type: fix
  title: kumiko check survives throwing steps, config loading validates its shape
  -->

- Updated dependencies [ff1dea2]
- Updated dependencies [d973444]
- Updated dependencies [a4fa088]
- Updated dependencies [75e8ae1]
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
- Updated dependencies [6fee777]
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
- Updated dependencies [70aa253]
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
- Updated dependencies [173a581]
- Updated dependencies [5e9cc10]
- Updated dependencies [4b2c300]
- Updated dependencies [1e25ae5]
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
  - @cosmicdrift/kumiko-guards@0.335.0
  - @cosmicdrift/kumiko-dev-server@0.335.0
  - @cosmicdrift/kumiko-repo-manifest@0.335.0
  - @cosmicdrift/kumiko-testing@0.335.0

## 0.334.0

### Patch Changes

- Updated dependencies [6633f59]
- Updated dependencies [6633f59]
- Updated dependencies [bc0172a]
  - @cosmicdrift/kumiko-framework@0.334.0
  - @cosmicdrift/kumiko-bundled-features@0.334.0
  - @cosmicdrift/kumiko-dev-server@0.334.0
  - @cosmicdrift/kumiko-testing@0.334.0
  - @cosmicdrift/kumiko-guards@0.334.0
  - @cosmicdrift/kumiko-repo-manifest@0.334.0

## 0.333.0

### Patch Changes

- Updated dependencies [2d7f76f]
- Updated dependencies [90420cb]
  - @cosmicdrift/kumiko-framework@0.333.0
  - @cosmicdrift/kumiko-bundled-features@0.333.0
  - @cosmicdrift/kumiko-testing@0.333.0
  - @cosmicdrift/kumiko-dev-server@0.333.0
  - @cosmicdrift/kumiko-guards@0.333.0
  - @cosmicdrift/kumiko-repo-manifest@0.333.0

## 0.332.0

### Patch Changes

- Updated dependencies [991ed87]
- Updated dependencies [dcf135e]
- Updated dependencies [3917e63]
- Updated dependencies [b81f794]
- Updated dependencies [dcf135e]
- Updated dependencies [541d24b]
- Updated dependencies [e82b023]
- Updated dependencies [dcf135e]
- Updated dependencies [3917e63]
- Updated dependencies [dcf135e]
- Updated dependencies [7b67f69]
- Updated dependencies [563b80e]
- Updated dependencies [3786597]
- Updated dependencies [dcf135e]
- Updated dependencies [dcf135e]
- Updated dependencies [1201fcc]
- Updated dependencies [dcf135e]
- Updated dependencies [dcf135e]
- Updated dependencies [dcf135e]
  - @cosmicdrift/kumiko-framework@0.332.0
  - @cosmicdrift/kumiko-guards@0.332.0
  - @cosmicdrift/kumiko-bundled-features@0.332.0
  - @cosmicdrift/kumiko-dev-server@0.332.0
  - @cosmicdrift/kumiko-testing@0.332.0
  - @cosmicdrift/kumiko-repo-manifest@0.332.0

## 0.331.0

### Patch Changes

- Updated dependencies [16797a4]
- Updated dependencies [6b95958]
- Updated dependencies [069cbba]
- Updated dependencies [e6b971c]
- Updated dependencies [3ea4ffc]
- Updated dependencies [e4ea9f0]
  - @cosmicdrift/kumiko-framework@0.331.0
  - @cosmicdrift/kumiko-guards@0.331.0
  - @cosmicdrift/kumiko-bundled-features@0.331.0
  - @cosmicdrift/kumiko-dev-server@0.331.0
  - @cosmicdrift/kumiko-testing@0.331.0
  - @cosmicdrift/kumiko-repo-manifest@0.331.0

## 0.330.2

### Patch Changes

- Updated dependencies [32a6102]
  - @cosmicdrift/kumiko-framework@0.330.2
  - @cosmicdrift/kumiko-bundled-features@0.330.2
  - @cosmicdrift/kumiko-dev-server@0.330.2
  - @cosmicdrift/kumiko-testing@0.330.2
  - @cosmicdrift/kumiko-guards@0.330.2
  - @cosmicdrift/kumiko-repo-manifest@0.330.2

## 0.330.1

### Patch Changes

- Updated dependencies [63a63d6]
- Updated dependencies [39c2fbd]
- Updated dependencies [03ad4bc]
  - @cosmicdrift/kumiko-framework@0.330.1
  - @cosmicdrift/kumiko-bundled-features@0.330.1
  - @cosmicdrift/kumiko-dev-server@0.330.1
  - @cosmicdrift/kumiko-testing@0.330.1
  - @cosmicdrift/kumiko-guards@0.330.1
  - @cosmicdrift/kumiko-repo-manifest@0.330.1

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
  - @cosmicdrift/kumiko-testing@0.330.0
  - @cosmicdrift/kumiko-guards@0.330.0
  - @cosmicdrift/kumiko-repo-manifest@0.330.0

## 0.329.0

### Patch Changes

- Updated dependencies [80ccc38]
- Updated dependencies [9bbdb64]
- Updated dependencies [9bbdb64]
  - @cosmicdrift/kumiko-bundled-features@0.329.0
  - @cosmicdrift/kumiko-testing@0.329.0
  - @cosmicdrift/kumiko-framework@0.329.0
  - @cosmicdrift/kumiko-dev-server@0.329.0
  - @cosmicdrift/kumiko-guards@0.329.0
  - @cosmicdrift/kumiko-repo-manifest@0.329.0

## 0.328.1

### Patch Changes

- Updated dependencies [863e8e4]
- Updated dependencies [86451dd]
  - @cosmicdrift/kumiko-framework@0.328.1
  - @cosmicdrift/kumiko-bundled-features@0.328.1
  - @cosmicdrift/kumiko-dev-server@0.328.1
  - @cosmicdrift/kumiko-testing@0.328.1
  - @cosmicdrift/kumiko-guards@0.328.1
  - @cosmicdrift/kumiko-repo-manifest@0.328.1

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
  - @cosmicdrift/kumiko-testing@0.328.0
  - @cosmicdrift/kumiko-guards@0.328.0
  - @cosmicdrift/kumiko-repo-manifest@0.328.0

## 0.327.0

### Patch Changes

- Updated dependencies [7341d07]
- Updated dependencies [268c3bd]
- Updated dependencies [532a197]
- Updated dependencies [793a00a]
- Updated dependencies [eef5a2f]
- Updated dependencies [da6e569]
  - @cosmicdrift/kumiko-framework@0.327.0
  - @cosmicdrift/kumiko-dev-server@0.327.0
  - @cosmicdrift/kumiko-guards@0.327.0
  - @cosmicdrift/kumiko-bundled-features@0.327.0
  - @cosmicdrift/kumiko-testing@0.327.0
  - @cosmicdrift/kumiko-repo-manifest@0.327.0

## 0.326.1

### Patch Changes

- Updated dependencies [a5e987e]
  - @cosmicdrift/kumiko-bundled-features@0.326.1
  - @cosmicdrift/kumiko-dev-server@0.326.1
  - @cosmicdrift/kumiko-testing@0.326.1
  - @cosmicdrift/kumiko-framework@0.326.1
  - @cosmicdrift/kumiko-guards@0.326.1
  - @cosmicdrift/kumiko-repo-manifest@0.326.1

## 0.326.0

### Patch Changes

- Updated dependencies [6af6be2]
  - @cosmicdrift/kumiko-framework@0.326.0
  - @cosmicdrift/kumiko-bundled-features@0.326.0
  - @cosmicdrift/kumiko-dev-server@0.326.0
  - @cosmicdrift/kumiko-testing@0.326.0
  - @cosmicdrift/kumiko-guards@0.326.0
  - @cosmicdrift/kumiko-repo-manifest@0.326.0

## 0.325.2

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.325.2
- @cosmicdrift/kumiko-dev-server@0.325.2
- @cosmicdrift/kumiko-testing@0.325.2
- @cosmicdrift/kumiko-framework@0.325.2
- @cosmicdrift/kumiko-guards@0.325.2
- @cosmicdrift/kumiko-repo-manifest@0.325.2

## 0.325.1

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.325.1
- @cosmicdrift/kumiko-dev-server@0.325.1
- @cosmicdrift/kumiko-testing@0.325.1
- @cosmicdrift/kumiko-framework@0.325.1
- @cosmicdrift/kumiko-guards@0.325.1
- @cosmicdrift/kumiko-repo-manifest@0.325.1

## 0.325.0

### Patch Changes

- Updated dependencies [100732a]
  - @cosmicdrift/kumiko-framework@0.325.0
  - @cosmicdrift/kumiko-bundled-features@0.325.0
  - @cosmicdrift/kumiko-dev-server@0.325.0
  - @cosmicdrift/kumiko-testing@0.325.0
  - @cosmicdrift/kumiko-guards@0.325.0
  - @cosmicdrift/kumiko-repo-manifest@0.325.0

## 0.324.0

### Patch Changes

- Updated dependencies [efa4114]
- Updated dependencies [b99dde6]
- Updated dependencies [3c0095d]
  - @cosmicdrift/kumiko-framework@0.324.0
  - @cosmicdrift/kumiko-guards@0.324.0
  - @cosmicdrift/kumiko-bundled-features@0.324.0
  - @cosmicdrift/kumiko-dev-server@0.324.0
  - @cosmicdrift/kumiko-testing@0.324.0
  - @cosmicdrift/kumiko-repo-manifest@0.324.0

## 0.323.0

### Patch Changes

- Updated dependencies [d7bba26]
- Updated dependencies [d7bba26]
- Updated dependencies [c01b9be]
- Updated dependencies [5c7e422]
- Updated dependencies [d7bba26]
- Updated dependencies [60e1a1f]
- Updated dependencies [d7bba26]
- Updated dependencies [30bb3b2]
- Updated dependencies [72727cd]
- Updated dependencies [1343b18]
  - @cosmicdrift/kumiko-bundled-features@0.323.0
  - @cosmicdrift/kumiko-dev-server@0.323.0
  - @cosmicdrift/kumiko-framework@0.323.0
  - @cosmicdrift/kumiko-guards@0.323.0
  - @cosmicdrift/kumiko-testing@0.323.0
  - @cosmicdrift/kumiko-repo-manifest@0.323.0

## 0.322.0

### Patch Changes

- Updated dependencies [d0c631a]
- Updated dependencies [9e7bedc]
  - @cosmicdrift/kumiko-framework@0.322.0
  - @cosmicdrift/kumiko-bundled-features@0.322.0
  - @cosmicdrift/kumiko-dev-server@0.322.0
  - @cosmicdrift/kumiko-testing@0.322.0
  - @cosmicdrift/kumiko-guards@0.322.0
  - @cosmicdrift/kumiko-repo-manifest@0.322.0

## 0.321.0

### Patch Changes

- Updated dependencies [959b3fb]
- Updated dependencies [c8c629f]
- Updated dependencies [fa27809]
- Updated dependencies [de9ee46]
- Updated dependencies [fa27809]
- Updated dependencies [8246f13]
- Updated dependencies [b74db24]
- Updated dependencies [5616ad9]
- Updated dependencies [fa27809]
  - @cosmicdrift/kumiko-bundled-features@0.321.0
  - @cosmicdrift/kumiko-testing@0.321.0
  - @cosmicdrift/kumiko-dev-server@0.321.0
  - @cosmicdrift/kumiko-framework@0.321.0
  - @cosmicdrift/kumiko-guards@0.321.0
  - @cosmicdrift/kumiko-repo-manifest@0.321.0

## 0.320.0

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
- Updated dependencies [ef64fa9]
- Updated dependencies [c61cc7a]
- Updated dependencies [c61cc7a]
- Updated dependencies [c61cc7a]
  - @cosmicdrift/kumiko-bundled-features@0.320.0
  - @cosmicdrift/kumiko-framework@0.320.0
  - @cosmicdrift/kumiko-dev-server@0.320.0
  - @cosmicdrift/kumiko-testing@0.320.0
  - @cosmicdrift/kumiko-guards@0.320.0
  - @cosmicdrift/kumiko-repo-manifest@0.320.0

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
  - @cosmicdrift/kumiko-testing@0.319.0
  - @cosmicdrift/kumiko-framework@0.319.0
  - @cosmicdrift/kumiko-guards@0.319.0
  - @cosmicdrift/kumiko-repo-manifest@0.319.0

## 0.318.0

### Patch Changes

- Updated dependencies [4c5152f]
- Updated dependencies [4c5152f]
- Updated dependencies [4c5152f]
- Updated dependencies [5d3b3e8]
- Updated dependencies [5d3b3e8]
- Updated dependencies [4fac08d]
- Updated dependencies [1d97d7a]
- Updated dependencies [4c5152f]
- Updated dependencies [4c5152f]
- Updated dependencies [4c5152f]
- Updated dependencies [4c5152f]
  - @cosmicdrift/kumiko-bundled-features@0.318.0
  - @cosmicdrift/kumiko-framework@0.318.0
  - @cosmicdrift/kumiko-testing@0.318.0
  - @cosmicdrift/kumiko-dev-server@0.318.0
  - @cosmicdrift/kumiko-guards@0.318.0
  - @cosmicdrift/kumiko-repo-manifest@0.318.0

## 0.317.0

### Patch Changes

- Updated dependencies [fd40653]
- Updated dependencies [94ce380]
- Updated dependencies [fd40653]
- Updated dependencies [061ee8f]
- Updated dependencies [b13c820]
- Updated dependencies [94ce380]
- Updated dependencies [b71a8fe]
  - @cosmicdrift/kumiko-testing@0.317.0
  - @cosmicdrift/kumiko-bundled-features@0.317.0
  - @cosmicdrift/kumiko-framework@0.317.0
  - @cosmicdrift/kumiko-guards@0.317.0
  - @cosmicdrift/kumiko-dev-server@0.317.0
  - @cosmicdrift/kumiko-repo-manifest@0.317.0

## 0.316.0

### Patch Changes

- Updated dependencies [146324f]
- Updated dependencies [aa32979]
- Updated dependencies [aa32979]
- Updated dependencies [aa32979]
  - @cosmicdrift/kumiko-testing@0.316.0
  - @cosmicdrift/kumiko-framework@0.316.0
  - @cosmicdrift/kumiko-bundled-features@0.316.0
  - @cosmicdrift/kumiko-dev-server@0.316.0
  - @cosmicdrift/kumiko-guards@0.316.0
  - @cosmicdrift/kumiko-repo-manifest@0.316.0

## 0.315.0

### Patch Changes

- Updated dependencies [55b8505]
- Updated dependencies [4cc60bf]
- Updated dependencies [9635e86]
- Updated dependencies [0f2643d]
  - @cosmicdrift/kumiko-bundled-features@0.315.0
  - @cosmicdrift/kumiko-framework@0.315.0
  - @cosmicdrift/kumiko-dev-server@0.315.0
  - @cosmicdrift/kumiko-testing@0.315.0
  - @cosmicdrift/kumiko-guards@0.315.0
  - @cosmicdrift/kumiko-repo-manifest@0.315.0

## 0.314.0

### Patch Changes

- Updated dependencies [483666f]
- Updated dependencies [22d89ec]
- Updated dependencies [483666f]
- Updated dependencies [3434a94]
- Updated dependencies [3434a94]
- Updated dependencies [3434a94]
- Updated dependencies [483666f]
- Updated dependencies [c3df63c]
- Updated dependencies [3434a94]
- Updated dependencies [3434a94]
- Updated dependencies [3434a94]
  - @cosmicdrift/kumiko-framework@0.314.0
  - @cosmicdrift/kumiko-testing@0.314.0
  - @cosmicdrift/kumiko-bundled-features@0.314.0
  - @cosmicdrift/kumiko-guards@0.314.0
  - @cosmicdrift/kumiko-dev-server@0.314.0
  - @cosmicdrift/kumiko-repo-manifest@0.314.0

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
  - @cosmicdrift/kumiko-testing@0.313.0
  - @cosmicdrift/kumiko-guards@0.313.0
  - @cosmicdrift/kumiko-repo-manifest@0.313.0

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
  - @cosmicdrift/kumiko-testing@0.312.0
  - @cosmicdrift/kumiko-guards@0.312.0
  - @cosmicdrift/kumiko-repo-manifest@0.312.0

## 0.311.0

### Patch Changes

- Updated dependencies [348d60f]
- Updated dependencies [c448d50]
  - @cosmicdrift/kumiko-guards@0.311.0
  - @cosmicdrift/kumiko-testing@0.311.0
  - @cosmicdrift/kumiko-framework@0.311.0
  - @cosmicdrift/kumiko-bundled-features@0.311.0
  - @cosmicdrift/kumiko-dev-server@0.311.0
  - @cosmicdrift/kumiko-repo-manifest@0.311.0

## 0.310.0

### Patch Changes

- Updated dependencies [a2c9e30]
- Updated dependencies [4f36c3f]
- Updated dependencies [70fd8d6]
- Updated dependencies [da6c84f]
- Updated dependencies [ff05fae]
- Updated dependencies [9f16c3f]
  - @cosmicdrift/kumiko-bundled-features@0.310.0
  - @cosmicdrift/kumiko-framework@0.310.0
  - @cosmicdrift/kumiko-testing@0.310.0
  - @cosmicdrift/kumiko-dev-server@0.310.0
  - @cosmicdrift/kumiko-guards@0.310.0
  - @cosmicdrift/kumiko-repo-manifest@0.310.0

## 0.309.0

### Patch Changes

- Updated dependencies [75925be]
- Updated dependencies [cb0adcf]
- Updated dependencies [11b6f67]
- Updated dependencies [ac9bdae]
- Updated dependencies [a81c5d0]
- Updated dependencies [8f109b5]
- Updated dependencies [621c4de]
- Updated dependencies [711de11]
- Updated dependencies [621c4de]
- Updated dependencies [95a595d]
- Updated dependencies [837b712]
- Updated dependencies [711de11]
  - @cosmicdrift/kumiko-framework@0.309.0
  - @cosmicdrift/kumiko-bundled-features@0.309.0
  - @cosmicdrift/kumiko-dev-server@0.309.0
  - @cosmicdrift/kumiko-testing@0.309.0
  - @cosmicdrift/kumiko-guards@0.309.0
  - @cosmicdrift/kumiko-repo-manifest@0.309.0

## 0.308.0

### Patch Changes

- Updated dependencies [1b64375]
- Updated dependencies [1b64375]
- Updated dependencies [765f01b]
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
  - @cosmicdrift/kumiko-dev-server@0.308.0
  - @cosmicdrift/kumiko-testing@0.308.0
  - @cosmicdrift/kumiko-framework@0.308.0
  - @cosmicdrift/kumiko-guards@0.308.0
  - @cosmicdrift/kumiko-bundled-features@0.308.0
  - @cosmicdrift/kumiko-repo-manifest@0.308.0

## 0.307.0

### Patch Changes

- Updated dependencies [cc23d3d]
- Updated dependencies [0ce171d]
- Updated dependencies [a3f00b0]
- Updated dependencies [c5c5ddb]
- Updated dependencies [e682776]
- Updated dependencies [cc23d3d]
- Updated dependencies [4179f26]
- Updated dependencies [bc6fd32]
- Updated dependencies [aae3f5d]
  - @cosmicdrift/kumiko-bundled-features@0.307.0
  - @cosmicdrift/kumiko-dev-server@0.307.0
  - @cosmicdrift/kumiko-framework@0.307.0
  - @cosmicdrift/kumiko-testing@0.307.0
  - @cosmicdrift/kumiko-guards@0.307.0
  - @cosmicdrift/kumiko-repo-manifest@0.307.0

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
- Updated dependencies [0d5eef7]
- Updated dependencies [0d5eef7]
- Updated dependencies [7d17b0e]
  - @cosmicdrift/kumiko-bundled-features@0.306.0
  - @cosmicdrift/kumiko-framework@0.306.0
  - @cosmicdrift/kumiko-testing@0.306.0
  - @cosmicdrift/kumiko-dev-server@0.306.0
  - @cosmicdrift/kumiko-guards@0.306.0
  - @cosmicdrift/kumiko-repo-manifest@0.306.0

## 0.305.0

### Patch Changes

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
  - @cosmicdrift/kumiko-testing@0.305.0
  - @cosmicdrift/kumiko-guards@0.305.0
  - @cosmicdrift/kumiko-repo-manifest@0.305.0

## 0.304.0

### Patch Changes

- Updated dependencies [e19227b]
  - @cosmicdrift/kumiko-testing@0.304.0
  - @cosmicdrift/kumiko-framework@0.304.0
  - @cosmicdrift/kumiko-bundled-features@0.304.0
  - @cosmicdrift/kumiko-dev-server@0.304.0
  - @cosmicdrift/kumiko-guards@0.304.0
  - @cosmicdrift/kumiko-repo-manifest@0.304.0

## 0.303.0

### Patch Changes

- Updated dependencies [3d28528]
  - @cosmicdrift/kumiko-framework@0.303.0
  - @cosmicdrift/kumiko-bundled-features@0.303.0
  - @cosmicdrift/kumiko-dev-server@0.303.0
  - @cosmicdrift/kumiko-testing@0.303.0
  - @cosmicdrift/kumiko-guards@0.303.0
  - @cosmicdrift/kumiko-repo-manifest@0.303.0

## 0.302.0

### Patch Changes

- Updated dependencies [deede20]
  - @cosmicdrift/kumiko-framework@0.302.0
  - @cosmicdrift/kumiko-bundled-features@0.302.0
  - @cosmicdrift/kumiko-dev-server@0.302.0
  - @cosmicdrift/kumiko-testing@0.302.0
  - @cosmicdrift/kumiko-guards@0.302.0
  - @cosmicdrift/kumiko-repo-manifest@0.302.0

## 0.301.0

### Patch Changes

- Updated dependencies [cf629d8]
- Updated dependencies [5028a6c]
- Updated dependencies [bae6958]
- Updated dependencies [5028a6c]
- Updated dependencies [5028a6c]
  - @cosmicdrift/kumiko-bundled-features@0.301.0
  - @cosmicdrift/kumiko-dev-server@0.301.0
  - @cosmicdrift/kumiko-framework@0.301.0
  - @cosmicdrift/kumiko-guards@0.301.0
  - @cosmicdrift/kumiko-testing@0.301.0
  - @cosmicdrift/kumiko-repo-manifest@0.301.0

## 0.300.0

### Patch Changes

- Updated dependencies [2414932]
- Updated dependencies [2414932]
  - @cosmicdrift/kumiko-bundled-features@0.300.0
  - @cosmicdrift/kumiko-framework@0.300.0
  - @cosmicdrift/kumiko-dev-server@0.300.0
  - @cosmicdrift/kumiko-testing@0.300.0
  - @cosmicdrift/kumiko-guards@0.300.0
  - @cosmicdrift/kumiko-repo-manifest@0.300.0

## 0.299.0

### Patch Changes

- Updated dependencies [b24647f]
- Updated dependencies [a9b29a8]
- Updated dependencies [aa09d45]
  - @cosmicdrift/kumiko-guards@0.299.0
  - @cosmicdrift/kumiko-dev-server@0.299.0
  - @cosmicdrift/kumiko-testing@0.299.0
  - @cosmicdrift/kumiko-framework@0.299.0
  - @cosmicdrift/kumiko-bundled-features@0.299.0
  - @cosmicdrift/kumiko-repo-manifest@0.299.0

## 0.298.0

### Patch Changes

- Updated dependencies [6735981]
- Updated dependencies [6735981]
- Updated dependencies [4ae8163]
- Updated dependencies [6735981]
- Updated dependencies [6735981]
- Updated dependencies [6735981]
  - @cosmicdrift/kumiko-bundled-features@0.298.0
  - @cosmicdrift/kumiko-dev-server@0.298.0
  - @cosmicdrift/kumiko-framework@0.298.0
  - @cosmicdrift/kumiko-testing@0.298.0
  - @cosmicdrift/kumiko-guards@0.298.0
  - @cosmicdrift/kumiko-repo-manifest@0.298.0

## 0.297.0

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.297.0
- @cosmicdrift/kumiko-framework@0.297.0
- @cosmicdrift/kumiko-dev-server@0.297.0
- @cosmicdrift/kumiko-testing@0.297.0
- @cosmicdrift/kumiko-guards@0.297.0
- @cosmicdrift/kumiko-repo-manifest@0.297.0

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
  - @cosmicdrift/kumiko-testing@0.296.0
  - @cosmicdrift/kumiko-guards@0.296.0
  - @cosmicdrift/kumiko-repo-manifest@0.296.0

## 0.295.0

### Patch Changes

- Updated dependencies [294caec]
  - @cosmicdrift/kumiko-testing@0.295.0
  - @cosmicdrift/kumiko-framework@0.295.0
  - @cosmicdrift/kumiko-bundled-features@0.295.0
  - @cosmicdrift/kumiko-dev-server@0.295.0
  - @cosmicdrift/kumiko-guards@0.295.0
  - @cosmicdrift/kumiko-repo-manifest@0.295.0

## 0.294.1

### Patch Changes

- Updated dependencies [7f6fbc6]
  - @cosmicdrift/kumiko-framework@0.294.1
  - @cosmicdrift/kumiko-bundled-features@0.294.1
  - @cosmicdrift/kumiko-dev-server@0.294.1
  - @cosmicdrift/kumiko-guards@0.294.1
  - @cosmicdrift/kumiko-repo-manifest@0.294.1

## 0.294.0

### Patch Changes

- Updated dependencies [ea10c90]
  - @cosmicdrift/kumiko-framework@0.294.0
  - @cosmicdrift/kumiko-bundled-features@0.294.0
  - @cosmicdrift/kumiko-dev-server@0.294.0
  - @cosmicdrift/kumiko-guards@0.294.0
  - @cosmicdrift/kumiko-repo-manifest@0.294.0

## 0.293.0

### Patch Changes

- Updated dependencies [7fb8a62]
  - @cosmicdrift/kumiko-framework@0.293.0
  - @cosmicdrift/kumiko-bundled-features@0.293.0
  - @cosmicdrift/kumiko-dev-server@0.293.0
  - @cosmicdrift/kumiko-guards@0.293.0
  - @cosmicdrift/kumiko-repo-manifest@0.293.0

## 0.292.0

### Minor Changes

- 2f17bcb: New `kumiko check`: boot validation plus the guard suites in one command, step list derived from kumiko.json

  Until now every consumer repo assembled the same chain by hand — `kumiko-schema validate` plus `kumiko-guards guards|ui|checks` in package.json, CI YAML or check-wt.sh, in four different shapes, each with its own hand-written presence gate (`|| true`, `::error::`, `bun add --no-save`). `kumiko check` derives the step list declaratively from the kumiko.json manifest instead: `kind: "app"` adds boot validation (validateBoot over the composed FEATURES in kumiko/schema.ts), any kind other than "tooling" adds the AST guards and the repo checks, declared uiRoots add the UI guards, and a "tooling" repo says out loud that it has nothing to check. `--explain` prints the resolved step list with the reason for each step and passes through to the guards own --explain without running a suite. When @cosmicdrift/kumiko-guards cannot be loaded the command fails with an install hint instead of skipping silently.

  <!-- kumiko-changes
  feature: cli
  type: improvement
  title: New `kumiko check`: boot validation plus the guard suites in one command, step list derived from kumiko.json
  migration: |
    No action required — additive. A repo that today calls `kumiko-schema validate` and `kumiko-guards guards|ui|checks` separately in package.json, CI YAML or check-wt.sh replaces that chain with `bun kumiko check`; the step list then follows from kumiko.json (kind, uiRoots) instead of from the script. Private bins without a public counterpart (kumiko-guard-comment-lang, kumiko-guard-ui) stay as their own step next to it for now.
  -->

### Patch Changes

- Updated dependencies [787c572]
- Updated dependencies [fbe8ffa]
- Updated dependencies [7b5ac24]
- Updated dependencies [2f17bcb]
- Updated dependencies [6d53c10]
  - @cosmicdrift/kumiko-bundled-features@0.292.0
  - @cosmicdrift/kumiko-framework@0.292.0
  - @cosmicdrift/kumiko-dev-server@0.292.0
  - @cosmicdrift/kumiko-guards@0.292.0
  - @cosmicdrift/kumiko-repo-manifest@0.292.0

## 0.291.0

### Patch Changes

- Updated dependencies [1ae48cb]
- Updated dependencies [0fa2da2]
- Updated dependencies [c061ac9]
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
  - @cosmicdrift/kumiko-dev-server@0.291.0
  - @cosmicdrift/kumiko-repo-manifest@0.291.0

## 0.290.0

### Patch Changes

- Updated dependencies [878d8b2]
- Updated dependencies [9da6b5f]
- Updated dependencies [fe23245]
  - @cosmicdrift/kumiko-framework@0.290.0
  - @cosmicdrift/kumiko-bundled-features@0.290.0
  - @cosmicdrift/kumiko-dev-server@0.290.0
  - @cosmicdrift/kumiko-repo-manifest@0.290.0

## 0.289.0

### Patch Changes

- Updated dependencies [dea8ea0]
- Updated dependencies [a200a5c]
- Updated dependencies [78f9c42]
- Updated dependencies [efac5bb]
- Updated dependencies [20853fa]
- Updated dependencies [1e5a8e0]
- Updated dependencies [f01015e]
- Updated dependencies [a84d3cb]
- Updated dependencies [dea8ea0]
- Updated dependencies [2e868a7]
- Updated dependencies [253ade3]
- Updated dependencies [f01015e]
  - @cosmicdrift/kumiko-bundled-features@0.289.0
  - @cosmicdrift/kumiko-dev-server@0.289.0
  - @cosmicdrift/kumiko-framework@0.289.0
  - @cosmicdrift/kumiko-repo-manifest@0.289.0

## 0.288.0

### Patch Changes

- Updated dependencies [70cac5a]
  - @cosmicdrift/kumiko-bundled-features@0.288.0
  - @cosmicdrift/kumiko-dev-server@0.288.0
  - @cosmicdrift/kumiko-framework@0.288.0
  - @cosmicdrift/kumiko-repo-manifest@0.288.0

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
  - @cosmicdrift/kumiko-dev-server@0.287.0
  - @cosmicdrift/kumiko-repo-manifest@0.287.0

## 0.286.0

### Patch Changes

- Updated dependencies [fb24ada]
- Updated dependencies [1f7ab5d]
  - @cosmicdrift/kumiko-bundled-features@0.286.0
  - @cosmicdrift/kumiko-framework@0.286.0
  - @cosmicdrift/kumiko-dev-server@0.286.0
  - @cosmicdrift/kumiko-repo-manifest@0.286.0

## 0.285.2

### Patch Changes

- Updated dependencies [9c28242]
  - @cosmicdrift/kumiko-framework@0.285.2
  - @cosmicdrift/kumiko-bundled-features@0.285.2
  - @cosmicdrift/kumiko-dev-server@0.285.2
  - @cosmicdrift/kumiko-repo-manifest@0.285.2

## 0.285.1

### Patch Changes

- @cosmicdrift/kumiko-framework@0.285.1
- @cosmicdrift/kumiko-bundled-features@0.285.1
- @cosmicdrift/kumiko-dev-server@0.285.1
- @cosmicdrift/kumiko-repo-manifest@0.285.1

## 0.285.0

### Patch Changes

- Updated dependencies [8ee38b3]
  - @cosmicdrift/kumiko-repo-manifest@0.285.0
  - @cosmicdrift/kumiko-framework@0.285.0
  - @cosmicdrift/kumiko-bundled-features@0.285.0
  - @cosmicdrift/kumiko-dev-server@0.285.0

## 0.284.0

### Patch Changes

- @cosmicdrift/kumiko-framework@0.284.0
- @cosmicdrift/kumiko-bundled-features@0.284.0
- @cosmicdrift/kumiko-dev-server@0.284.0
- @cosmicdrift/kumiko-repo-manifest@0.284.0

## 0.283.0

### Patch Changes

- Updated dependencies [45f7641]
  - @cosmicdrift/kumiko-framework@0.283.0
  - @cosmicdrift/kumiko-bundled-features@0.283.0
  - @cosmicdrift/kumiko-dev-server@0.283.0
  - @cosmicdrift/kumiko-repo-manifest@0.283.0

## 0.282.0

### Patch Changes

- Updated dependencies [a56b257]
  - @cosmicdrift/kumiko-bundled-features@0.282.0
  - @cosmicdrift/kumiko-dev-server@0.282.0
  - @cosmicdrift/kumiko-framework@0.282.0
  - @cosmicdrift/kumiko-repo-manifest@0.282.0

## 0.281.0

### Patch Changes

- Updated dependencies [8de23a7]
- Updated dependencies [7ae9256]
- Updated dependencies [7bf2e5e]
- Updated dependencies [f1dc700]
  - @cosmicdrift/kumiko-framework@0.281.0
  - @cosmicdrift/kumiko-bundled-features@0.281.0
  - @cosmicdrift/kumiko-dev-server@0.281.0
  - @cosmicdrift/kumiko-repo-manifest@0.281.0

## 0.4.10

### Patch Changes

- Updated dependencies [fae19a6]
  - @cosmicdrift/kumiko-framework@0.280.0
  - @cosmicdrift/kumiko-bundled-features@0.280.0
  - @cosmicdrift/kumiko-dev-server@0.280.0

## 0.4.9

### Patch Changes

- Updated dependencies [e55f357]
  - @cosmicdrift/kumiko-framework@0.279.0
  - @cosmicdrift/kumiko-bundled-features@0.279.0
  - @cosmicdrift/kumiko-dev-server@0.279.0

## 0.4.8

### Patch Changes

- Updated dependencies [17dcac1]
- Updated dependencies [17dcac1]
- Updated dependencies [3e1eb25]
- Updated dependencies [17dcac1]
- Updated dependencies [17dcac1]
  - @cosmicdrift/kumiko-bundled-features@0.278.0
  - @cosmicdrift/kumiko-framework@0.278.0
  - @cosmicdrift/kumiko-dev-server@0.278.0

## 0.4.7

### Patch Changes

- 1e185b5: Adds `@cosmicdrift/kumiko-guards`, a public single-repo port of the infra ts-morph security guards (`admin-api`, `direct-entity-writes`, `direct-fetch`, `escape-hatch-declared`, `no-direct-fs`, `open-to-all-reason`, `tenant-escalation`, `access-denied-test`) plus the shared guard-runner, scan-scope and per-repo security-baseline machinery. `@cosmicdrift/kumiko-repo-manifest` extracts the `kumiko.json` manifest schema and loader out of `@cosmicdrift/kumiko-cli` into its own package, since `kumiko-guards` needs it independently of the CLI. `@cosmicdrift/kumiko-cli` keeps its `./repo-manifest` subpath export unchanged, now re-exporting from the new package.
- Updated dependencies [411e80b]
- Updated dependencies [1e185b5]
  - @cosmicdrift/kumiko-framework@0.277.0
  - @cosmicdrift/kumiko-repo-manifest@0.1.0
  - @cosmicdrift/kumiko-bundled-features@0.277.0
  - @cosmicdrift/kumiko-dev-server@0.277.0

## 0.4.6

### Patch Changes

- Updated dependencies [e2312ee]
  - @cosmicdrift/kumiko-framework@0.276.0
  - @cosmicdrift/kumiko-bundled-features@0.276.0
  - @cosmicdrift/kumiko-dev-server@0.276.0

## 0.4.5

### Patch Changes

- Updated dependencies [2cb61dd]
- Updated dependencies [9d9a462]
  - @cosmicdrift/kumiko-framework@0.275.0
  - @cosmicdrift/kumiko-bundled-features@0.275.0
  - @cosmicdrift/kumiko-dev-server@0.275.0

## 0.4.4

### Patch Changes

- Updated dependencies [47070b6]
- Updated dependencies [282072a]
  - @cosmicdrift/kumiko-framework@0.274.0
  - @cosmicdrift/kumiko-bundled-features@0.274.0
  - @cosmicdrift/kumiko-dev-server@0.274.0

## 0.4.3

### Patch Changes

- Updated dependencies [e9d3944]
- Updated dependencies [01c9133]
  - @cosmicdrift/kumiko-framework@0.273.0
  - @cosmicdrift/kumiko-bundled-features@0.273.0
  - @cosmicdrift/kumiko-dev-server@0.273.0

## 0.4.2

### Patch Changes

- Updated dependencies [147fb82]
- Updated dependencies [6c55fa2]
- Updated dependencies [94812d3]
- Updated dependencies [7bf4309]
  - @cosmicdrift/kumiko-framework@0.272.0
  - @cosmicdrift/kumiko-bundled-features@0.272.0
  - @cosmicdrift/kumiko-dev-server@0.272.0

## 0.4.1

### Patch Changes

- Updated dependencies [94b9d44]
- Updated dependencies [c704c75]
- Updated dependencies [60ed7ed]
- Updated dependencies [c704c75]
- Updated dependencies [5f8be0d]
  - @cosmicdrift/kumiko-framework@0.271.0
  - @cosmicdrift/kumiko-bundled-features@0.271.0
  - @cosmicdrift/kumiko-dev-server@0.271.0

## 0.4.0

### Minor Changes

- 4a8dca4: Adds a `@cosmicdrift/kumiko-cli/repo-manifest` subpath exporting `repoManifestSchema`, `loadRepoManifest`, and `RepoManifestError` for reading a repo's `kumiko.json` layout manifest (fw#2856).

## 0.3.32

### Patch Changes

- Updated dependencies [dba0a60]
  - @cosmicdrift/kumiko-framework@0.270.0
  - @cosmicdrift/kumiko-bundled-features@0.270.0
  - @cosmicdrift/kumiko-dev-server@0.270.0

## 0.3.31

### Patch Changes

- Updated dependencies [3d58c23]
  - @cosmicdrift/kumiko-framework@0.269.2
  - @cosmicdrift/kumiko-bundled-features@0.269.2
  - @cosmicdrift/kumiko-dev-server@0.269.2

## 0.3.30

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.269.1
- @cosmicdrift/kumiko-dev-server@0.269.1
- @cosmicdrift/kumiko-framework@0.269.1

## 0.3.29

### Patch Changes

- Updated dependencies [ec9aaca]
- Updated dependencies [8412e09]
  - @cosmicdrift/kumiko-framework@0.269.0
  - @cosmicdrift/kumiko-bundled-features@0.269.0
  - @cosmicdrift/kumiko-dev-server@0.269.0

## 0.3.28

### Patch Changes

- Updated dependencies [b16457a]
  - @cosmicdrift/kumiko-framework@0.268.0
  - @cosmicdrift/kumiko-bundled-features@0.268.0
  - @cosmicdrift/kumiko-dev-server@0.268.0

## 0.3.27

### Patch Changes

- Updated dependencies [e87ab51]
  - @cosmicdrift/kumiko-framework@0.267.0
  - @cosmicdrift/kumiko-bundled-features@0.267.0
  - @cosmicdrift/kumiko-dev-server@0.267.0

## 0.3.26

### Patch Changes

- Updated dependencies [4d36b68]
  - @cosmicdrift/kumiko-framework@0.266.0
  - @cosmicdrift/kumiko-bundled-features@0.266.0
  - @cosmicdrift/kumiko-dev-server@0.266.0

## 0.3.25

### Patch Changes

- Updated dependencies [371a263]
  - @cosmicdrift/kumiko-framework@0.265.0
  - @cosmicdrift/kumiko-bundled-features@0.265.0
  - @cosmicdrift/kumiko-dev-server@0.265.0

## 0.3.24

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.264.1
- @cosmicdrift/kumiko-dev-server@0.264.1
- @cosmicdrift/kumiko-framework@0.264.1

## 0.3.23

### Patch Changes

- Updated dependencies [d0184f7]
  - @cosmicdrift/kumiko-framework@0.264.0
  - @cosmicdrift/kumiko-bundled-features@0.264.0
  - @cosmicdrift/kumiko-dev-server@0.264.0

## 0.3.22

### Patch Changes

- Updated dependencies [cd255ca]
- Updated dependencies [f6732fa]
  - @cosmicdrift/kumiko-framework@0.263.0
  - @cosmicdrift/kumiko-bundled-features@0.263.0
  - @cosmicdrift/kumiko-dev-server@0.263.0

## 0.3.21

### Patch Changes

- Updated dependencies [6fbede9]
  - @cosmicdrift/kumiko-framework@0.262.0
  - @cosmicdrift/kumiko-bundled-features@0.262.0
  - @cosmicdrift/kumiko-dev-server@0.262.0

## 0.3.20

### Patch Changes

- Updated dependencies [5139a3f]
  - @cosmicdrift/kumiko-framework@0.261.0
  - @cosmicdrift/kumiko-bundled-features@0.261.0
  - @cosmicdrift/kumiko-dev-server@0.261.0

## 0.3.19

### Patch Changes

- Updated dependencies [71b9c4b]
  - @cosmicdrift/kumiko-bundled-features@0.260.0
  - @cosmicdrift/kumiko-framework@0.260.0
  - @cosmicdrift/kumiko-dev-server@0.260.0

## 0.3.18

### Patch Changes

- Updated dependencies [20dc41a]
  - @cosmicdrift/kumiko-framework@0.259.0
  - @cosmicdrift/kumiko-bundled-features@0.259.0
  - @cosmicdrift/kumiko-dev-server@0.259.0

## 0.3.17

### Patch Changes

- Updated dependencies [b555e6c]
- Updated dependencies [3c6c428]
  - @cosmicdrift/kumiko-bundled-features@0.258.1
  - @cosmicdrift/kumiko-framework@0.258.1
  - @cosmicdrift/kumiko-dev-server@0.258.1

## 0.3.16

### Patch Changes

- Updated dependencies [f2e57b4]
- Updated dependencies [c1b53a3]
- Updated dependencies [27166cb]
  - @cosmicdrift/kumiko-framework@0.258.0
  - @cosmicdrift/kumiko-bundled-features@0.258.0
  - @cosmicdrift/kumiko-dev-server@0.258.0

## 0.3.15

### Patch Changes

- Updated dependencies [04794a7]
  - @cosmicdrift/kumiko-bundled-features@0.257.0
  - @cosmicdrift/kumiko-dev-server@0.257.0
  - @cosmicdrift/kumiko-framework@0.257.0

## 0.3.14

### Patch Changes

- Updated dependencies [586d707]
  - @cosmicdrift/kumiko-framework@0.256.0
  - @cosmicdrift/kumiko-bundled-features@0.256.0
  - @cosmicdrift/kumiko-dev-server@0.256.0

## 0.3.13

### Patch Changes

- Updated dependencies [2ec3f41]
  - @cosmicdrift/kumiko-bundled-features@0.255.2
  - @cosmicdrift/kumiko-dev-server@0.255.2
  - @cosmicdrift/kumiko-framework@0.255.2

## 0.3.12

### Patch Changes

- Updated dependencies [5b04527]
  - @cosmicdrift/kumiko-framework@0.255.1
  - @cosmicdrift/kumiko-bundled-features@0.255.1
  - @cosmicdrift/kumiko-dev-server@0.255.1

## 0.3.11

### Patch Changes

- Updated dependencies [88530a2]
- Updated dependencies [0374846]
- Updated dependencies [1212eeb]
- Updated dependencies [7003472]
  - @cosmicdrift/kumiko-framework@0.255.0
  - @cosmicdrift/kumiko-bundled-features@0.255.0
  - @cosmicdrift/kumiko-dev-server@0.255.0

## 0.3.10

### Patch Changes

- Updated dependencies [9b74bc9]
- Updated dependencies [a8f109b]
  - @cosmicdrift/kumiko-framework@0.254.0
  - @cosmicdrift/kumiko-bundled-features@0.254.0
  - @cosmicdrift/kumiko-dev-server@0.254.0

## 0.3.9

### Patch Changes

- Updated dependencies [e626ea3]
  - @cosmicdrift/kumiko-bundled-features@0.253.0
  - @cosmicdrift/kumiko-dev-server@0.253.0
  - @cosmicdrift/kumiko-framework@0.253.0

## 0.3.8

### Patch Changes

- @cosmicdrift/kumiko-bundled-features@0.252.1
- @cosmicdrift/kumiko-dev-server@0.252.1
- @cosmicdrift/kumiko-framework@0.252.1

## 0.3.7

### Patch Changes

- Updated dependencies [f0a494a]
  - @cosmicdrift/kumiko-bundled-features@0.252.0
  - @cosmicdrift/kumiko-dev-server@0.252.0
  - @cosmicdrift/kumiko-framework@0.252.0

## 0.3.6

### Patch Changes

- Updated dependencies [55691fd]
- Updated dependencies [28ad1f3]
  - @cosmicdrift/kumiko-framework@0.251.0
  - @cosmicdrift/kumiko-bundled-features@0.251.0
  - @cosmicdrift/kumiko-dev-server@0.251.0

## 0.3.5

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
  - @cosmicdrift/kumiko-dev-server@0.250.0

## 0.3.4

### Patch Changes

- Updated dependencies [812795d]
- Updated dependencies [f268c17]
- Updated dependencies [14fb8a2]
  - @cosmicdrift/kumiko-framework@0.249.0
  - @cosmicdrift/kumiko-bundled-features@0.249.0
  - @cosmicdrift/kumiko-dev-server@0.249.0

## 0.3.3

### Patch Changes

- Updated dependencies [109ff0d]
  - @cosmicdrift/kumiko-framework@0.248.0
  - @cosmicdrift/kumiko-bundled-features@0.248.0
  - @cosmicdrift/kumiko-dev-server@0.248.0

## 0.3.2

### Patch Changes

- Updated dependencies [25cbdd2]
- Updated dependencies [f9f5608]
  - @cosmicdrift/kumiko-framework@0.247.0
  - @cosmicdrift/kumiko-bundled-features@0.247.0
  - @cosmicdrift/kumiko-dev-server@0.247.0

## 0.3.1

### Patch Changes

- Updated dependencies [b4d5b20]
- Updated dependencies [f2c9178]
- Updated dependencies [137191d]
  - @cosmicdrift/kumiko-framework@0.246.0
  - @cosmicdrift/kumiko-bundled-features@0.246.0
  - @cosmicdrift/kumiko-dev-server@0.246.0

## 0.3.0

### Minor Changes

- 63454f4: Ship the app-facing `agent`, `project` and `consumer` commands in the published `kumiko` binary. They previously existed only in the framework repo's private root package, so app repos installing `@cosmicdrift/kumiko-cli` got the scaffolding-only CLI under the same binary name (#2707).

  Also fixes `kumiko project list` and `kumiko project status` crashing on the projection timestamps — they are `Temporal.Instant`, which has no `toISOString()`.

### Patch Changes

- Updated dependencies [3359dae]
- Updated dependencies [d669ad6]
  - @cosmicdrift/kumiko-framework@0.245.0
  - @cosmicdrift/kumiko-bundled-features@0.245.0
  - @cosmicdrift/kumiko-dev-server@0.245.0

## 0.2.368

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.244.0

## 0.2.367

### Patch Changes

- Updated dependencies [8c7b961]
  - @cosmicdrift/kumiko-dev-server@0.243.4

## 0.2.366

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.243.3

## 0.2.365

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.243.2

## 0.2.364

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.243.1

## 0.2.363

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.243.0

## 0.2.362

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.242.0

## 0.2.361

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.241.0

## 0.2.360

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.240.0

## 0.2.359

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.239.0

## 0.2.358

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.238.0

## 0.2.357

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.237.2

## 0.2.356

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.237.1

## 0.2.355

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.237.0

## 0.2.354

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.236.1

## 0.2.353

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.236.0

## 0.2.352

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.235.4

## 0.2.351

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.235.3

## 0.2.350

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.235.2

## 0.2.349

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.235.1

## 0.2.348

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.235.0

## 0.2.347

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.234.0

## 0.2.346

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.233.0

## 0.2.345

### Patch Changes

- Updated dependencies [5dd1cc1]
  - @cosmicdrift/kumiko-dev-server@0.232.0

## 0.2.344

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.231.0

## 0.2.343

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.230.0

## 0.2.342

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.229.1

## 0.2.341

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.229.0

## 0.2.340

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.228.0

## 0.2.339

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.227.0

## 0.2.338

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.226.0

## 0.2.337

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.225.0

## 0.2.336

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.224.2

## 0.2.335

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.224.1

## 0.2.334

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.224.0

## 0.2.333

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.223.0

## 0.2.332

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.222.0

## 0.2.331

### Patch Changes

- Updated dependencies [1656ff9]
- Updated dependencies [1656ff9]
- Updated dependencies [fab31bf]
  - @cosmicdrift/kumiko-dev-server@0.221.0

## 0.2.330

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.220.1

## 0.2.329

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.220.0

## 0.2.328

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.219.0

## 0.2.327

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.218.0

## 0.2.326

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.217.0

## 0.2.325

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.216.0

## 0.2.324

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.215.7

## 0.2.323

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.215.6

## 0.2.322

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.215.5

## 0.2.321

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.215.4

## 0.2.320

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.215.3

## 0.2.319

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.215.2

## 0.2.318

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.215.1

## 0.2.317

### Patch Changes

- Updated dependencies [54fa88c]
- Updated dependencies [7a7f6a9]
  - @cosmicdrift/kumiko-dev-server@0.215.0

## 0.2.316

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.214.0

## 0.2.315

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.213.0

## 0.2.314

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.212.0

## 0.2.313

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.211.0

## 0.2.312

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.210.0

## 0.2.311

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.209.1

## 0.2.310

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.209.0

## 0.2.309

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.208.3

## 0.2.308

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.208.2

## 0.2.307

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.208.1

## 0.2.306

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.208.0

## 0.2.305

### Patch Changes

- Updated dependencies [dec6fd7]
  - @cosmicdrift/kumiko-dev-server@0.207.0

## 0.2.304

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.206.0

## 0.2.303

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.205.0

## 0.2.302

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.204.1

## 0.2.301

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.204.0

## 0.2.300

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.203.0

## 0.2.299

### Patch Changes

- Updated dependencies [e91d4cb]
  - @cosmicdrift/kumiko-dev-server@0.202.0

## 0.2.298

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.201.0

## 0.2.297

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.200.1

## 0.2.296

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.200.0

## 0.2.295

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.199.2

## 0.2.294

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.199.1

## 0.2.293

### Patch Changes

- Updated dependencies [df2db70]
  - @cosmicdrift/kumiko-dev-server@0.199.0

## 0.2.292

### Patch Changes

- Updated dependencies [80d03ba]
  - @cosmicdrift/kumiko-dev-server@0.198.0

## 0.2.291

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.197.1

## 0.2.290

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.197.0

## 0.2.289

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.196.1

## 0.2.288

### Patch Changes

- Updated dependencies [af7686d]
  - @cosmicdrift/kumiko-dev-server@0.196.0

## 0.2.287

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.195.0

## 0.2.286

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.194.0

## 0.2.285

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.193.1

## 0.2.284

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.193.0

## 0.2.283

### Patch Changes

- Updated dependencies [58505c6]
  - @cosmicdrift/kumiko-dev-server@0.192.0

## 0.2.282

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.191.0

## 0.2.281

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.190.0

## 0.2.280

### Patch Changes

- Updated dependencies [cac0d04]
  - @cosmicdrift/kumiko-dev-server@0.189.0

## 0.2.279

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.188.0

## 0.2.278

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.187.0

## 0.2.277

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.186.3

## 0.2.276

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.186.2

## 0.2.275

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.186.1

## 0.2.274

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.186.0

## 0.2.273

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.185.0

## 0.2.272

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.184.0

## 0.2.271

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.183.2

## 0.2.270

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.183.1

## 0.2.269

### Patch Changes

- Updated dependencies [4fecbb5]
  - @cosmicdrift/kumiko-dev-server@0.183.0

## 0.2.268

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.182.1

## 0.2.267

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.182.0

## 0.2.266

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.181.0

## 0.2.265

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.180.0

## 0.2.264

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.179.0

## 0.2.263

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.178.1

## 0.2.262

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.178.0

## 0.2.261

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.177.0

## 0.2.260

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.176.2

## 0.2.259

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.176.1

## 0.2.258

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.176.0

## 0.2.257

### Patch Changes

- Updated dependencies [bc1377e]
  - @cosmicdrift/kumiko-dev-server@0.175.0

## 0.2.256

### Patch Changes

- f5da76a: PR-review fix batch (careful-tier findings):

  - `stock-cap-guard`'s `checkStockCap` no longer lets a caller-supplied `where.tenantId` override the real tenant scope (spread order fix).
  - `defineCreateWithTenantDefaults` now validates `localeField` against the entity at define-time, matching the existing `currencyFields` check.
  - `resolveMfaTokenSecrets` treats an empty-string override the same as `undefined` — falls back to derivation instead of signing MFA tokens with an empty HMAC key.
  - `buildUpdateSchema` (schema-builder): a `""` submission for a `select` field with a default now maps to that default, not `null` — matches the insert path's "a field with a default is never unset" invariant, on both optional and required selects.
  - `kumiko upgrade`'s enterprise-package changelog discovery is detected by `changes.json` presence, not an `"ai-"` name-prefix heuristic that silently dropped differently-named or renamed packages.
  - **Deletion-request magic link** (`user-data-rights`): the verify token now goes in the URL fragment (`#token=`) instead of a query param, so it never lands in proxy/access logs — same convention as the export-download link.
  - `InfinityList` (renderer-web) discards a response whose request was superseded by a newer one (request-sequence guard) — a slow response for an old search term can no longer overwrite a faster response for a newer one.
  - `END_LABEL_MIN_ROWS` (renderer-web `DataTable`/`InfiniteSentinel`) aligned to the framework's default `pageSize` (50, was 20) so the "end of list" marker's default-case threshold matches reality; per-screen custom `pageSize` still isn't threaded down to this component (follow-up).

- Updated dependencies [50b7d0c]
  - @cosmicdrift/kumiko-dev-server@0.174.1

## 0.2.255

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.174.0

## 0.2.254

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.173.1

## 0.2.253

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.173.0

## 0.2.252

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.172.0

## 0.2.251

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.171.2

## 0.2.250

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.171.1

## 0.2.249

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.171.0

## 0.2.248

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.170.0

## 0.2.247

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.169.0

## 0.2.246

### Patch Changes

- Updated dependencies [fecbfe3]
  - @cosmicdrift/kumiko-dev-server@0.168.0

## 0.2.245

### Patch Changes

- Updated dependencies [49eb6df]
  - @cosmicdrift/kumiko-dev-server@0.167.1

## 0.2.244

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.167.0

## 0.2.243

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.166.0

## 0.2.242

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.165.4

## 0.2.241

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.165.3

## 0.2.240

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.165.2

## 0.2.239

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.165.1

## 0.2.238

### Patch Changes

- @cosmicdrift/kumiko-dev-server@2.0.0

## 0.2.237

### Patch Changes

- @cosmicdrift/kumiko-dev-server@1.0.0

## 0.2.236

### Patch Changes

- Updated dependencies [cf56745]
  - @cosmicdrift/kumiko-dev-server@0.165.0

## 0.2.235

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.164.0

## 0.2.234

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.163.3

## 0.2.233

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.163.2

## 0.2.232

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.163.1

## 0.2.231

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.163.0

## 0.2.230

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.162.0

## 0.2.229

### Patch Changes

- Updated dependencies [c7ac572]
- Updated dependencies [5eb3aa4]
  - @cosmicdrift/kumiko-dev-server@0.161.0

## 0.2.228

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.160.0

## 0.2.227

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.159.1

## 0.2.226

### Patch Changes

- @cosmicdrift/kumiko-dev-server@1.0.0

## 0.2.225

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.158.2

## 0.2.224

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.158.1

## 0.2.223

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.158.0

## 0.2.222

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.157.3

## 0.2.221

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.157.2

## 0.2.220

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.157.1

## 0.2.219

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.157.0

## 0.2.218

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.156.3

## 0.2.217

### Patch Changes

- Updated dependencies [f0a76da]
  - @cosmicdrift/kumiko-dev-server@0.156.2

## 0.2.216

### Patch Changes

- Updated dependencies [9ec4841]
  - @cosmicdrift/kumiko-dev-server@0.156.1

## 0.2.215

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.156.0

## 0.2.214

### Patch Changes

- Updated dependencies [36e30da]
  - @cosmicdrift/kumiko-dev-server@0.155.1

## 0.2.213

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.155.0

## 0.2.212

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.154.2

## 0.2.211

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.154.1

## 0.2.210

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.154.0

## 0.2.209

### Patch Changes

- Updated dependencies [caed246]
  - @cosmicdrift/kumiko-dev-server@0.153.0

## 0.2.208

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.152.0

## 0.2.207

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.151.1

## 0.2.206

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.151.0

## 0.2.205

### Patch Changes

- Updated dependencies [0e4cec9]
  - @cosmicdrift/kumiko-dev-server@0.150.0

## 0.2.204

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.149.2

## 0.2.203

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.149.1

## 0.2.202

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.149.0

## 0.2.201

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.148.0

## 0.2.200

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.147.3

## 0.2.199

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.147.2

## 0.2.198

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.147.1

## 0.2.197

### Patch Changes

- Updated dependencies [bdc5e27]
  - @cosmicdrift/kumiko-dev-server@0.147.0

## 0.2.196

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.146.4

## 0.2.195

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.146.3

## 0.2.194

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.146.2

## 0.2.193

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.146.1

## 0.2.192

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.146.0

## 0.2.191

### Patch Changes

- Updated dependencies [8367193]
  - @cosmicdrift/kumiko-dev-server@0.145.1

## 0.2.190

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.145.0

## 0.2.189

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.144.0

## 0.2.188

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.143.1

## 0.2.187

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.143.0

## 0.2.186

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.142.0

## 0.2.185

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.141.0

## 0.2.184

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.140.0

## 0.2.183

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.139.0

## 0.2.182

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.138.0

## 0.2.181

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.137.0

## 0.2.180

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.136.1

## 0.2.179

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.136.0

## 0.2.178

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.135.0

## 0.2.177

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.134.0

## 0.2.176

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.133.0

## 0.2.175

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.132.0

## 0.2.174

### Patch Changes

- Updated dependencies [ce77f02]
  - @cosmicdrift/kumiko-dev-server@0.131.0

## 0.2.173

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.130.2

## 0.2.172

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.130.1

## 0.2.171

### Patch Changes

- Updated dependencies [bb715dd]
  - @cosmicdrift/kumiko-dev-server@0.130.0

## 0.2.170

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.129.0

## 0.2.169

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.128.0

## 0.2.168

### Patch Changes

- Updated dependencies [f5d37a1]
  - @cosmicdrift/kumiko-dev-server@0.127.0

## 0.2.167

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.126.0

## 0.2.166

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.125.2

## 0.2.165

### Patch Changes

- Updated dependencies [8b21e66]
  - @cosmicdrift/kumiko-dev-server@0.125.1

## 0.2.164

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.125.0

## 0.2.163

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.124.0

## 0.2.162

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.123.3

## 0.2.161

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.123.2

## 0.2.160

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.123.1

## 0.2.159

### Patch Changes

- Updated dependencies [b0e70a7]
  - @cosmicdrift/kumiko-dev-server@0.123.0

## 0.2.158

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.122.5

## 0.2.157

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.122.4

## 0.2.156

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.122.3

## 0.2.155

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.122.2

## 0.2.154

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.122.1

## 0.2.153

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.122.0

## 0.2.152

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.121.1

## 0.2.151

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.121.0

## 0.2.150

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.120.0

## 0.2.149

### Patch Changes

- Updated dependencies [b01a4d2]
- Updated dependencies [6ffb71e]
  - @cosmicdrift/kumiko-dev-server@0.119.0

## 0.2.148

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.118.0

## 0.2.147

### Patch Changes

- Updated dependencies [e5bae38]
  - @cosmicdrift/kumiko-dev-server@0.117.0

## 0.2.146

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.116.1

## 0.2.145

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.116.0

## 0.2.144

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.115.1

## 0.2.143

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.115.0

## 0.2.142

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.114.0

## 0.2.141

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.113.1

## 0.2.140

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.113.0

## 0.2.139

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.112.1

## 0.2.138

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.112.0

## 0.2.137

### Patch Changes

- Updated dependencies [340acef]
  - @cosmicdrift/kumiko-dev-server@0.111.0

## 0.2.136

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.110.0

## 0.2.135

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.109.0

## 0.2.134

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.108.0

## 0.2.133

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.107.0

## 0.2.132

### Patch Changes

- Updated dependencies [d6fbd00]
  - @cosmicdrift/kumiko-dev-server@0.106.0

## 0.2.131

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.105.2

## 0.2.130

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.105.1

## 0.2.129

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.105.0

## 0.2.128

### Patch Changes

- Updated dependencies [a3c973e]
  - @cosmicdrift/kumiko-dev-server@0.104.0

## 0.2.127

### Patch Changes

- Updated dependencies [961d0bb]
  - @cosmicdrift/kumiko-dev-server@0.103.0

## 0.2.126

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.102.2

## 0.2.125

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.102.1

## 0.2.124

### Patch Changes

- Updated dependencies [0b90d0a]
  - @cosmicdrift/kumiko-dev-server@0.102.0

## 0.2.123

### Patch Changes

- Updated dependencies [a32f591]
- Updated dependencies [ab82597]
- Updated dependencies [a9f5b75]
  - @cosmicdrift/kumiko-dev-server@0.101.0

## 0.2.122

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.100.0

## 0.2.121

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.99.0

## 0.2.120

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.98.0

## 0.2.119

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.97.1

## 0.2.118

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.97.0

## 0.2.117

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.96.0

## 0.2.116

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.95.0

## 0.2.115

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.94.0

## 0.2.114

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.93.0

## 0.2.113

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.92.0

## 0.2.112

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.91.0

## 0.2.111

### Patch Changes

- Updated dependencies [9a90672]
  - @cosmicdrift/kumiko-dev-server@0.90.3

## 0.2.110

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.90.2

## 0.2.109

### Patch Changes

- Updated dependencies [04ec020]
  - @cosmicdrift/kumiko-dev-server@0.90.1

## 0.2.108

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.90.0

## 0.2.107

### Patch Changes

- Updated dependencies [ca33c52]
  - @cosmicdrift/kumiko-dev-server@0.89.0

## 0.2.106

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.88.0

## 0.2.105

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.87.3

## 0.2.104

### Patch Changes

- Updated dependencies [b04ca86]
  - @cosmicdrift/kumiko-dev-server@0.87.2

## 0.2.103

### Patch Changes

- Updated dependencies [cb2abcd]
  - @cosmicdrift/kumiko-dev-server@0.87.1

## 0.2.102

### Patch Changes

- Updated dependencies [c0cbfb5]
  - @cosmicdrift/kumiko-dev-server@0.87.0

## 0.2.101

### Patch Changes

- Updated dependencies [e9feadd]
  - @cosmicdrift/kumiko-dev-server@0.86.0

## 0.2.100

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.85.0

## 0.2.99

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.84.0

## 0.2.98

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.83.0

## 0.2.97

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.82.0

## 0.2.96

### Patch Changes

- Updated dependencies [9a798c5]
  - @cosmicdrift/kumiko-dev-server@0.81.1

## 0.2.95

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.81.0

## 0.2.94

### Patch Changes

- Updated dependencies [7e7e078]
  - @cosmicdrift/kumiko-dev-server@0.80.0

## 0.2.93

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.79.3

## 0.2.92

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.79.2

## 0.2.91

### Patch Changes

- Updated dependencies [4feba2b]
  - @cosmicdrift/kumiko-dev-server@0.79.1

## 0.2.90

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.79.0

## 0.2.89

### Patch Changes

- Updated dependencies [7d27b06]
  - @cosmicdrift/kumiko-dev-server@0.78.0

## 0.2.88

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.77.1

## 0.2.87

### Patch Changes

- Updated dependencies [452656c]
  - @cosmicdrift/kumiko-dev-server@0.77.0

## 0.2.86

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.76.1

## 0.2.85

### Patch Changes

- Updated dependencies [e7c164d]
  - @cosmicdrift/kumiko-dev-server@0.76.0

## 0.2.84

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.75.0

## 0.2.83

### Patch Changes

- Updated dependencies [6775bf9]
  - @cosmicdrift/kumiko-dev-server@0.74.0

## 0.2.82

### Patch Changes

- Updated dependencies [4a39cec]
  - @cosmicdrift/kumiko-dev-server@0.73.0

## 0.2.81

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.72.0

## 0.2.80

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.71.0

## 0.2.79

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.70.0

## 0.2.78

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.69.0

## 0.2.77

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.68.0

## 0.2.76

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.67.1

## 0.2.75

### Patch Changes

- Updated dependencies [d732bde]
  - @cosmicdrift/kumiko-dev-server@0.67.0

## 0.2.74

### Patch Changes

- Updated dependencies [7eacfcb]
  - @cosmicdrift/kumiko-dev-server@0.66.0

## 0.2.73

### Patch Changes

- Updated dependencies [dcdfe3f]
  - @cosmicdrift/kumiko-dev-server@0.65.0

## 0.2.72

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.64.0

## 0.2.71

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.63.0

## 0.2.70

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.62.0

## 0.2.69

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.61.0

## 0.2.68

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.60.4

## 0.2.67

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.60.3

## 0.2.66

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.60.2

## 0.2.65

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.60.1

## 0.2.64

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.60.0

## 0.2.63

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.59.2

## 0.2.62

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.59.1

## 0.2.61

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.59.0

## 0.2.60

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.58.0

## 0.2.59

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.57.2

## 0.2.58

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.57.1

## 0.2.57

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.57.0

## 0.2.56

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.56.1

## 0.2.55

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.56.0

## 0.2.54

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.55.1

## 0.2.53

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.55.0

## 0.2.52

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.54.0

## 0.2.51

### Patch Changes

- Updated dependencies [effc862]
  - @cosmicdrift/kumiko-dev-server@0.53.0

## 0.2.50

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.52.0

## 0.2.49

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.51.0

## 0.2.48

### Patch Changes

- Updated dependencies [0d92100]
  - @cosmicdrift/kumiko-dev-server@0.50.0

## 0.2.47

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.49.0

## 0.2.46

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.48.1

## 0.2.45

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.48.0

## 0.2.44

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.47.0

## 0.2.43

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.46.0

## 0.2.42

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.45.1

## 0.2.41

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.45.0

## 0.2.40

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.44.0

## 0.2.39

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.43.0

## 0.2.38

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.42.0

## 0.2.37

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.41.1

## 0.2.36

### Patch Changes

- Updated dependencies [3f2d6ee]
  - @cosmicdrift/kumiko-dev-server@0.41.0

## 0.2.35

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.40.1

## 0.2.34

### Patch Changes

- Updated dependencies [64a51ac]
  - @cosmicdrift/kumiko-dev-server@0.40.0

## 0.2.33

### Patch Changes

- Updated dependencies [34cb1f7]
  - @cosmicdrift/kumiko-dev-server@0.39.0

## 0.2.32

### Patch Changes

- Updated dependencies [0f093f1]
- Updated dependencies [ffcce8a]
  - @cosmicdrift/kumiko-dev-server@0.38.0

## 0.2.31

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.37.0

## 0.2.30

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.36.0

## 0.2.29

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.35.0

## 0.2.28

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.34.2

## 0.2.27

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.34.1

## 0.2.26

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.34.0

## 0.2.25

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.33.0

## 0.2.24

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.32.1

## 0.2.23

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.32.0

## 0.2.22

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.31.1

## 0.2.21

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.31.0

## 0.2.20

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.30.0

## 0.2.19

### Patch Changes

- Updated dependencies [581b5e9]
  - @cosmicdrift/kumiko-dev-server@0.29.0

## 0.2.18

### Patch Changes

- Updated dependencies [743db9b]
  - @cosmicdrift/kumiko-dev-server@0.28.0

## 0.2.17

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.27.0

## 0.2.16

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.26.0

## 0.2.15

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.25.0

## 0.2.14

### Patch Changes

- Updated dependencies [35d5833]
- Updated dependencies [52cd396]
  - @cosmicdrift/kumiko-dev-server@0.24.1

## 0.2.13

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.24.0

## 0.2.12

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.23.1

## 0.2.11

### Patch Changes

- Updated dependencies [e27b7b7]
  - @cosmicdrift/kumiko-dev-server@0.23.0

## 0.2.10

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.22.0

## 0.2.9

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.21.1

## 0.2.8

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.21.0

## 0.2.7

### Patch Changes

- Updated dependencies [6777250]
  - @cosmicdrift/kumiko-dev-server@0.20.0

## 0.2.6

### Patch Changes

- Updated dependencies [a146fc4]
  - @cosmicdrift/kumiko-dev-server@0.19.1

## 0.2.5

### Patch Changes

- Updated dependencies [2c84510]
  - @cosmicdrift/kumiko-dev-server@0.19.0

## 0.2.4

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.18.0

## 0.2.3

### Patch Changes

- Updated dependencies [239e9dc]
  - @cosmicdrift/kumiko-dev-server@0.17.0

## 0.2.2

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.16.0

## 0.2.1

### Patch Changes

- @cosmicdrift/kumiko-dev-server@0.15.0

## 0.2.0

### Minor Changes

- b8e1d48: New package `@cosmicdrift/kumiko-cli` — provides `kumiko` bin for
  `bunx @cosmicdrift/kumiko-cli new app <name>` and `add feature <name>`.
  Fixes the walkthrough's broken `bunx @cosmicdrift/kumiko-framework`
  promise (bin-name ≠ pkg-name). Delegates to scaffoldApp +
  scaffoldAppFeature from `@cosmicdrift/kumiko-dev-server`.

### Patch Changes

- Updated dependencies [b8e1d48]
- Updated dependencies [ce23d48]
  - @cosmicdrift/kumiko-dev-server@0.14.0
