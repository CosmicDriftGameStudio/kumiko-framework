import {
  defineFeature,
  defineQueryHandler,
  defineWriteHandler,
  type JobContext,
} from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { GameSanctionLevels } from "../entity.ts";
import { createGameSanctions } from "../game-sanctions.ts";

export const sanctions = createGameSanctions({
  dailyLimits: { points: 100, rejected: 2 },
  keepDays: 3,
  extraLevels: ["unranked"],
});

// Not mounted: it shares the entity of `sanctions`, only the options differ.
export const lenient = createGameSanctions({ dailyLimits: {}, isReasonOptional: true });

const open = { openToAll: { reason: "test handler of the sanctions" } };

const callSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("impose"),
    userId: z.string(),
    level: z.enum({ ...GameSanctionLevels, unranked: "unranked" }),
    reason: z.string().optional(),
    until: z.number().optional(),
    isLenient: z.boolean().optional(),
  }),
  z.object({ kind: z.literal("inForceOf"), userId: z.string() }),
  z.object({
    kind: z.literal("inForceByLevel"),
    level: z.literal("unranked"),
    limit: z.number().optional(),
    cursor: z.string().optional(),
  }),
  z.object({ kind: z.literal("lift"), id: z.string() }),
  z.object({
    kind: z.literal("import"),
    userId: z.string(),
    level: z.literal("ban"),
    imposedAt: z.number(),
    until: z.number().optional(),
    liftedAt: z.number().optional(),
  }),
  z.object({ kind: z.literal("restriction"), userId: z.string() }),
  z.object({
    kind: z.literal("banned"),
    limit: z.number().optional(),
    cursor: z.string().optional(),
  }),
  z.object({ kind: z.literal("history"), userId: z.string() }),
  z.object({
    kind: z.literal("report"),
    points: z.number().optional(),
    rejected: z.number().optional(),
    appVersion: z.string().optional(),
  }),
  z.object({
    kind: z.literal("marked"),
    limit: z.number().optional(),
    cursor: z.string().optional(),
  }),
  z.object({ kind: z.literal("days"), userId: z.string() }),
  z.object({ kind: z.literal("rare"), maxHolders: z.number() }),
]);
export type Call = z.infer<typeof callSchema>;

// Reading works with what a job has; a type error here means it needs a write handler again.
export const readInJob = (ctx: JobContext, userId: string) =>
  Promise.all([
    sanctions.restrictionOf(ctx, userId),
    sanctions.inForceOf(ctx, userId),
    sanctions.inForceByLevel(ctx, "unranked"),
    sanctions.banned(ctx),
    sanctions.historyOf(ctx, userId),
  ]);

export const gameFeature = defineFeature("test-staff", (r) => {
  r.queryHandler(
    defineQueryHandler({
      name: "standing",
      schema: z.object({ userId: z.string() }),
      access: open,
      description: "Reads a player's sanctions.",
      agent: { expose: false },
      handler: async (query, ctx) => sanctions.inForceOf(ctx, query.payload.userId),
    }),
  );
  r.writeHandler(
    defineWriteHandler({
      name: "call",
      schema: z.object({ call: callSchema }),
      access: open,
      description: "Calls one function of the sanctions.",
      agent: { expose: false },
      handler: async (event, ctx) => {
        const call = event.payload.call;
        const run = async (): Promise<unknown> => {
          switch (call.kind) {
            case "impose":
              if (!call.isLenient) return sanctions.impose(ctx, { ...call, level: call.level });
              if (call.level === "unranked") return null;
              return lenient.impose(ctx, { ...call, level: call.level });
            case "import":
              return sanctions.importSanction(ctx, {
                ...call,
                reason: "cheating",
                imposedBy: "former-staff",
                ...(call.liftedAt !== undefined && { liftedBy: "former-staff" }),
              });
            case "inForceOf":
              return sanctions.inForceOf(ctx, call.userId);
            case "inForceByLevel":
              return sanctions.inForceByLevel(ctx, call.level, call);
            case "lift":
              return sanctions.lift(ctx, call.id);
            case "restriction":
              return sanctions.restrictionOf(ctx, call.userId);
            case "banned":
              return sanctions.banned(ctx, call);
            case "history":
              return sanctions.historyOf(ctx, call.userId);
            case "report":
              return sanctions.report(ctx, {
                counts: { points: call.points, rejected: call.rejected },
                appVersion: call.appVersion,
              });
            case "marked":
              return sanctions.markedDays(ctx, call);
            case "days":
              return sanctions.daysOf(ctx, call.userId);
            case "rare":
              return sanctions.rareAppVersions(ctx, call);
          }
        };
        return { isSuccess: true as const, data: { value: (await run()) ?? null } };
      },
    }),
  );
});
