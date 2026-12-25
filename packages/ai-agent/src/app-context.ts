import type { HandlerContext, SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import {
  MAX_APP_CONTEXT_KEY_LENGTH,
  MAX_APP_CONTEXT_KEYS,
  MAX_APP_CONTEXT_STRING_LENGTH,
} from "./constants.ts";
import type { AgentAppContext } from "./types.ts";

export type AppContextResolver = (
  ctx: HandlerContext,
  user: SessionUser,
) => Promise<AgentAppContext> | AgentAppContext;

const appContextSchema = z
  .record(
    z.string().min(1).max(MAX_APP_CONTEXT_KEY_LENGTH),
    z.union([z.string().max(MAX_APP_CONTEXT_STRING_LENGTH), z.number(), z.boolean()]),
  )
  .refine((record) => Object.keys(record).length <= MAX_APP_CONTEXT_KEYS);

/** A failing or malformed resolver must not take the turn down: the turn runs without app context. */
export async function resolveAppContextOrUndefined(
  resolver: AppContextResolver | undefined,
  ctx: HandlerContext,
  user: SessionUser,
): Promise<AgentAppContext | undefined> {
  if (resolver === undefined) return undefined;
  try {
    const parsed = appContextSchema.safeParse(await resolver(ctx, user));
    if (parsed.success) return Object.keys(parsed.data).length > 0 ? parsed.data : undefined;
    ctx.obs.log.warn(
      "[ai-agent] resolveAppContext returned an invalid value, turn runs without it",
    );
  } catch (error) {
    ctx.obs.log.warn(
      `[ai-agent] resolveAppContext threw, turn runs without it: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return undefined;
}
