import { HANDBOOK_LINK_PREFIX } from "./constants.ts";
import type { HandbookPage } from "./handbook-index.ts";

const EXTERNAL_HREF = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;
const SCREEN_LINK = /^(?:\.\.\/)?masken\/([^/]+)\.md$/;
const PROCESS_LINK = /^(?:\.\.\/)?prozesse\/([^/]+)\.md$/;
const SIBLING_LINK = /^(?:\.\/)?([^/]+)\.md$/;

function targetPageId(path: string, sourceKind: HandbookPage["kind"]): string | undefined {
  const screenId = SCREEN_LINK.exec(path)?.[1];
  if (screenId !== undefined) return screenId;
  const processSlug = PROCESS_LINK.exec(path)?.[1];
  if (processSlug !== undefined) return `prozess-${processSlug}`;
  // A bare `<slug>.md` points into the folder of the page that carries it.
  const sibling = SIBLING_LINK.exec(path)?.[1];
  if (sibling === undefined) return undefined;
  return sourceKind === "process" ? `prozess-${sibling}` : sibling;
}

export function handbookHrefRewriter(sourceKind: HandbookPage["kind"]): (href: string) => string {
  return (href) => {
    if (href.startsWith("#") || EXTERNAL_HREF.test(href)) return href;
    const hashAt = href.indexOf("#");
    const path = hashAt === -1 ? href : href.slice(0, hashAt);
    const anchor = hashAt === -1 ? "" : href.slice(hashAt + 1);
    const pageId = targetPageId(path, sourceKind);
    if (pageId === undefined) return href;
    return anchor === ""
      ? `${HANDBOOK_LINK_PREFIX}${pageId}`
      : `${HANDBOOK_LINK_PREFIX}${pageId}/${anchor}`;
  };
}

export function parseHandbookHref(
  href: string,
): { readonly pageId: string; readonly anchor?: string } | undefined {
  if (!href.startsWith(HANDBOOK_LINK_PREFIX)) return undefined;
  const rest = href.slice(HANDBOOK_LINK_PREFIX.length);
  const slashAt = rest.indexOf("/");
  const pageId = slashAt === -1 ? rest : rest.slice(0, slashAt);
  if (pageId === "") return undefined;
  const anchor = slashAt === -1 ? "" : rest.slice(slashAt + 1);
  return anchor === "" ? { pageId } : { pageId, anchor };
}
