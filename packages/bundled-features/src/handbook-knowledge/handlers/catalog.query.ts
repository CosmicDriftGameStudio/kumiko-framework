import { type AccessRule, defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import type { HandbookIndex } from "../handbook-index.ts";
import { startVisibleToCaller } from "./handbook-page.ts";

export type CatalogExtras = {
  readonly exampleSearches: readonly string[];
  readonly reportScreen?: string;
};

export function createCatalogQuery(
  index: HandbookIndex,
  access: AccessRule,
  extras: CatalogExtras,
) {
  return defineQueryHandler({
    name: "catalog",
    agent: { expose: false },
    schema: z.object({}),
    access,
    handler: async (_query, ctx) => {
      const { locale, pages } = index.listPages(ctx.locale);
      const visibleStart = startVisibleToCaller(ctx.user, ctx.registry);
      return {
        locale,
        pages: pages.map(({ id, kind, title, questions, screens, start, processes }) => {
          const callerStart = visibleStart(start);
          return {
            id,
            kind,
            title,
            questions,
            screens,
            ...(callerStart !== undefined && { start: callerStart }),
            ...(processes !== undefined && { processes }),
          };
        }),
        exampleSearches: extras.exampleSearches,
        ...(extras.reportScreen !== undefined && { reportScreen: extras.reportScreen }),
      };
    },
  });
}
