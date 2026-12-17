import { defineFeature, SYSTEM_ROLE } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";

export const TOKEN_WRITE = "tokens:write:mint" as const;
export const OTHER_WRITE = "tokens:write:other" as const;

export const SYSTEM_TENANT_ID = "00000000-0000-4000-8000-000000000001";

export const tokensFeature = defineFeature("tokens", (r) => {
  // dispatchOnly: reachable by in-process callers only, /api/write answers 404.
  r.writeHandler({
    name: "mint",
    schema: z.object({ subject: z.string().min(1) }),
    access: { roles: [SYSTEM_ROLE] },
    dispatchOnly: true,
    handler: async (event) => ({
      isSuccess: true as const,
      data: { token: `token-for-${event.payload.subject}` },
    }),
  });

  // Open to every signed-in caller, but not listed in the route's allow list below.
  r.writeHandler({
    name: "other",
    schema: z.object({}),
    access: { openToAll: { reason: "Recipe handler that the token route must not reach" } },
    handler: async () => ({ isSuccess: true as const, data: { ok: true } }),
  });

  r.httpRoute({
    method: "POST",
    path: "/token",
    anonymous: true,
    systemDispatch: {
      reason:
        "Token endpoint mints tokens for an already authorized subject without a user session",
      allow: [TOKEN_WRITE],
    },
    handler: async (c, deps) => {
      const { subject } = (await c.req.json()) as { subject: string };
      return c.json(
        await deps.dispatch.write(
          TOKEN_WRITE,
          { subject },
          { as: "system", tenantId: SYSTEM_TENANT_ID },
        ),
      );
    },
  });

  r.httpRoute({
    method: "POST",
    path: "/token-other",
    anonymous: true,
    systemDispatch: {
      reason: "Shows that a handler outside the allow list is refused",
      allow: [TOKEN_WRITE],
    },
    handler: async (c, deps) =>
      c.json(
        await deps.dispatch.write(OTHER_WRITE, {}, { as: "system", tenantId: SYSTEM_TENANT_ID }),
      ),
  });
});
