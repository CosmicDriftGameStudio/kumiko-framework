import {
  ANONYMOUS_ROLE,
  defineWriteHandler,
  type HandlerContext,
  type WriteResult,
} from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";
import { AUTH_EXTERNAL_IDENTITY_FEATURE } from "../constants.ts";

// what a caller without system rights left for the step handler: nothing of it can come from a request body
const steps = new Map<string, (own: HandlerContext) => Promise<WriteResult>>();

/** The handler through which a caller without `systemScope` borrows this feature's rights. */
export const featureRightsHandler = defineWriteHandler({
  name: "run-server-step",
  schema: z.strictObject({ ticket: z.string().min(1) }),
  // Whoever signs in is anonymous; the caller's own handler has already decided who may get here.
  access: { roles: [ANONYMOUS_ROLE], anySignedIn: true },
  rateLimit: { disabled: true, reason: "limited_by_the_calling_handler" },
  dispatchOnly: true,
  agent: { expose: false },
  description: "Runs a server helper of this feature that another handler called in-process.",
  handler: async (event, own) => {
    const result = await steps.get(event.payload.ticket)?.(own);
    // A failure is passed on, so the nested write rolls back.
    return result && !result.isSuccess ? result : { isSuccess: true, data: {} };
  },
});

/** Lets `run` be called from any handler; hooks then get the context of this feature. */
export function withFeatureRights<TArgs extends unknown[], TData>(
  run: (ctx: HandlerContext, ...args: TArgs) => Promise<WriteResult<TData>>,
): (ctx: HandlerContext, ...args: TArgs) => Promise<WriteResult<TData>> {
  return async (ctx, ...args) => {
    if (ctx.systemDb) return run(ctx, ...args);
    let outcome: WriteResult<TData> | undefined;
    const ticket = crypto.randomUUID();
    steps.set(ticket, async (own) => {
      outcome = await run(own, ...args);
      return outcome;
    });
    try {
      const written = await ctx.dispatch.write(
        `${AUTH_EXTERNAL_IDENTITY_FEATURE}:write:${featureRightsHandler.name}`,
        { ticket },
      );
      if (!written.isSuccess) return written;
    } finally {
      steps.delete(ticket);
    }
    if (!outcome) {
      throw new InternalError({ message: "[auth-external-identity] the server step did not run" });
    }
    return outcome;
  };
}
