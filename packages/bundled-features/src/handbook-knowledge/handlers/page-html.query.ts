import { type AccessRule, defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import { NotFoundError } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { renderSafeMarkdown } from "../../page-render/index.ts";
import type { HandbookIndex } from "../handbook-index.ts";
import { handbookHrefRewriter } from "../handbook-links.ts";
import { HANDBOOK_PAGE_ENTITY, startVisibleToCaller } from "./handbook-page.ts";

export function createPageHtmlQuery(index: HandbookIndex, access: AccessRule) {
  return defineQueryHandler({
    name: "page-html",
    agent: { expose: false },
    schema: z.strictObject({ id: z.string().min(1) }),
    access,
    handler: async (query, ctx) => {
      const found = index.findPage(ctx.locale, query.payload.id);
      if (!found) throw new NotFoundError(HANDBOOK_PAGE_ENTITY, query.payload.id);
      const { page, locale } = found;
      const callerStart = startVisibleToCaller(ctx.user, ctx.registry)(page.start);
      return {
        id: page.id,
        kind: page.kind,
        title: page.title,
        questions: page.questions,
        screens: page.screens,
        ...(callerStart !== undefined && { start: callerStart }),
        locale,
        bodyHtml: renderSafeMarkdown(page.bodyMd, {
          gfm: true,
          rewriteHref: handbookHrefRewriter(page.kind),
        }),
      };
    },
  });
}
