import { defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { decryptTenantNames } from "../../tenant/index.ts";
import { invalidJoinLink, openLink, TokenSchema } from "../open-link.ts";

export function createJoinInfoQuery(secret: string) {
  return defineQueryHandler({
    name: "join-info",
    schema: z.object({ token: TokenSchema }),
    access: { roles: ["anonymous"], anySignedIn: true },
    tenantlessAnonymous: true,
    systemScope: true,
    rateLimit: { per: "ip+handler", limit: 60, windowSeconds: 3600 },
    agent: { expose: false },
    description: "Tells the holder of a live open invite link which company the link belongs to.",
    handler: async (query, ctx) => {
      const link = await openLink(ctx, query.payload.token, secret);
      if (!link) throw invalidJoinLink();
      const [tenant] = await decryptTenantNames([link.tenantRow], "auth:join-info");
      return { companyName: typeof tenant?.name === "string" ? tenant.name : "" };
    },
  });
}
