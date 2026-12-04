import { HANDBOOK_LINK_PREFIX } from "./constants.ts";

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
