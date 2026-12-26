import { access, defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import { mailT } from "@cosmicdrift/kumiko-framework/i18n";
import * as z from "zod";
import type { UnsubscribePageOptions } from "../options.ts";

export type UnsubscribePageLinks = {
  readonly invalidLinkPath?: string;
  readonly changeLink?: { readonly label: string; readonly url: string };
  readonly resubscribePath?: string;
};

export function createUnsubscribePageLinksQuery(options: UnsubscribePageOptions | undefined) {
  return defineQueryHandler({
    name: "unsubscribePageLinks",
    schema: z.object({ locale: z.string().min(2).max(35) }),
    access: { roles: access.systemAdmin },
    agent: { expose: false },
    description:
      "Returns the links the app adds to the pages behind a mailed unsubscribe link; dispatched only by the signed unsubscribe routes, not meant for UI callers.",
    systemScope: true,
    handler: async (query): Promise<UnsubscribePageLinks> => {
      const { invalidLinkPath, changeLink, resubscribePath } = options ?? {};
      return {
        ...(invalidLinkPath !== undefined && { invalidLinkPath }),
        ...(resubscribePath !== undefined && { resubscribePath }),
        ...(changeLink !== undefined && {
          changeLink: {
            label: mailT(query.payload.locale, changeLink.labelKey),
            url: changeLink.path,
          },
        }),
      };
    },
  });
}
