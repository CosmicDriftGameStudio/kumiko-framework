import { defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { DELIVERY_FEATURE } from "../../delivery/index.ts";
import { PAT_REMINDER_DAYS_BEFORE } from "../expiry-reminder.job.ts";
import { defaultLifetimeDays, mcpMaxDays } from "../lifetime.ts";
import type { PatCreateScreenOptions } from "../options.ts";
import { grantableScopes } from "../scope-access.ts";
import { PAT_KINDS, PAT_MAX_EXPIRES_IN_DAYS, type PatKind } from "../web/constants.ts";
import type { PatCreateFormData } from "../web/create-form-data.ts";
import type { PatScopeConfig } from "../web/scopes.ts";

const levelSchema = z.object({
  level: z.enum(["read", "write"]),
  summaryKey: z.string(),
});

const outputSchema = z.object({
  kinds: z.array(
    z.object({ kind: z.enum(PAT_KINDS), defaultDays: z.number(), maxDays: z.number() }),
  ),
  scopes: z.array(
    z.object({
      name: z.string(),
      labelKey: z.string(),
      descriptionKey: z.string().optional(),
      levels: z.array(levelSchema),
      exampleQuery: z.string().optional(),
    }),
  ),
  reminderDaysBefore: z.number().optional(),
  guideUrl: z.string().optional(),
  blockedExamples: z.string().optional(),
});

export function createPatCreateFormQuery({
  kinds,
  scopes,
  createScreen,
}: {
  readonly kinds: readonly PatKind[];
  readonly scopes: PatScopeConfig;
  readonly createScreen?: PatCreateScreenOptions;
}) {
  const { guideUrl, blockedExamples } = createScreen ?? {};
  return defineQueryHandler({
    name: "create-form",
    schema: z.object({}),
    outputSchema,
    access: {
      openToAll: {
        reason:
          "each signed-in user learns only the token choices of this deployment that their own " +
          "roles can use",
      },
    },
    description:
      "Tells the calling user which token kinds, lifetimes and scope levels the create form offers them.",
    agent: { expose: false },
    handler: async (_query, ctx): Promise<PatCreateFormData> => {
      const formKinds = await Promise.all(
        kinds.map(async (kind) => ({
          kind,
          defaultDays: await defaultLifetimeDays(kind, ctx.config),
          maxDays: kind === "mcp" ? await mcpMaxDays(ctx.config) : PAT_MAX_EXPIRES_IN_DAYS,
        })),
      );
      return {
        kinds: formKinds,
        scopes: await grantableScopes(scopes, {
          registry: ctx.registry,
          user: ctx.user,
          hasFeature: ctx.hasFeature,
        }),
        ...(kinds.includes("api") &&
          ctx.registry.getFeature(DELIVERY_FEATURE) !== undefined && {
            reminderDaysBefore: PAT_REMINDER_DAYS_BEFORE,
          }),
        ...(guideUrl !== undefined && { guideUrl }),
        ...(blockedExamples !== undefined && { blockedExamples }),
      };
    },
  });
}
