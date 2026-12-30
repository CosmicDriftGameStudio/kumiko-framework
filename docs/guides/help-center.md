---
status: reference
verified: 2026-12-12
evidence: "packages/bundled-features/src/handbook-knowledge/feature.ts, constants.ts, web/constants.ts, web/index.ts, web/help-panel.tsx, web/guides-navigation.ts, handlers/catalog.query.ts, handlers/page-html.query.ts; packages/bundled-features/src/helpdesk/screens.ts, web/constants.ts, handlers/my-requests.query.ts, payloads.ts; packages/cli/src/handbuch/knowledge.ts; packages/renderer/src/web/layout/workspace-shell.tsx; packages/renderer/src/web/index.ts; samples/apps/use-all-bundled (run-config.ts, client.tsx); packages/bundled-features/src/handbook-knowledge/web/guides-model.ts; kumiko-framework#4473"
---

# Help center

The help center gives the people who use your app three ways to get help without leaving it: a guides screen with search, a side panel with the guides for the page they are on, and a list of the requests they sent to support. It is built from two bundled features, `handbook-knowledge` and `helpdesk`, and from the handbook your app already ships.

The same handbook data also feeds the AI assistant. This guide covers the part for people. For the AI tools (`list-pages`, `read-page`) see the README of `packages/bundled-features/src/handbook-knowledge`.

## What you need

- A handbook built with `kumiko handbuch`. Task pages (`kind: "process"`) answer "how do I ...", screen pages (`kind: "screen"`) describe one screen. `kumiko handbuch knowledge handbuch.json --out src/handbook-knowledge.json` writes the JSON the feature reads (`packages/cli/src/handbuch/knowledge.ts`).
- Optional: the `helpdesk` feature, for the report form and the list of own requests.

## Mount the feature on the server

```ts illustration source="samples/recipes/handbook-knowledge/src/feature.ts#mount"
export const handbookKnowledgeFeature = createHandbookKnowledgeFeature({
  pages: handbook, // the JSON from `kumiko handbuch knowledge`
  access: { roles: ["User"] }, // gates the AI tools
  readerAccess: { roles: ["User", "Reader"] }, // gates catalog, page HTML and the guides screen
  publicPath: "/handbuch", // links of the public handbook
  exampleSearches: ["handbook.example.add-tenant"], // i18n keys, you write the texts
  reportScreen: HelpdeskScreens.report, // enables the report buttons
});
```

- `readerAccess` is optional and defaults to `access`. The full sample is `samples/recipes/handbook-knowledge`, where a `Reader` sees the guides but not the AI tools.
- `exampleSearches` are translation keys of the chips under the search field.
- `reportScreen` is the screen that takes a report. Without it, the report buttons stay hidden.
- `publicPath` is optional and sets the links of the public handbook (`<publicPath>/<page id>`).

The feature adds two queries for the screens, `handbook-knowledge:query:catalog` (no body, no payload) and `handbook-knowledge:query:page-html` (payload `{ id }`, answers sanitized HTML). They are not agent tools.

## Guides screen

The feature registers the screen `handbook-knowledge:screen:guides`, also exported as `HandbookKnowledgeScreens.guides`. It is `dormant`, so your app puts it into a nav entry, usually in a help workspace.

The screen shows:

- A search over the task pages. It looks at the title and the questions of each guide and keeps every guide with at least one matching word, best match first, then by title. Words under 3 letters count only when the query has no longer word. A word that matches more than a fifth of the guides counts only when no rarer word of the query matches anything.
- The example searches as chips.
- The guides that fit the last page the user worked on.
- All guides, grouped by the areas of your nav. A guide goes to the first area that holds one of its screens. A guide whose screens have no nav entry of their own, such as detail screens, goes to the area with the most nav entries of the same feature. Only a guide that fits neither goes to "Other".
- A reading view per guide, opened with the search parameter `page=<guide id>`. It shows the guide as sanitized HTML rendered from the Markdown, including GitHub tables and task lists. If the page names a `start` handler that the user may dispatch, the view offers "Start with AI".

Screen pages choose the order of their guides with `prozesse` in the frontmatter. The catalog carries it as `processes`, with ids such as `prozess-mahnung`.

The client needs the plugin, which mounts the screen component:

```ts illustration
import { handbookKnowledgeClient } from "@cosmicdrift/kumiko-bundled-features/handbook-knowledge/web";

createKumikoApp({ clientFeatures: [handbookKnowledgeClient()] });
```

## Help for this page

`HandbookHelpAction` is a header button. A click opens a side panel, 380 px wide, with the guides for the screen the user has open. The work underneath stays open. Put it into the `topbarActions` of the shell:

```tsx illustration
<WorkspaceShell
  topbarActions={
    <>
      <HandbookHelpAction reportScreen={HelpdeskScreens.report} />
      <DefaultTopbarActions />
    </>
  }
/>
```

`reportScreen` is optional. When set, the panel can open the report form with the search parameter `page` (see "My requests" for its value). The component is exported from `@cosmicdrift/kumiko-bundled-features/handbook-knowledge/web`. The renderer exports the hooks it uses, `useActiveScreenId`, `useLastWorkScreenId` and `useWorkspaceIdForScreen`, for your own help components.

## My requests

`helpdesk:screen:my-requests` (`HelpdeskScreens.myRequests`) lists the requests of the signed-in user with status and the latest answer. It is `dormant`, so you add a nav entry. The backing query `helpdesk:query:my-requests` is open to every signed-in user and returns only the caller's own requests. The answer text comes without author or delivery data. No column and no migration were added.

The report form `helpdesk:screen:report` prefills the field `page` from the search parameter `?page=` and shows it read-only. The help panel sends the title of the handbook page of the active screen, or the screen id when that screen has no handbook page.

## Check it

`samples/apps/use-all-bundled` mounts the `handbook-knowledge` and `helpdesk` features and `handbookKnowledgeClient()` (`src/run-config.ts`, `src/app/client.tsx`). It has no nav entries for the guides or my-requests screens, no `HandbookHelpAction` and no `reportScreen`, so use it only as a wiring reference for mounting. Its handbook has one page.
