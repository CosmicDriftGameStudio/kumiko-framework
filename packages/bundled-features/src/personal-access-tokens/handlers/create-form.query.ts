import { defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { defaultLifetimeDays } from "../lifetime.ts";
import type { PatKind } from "../web/constants.ts";

// The form's start value; create applies the same default when the form sends none.
export function createPatCreateFormQuery(kinds: readonly PatKind[]) {
  return defineQueryHandler({
    name: "create-form",
    schema: z.object({}),
    outputSchema: z.object({ expiresInDays: z.number() }),
    access: {
      openToAll: {
        reason: "each signed-in user learns only the default token lifetime of this deployment",
      },
    },
    description: "Tells the calling user the default token lifetime shown in the create form.",
    agent: { expose: false },
    // The one field value is sent whichever kind the user picks, so it has to be valid for the
    // strictest offered kind (an mcp token must not outlive mcpTokenMaxDays).
    handler: async (_query, ctx) => ({
      expiresInDays: Math.min(
        ...(await Promise.all(kinds.map((kind) => defaultLifetimeDays(kind, ctx.config)))),
      ),
    }),
  });
}
