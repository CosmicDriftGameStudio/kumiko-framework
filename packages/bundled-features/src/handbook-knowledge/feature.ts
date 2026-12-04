import {
  type AccessRule,
  defineFeature,
  type FeatureDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import { HANDBOOK_KNOWLEDGE_FEATURE } from "./constants.ts";
import { createHandbookIndex } from "./handbook-index.ts";
import { createCatalogQuery } from "./handlers/catalog.query.ts";
import { createListPagesQuery } from "./handlers/list-pages.query.ts";
import { createPageHtmlQuery } from "./handlers/page-html.query.ts";
import { createReadPageQuery } from "./handlers/read-page.query.ts";
import { createGuidesScreen } from "./screens.ts";
import { GUIDES_I18N, HELP_PANEL_I18N } from "./web/i18n.ts";

export type HandbookKnowledgeOptions = {
  /** The JSON written by `kumiko handbuch knowledge`; validated once at boot. */
  pages: unknown;
  access: AccessRule;
  /** Who may read the catalog, the page HTML and open the guides screen; defaults to `access`, which also gates the AI tools. */
  readerAccess?: AccessRule;
  /** Where the public handbook lives (e.g. "/handbuch"); page links are `<publicPath>/<id>`, with or without a trailing slash. */
  publicPath?: string;
  /** i18n keys of example searches shown as chips under the guides search; the app supplies the texts. */
  exampleSearches?: readonly string[];
  /** Screen that takes a bug report; it receives the guide as search param `page`. Without it the report buttons are hidden. */
  reportScreen?: string;
};

export function createHandbookKnowledgeFeature(
  options: HandbookKnowledgeOptions,
): FeatureDefinition {
  const index = createHandbookIndex(options.pages);
  const readerAccess = options.readerAccess ?? options.access;
  return defineFeature(HANDBOOK_KNOWLEDGE_FEATURE, (r) => {
    r.describe(
      "Gives the AI agent the app's handbook as two read-only query tools: `list-pages` returns the catalog of task and screen pages with the questions each answers, `read-page` returns one page in the caller's language with a fallback to the default language and a fixed length cap. For people it adds a `guides` screen (search, areas, reading view with an AI start button) backed by `catalog` and `page-html`, which are not agent tools. The pages come from a build-time JSON (`kumiko handbuch knowledge`), so no table, projection or search index is involved and the handbook text stays public content.",
    );
    r.uiHints({
      displayLabel: "Handbook Knowledge",
      category: "ai",
      recommended: false,
    });
    r.queryHandler(createListPagesQuery(index, options.access));
    r.queryHandler(createReadPageQuery(index, options.access, options.publicPath));
    r.queryHandler(
      createCatalogQuery(index, readerAccess, {
        exampleSearches: options.exampleSearches ?? [],
        ...(options.reportScreen !== undefined && { reportScreen: options.reportScreen }),
      }),
    );
    r.queryHandler(createPageHtmlQuery(index, readerAccess));
    r.screen(createGuidesScreen(readerAccess));
    r.translations({ keys: GUIDES_I18N });
    r.translations({ keys: HELP_PANEL_I18N });
  });
}
