---
"@cosmicdrift/kumiko-bundled-features": patch
"@cosmicdrift/kumiko-renderer": patch
"@cosmicdrift/kumiko-locale-de": patch
"@cosmicdrift/kumiko-cli": patch
"@cosmicdrift/kumiko-framework": patch
"@cosmicdrift/kumiko-locale-es": patch
"@cosmicdrift/kumiko-locale-fr": patch
"@cosmicdrift/kumiko-locale-it": patch
"create-kumiko-app": patch
---

handbook-knowledge gets a guides screen for people: search over the task pages, areas, guides that fit the last page, and a reading view per guide with "Start with AI". `HandbookHelpAction` is a header button that opens the guides for the page on screen in a side panel. helpdesk lists a signed-in user's own requests with status and the latest answer (`helpdesk:screen:my-requests`), and a report takes the page it came from. The renderer exports `useActiveScreenId`, `useLastWorkScreenId` and `useWorkspaceIdForScreen`. `renderSafeMarkdown` takes optional `gfm` and `rewriteHref`.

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
