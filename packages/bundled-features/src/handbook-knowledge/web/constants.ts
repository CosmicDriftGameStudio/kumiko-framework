// Pure string constants, safe for browser code (see helpdesk/web/constants.ts).
export const HANDBOOK_KNOWLEDGE_FEATURE = "handbook-knowledge";

export const HandbookKnowledgeQueries = {
  listPages: `${HANDBOOK_KNOWLEDGE_FEATURE}:query:list-pages`,
  readPage: `${HANDBOOK_KNOWLEDGE_FEATURE}:query:read-page`,
} as const;

export const HANDBOOK_KNOWLEDGE_CATALOG_QUERY = `${HANDBOOK_KNOWLEDGE_FEATURE}:query:catalog`;
export const HANDBOOK_KNOWLEDGE_PAGE_HTML_QUERY = `${HANDBOOK_KNOWLEDGE_FEATURE}:query:page-html`;

export const HANDBOOK_GUIDES_SCREEN_ID = "guides";

export const HandbookKnowledgeScreens = {
  guides: `${HANDBOOK_KNOWLEDGE_FEATURE}:screen:${HANDBOOK_GUIDES_SCREEN_ID}`,
} as const;

export const HANDBOOK_LINK_PREFIX = "#handbook:";
