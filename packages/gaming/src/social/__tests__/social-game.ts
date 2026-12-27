import { defineFeature, defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { GameReportVerdicts } from "../entity.ts";
import { createGameSocial } from "../game-social.ts";

export const UNKNOWN_PLAYER = "nobody";

export const social = createGameSocial({
  isPlayer: async (_ctx, userId) => userId !== UNKNOWN_PLAYER,
  reportReasons: ["name", "insult"],
  maxFriends: 2,
  maxOpenRequests: 3,
  maxReportsPerDay: 3,
  keepDecidedDays: 10,
});

const open = { openToAll: { reason: "test handler of the social block" } };

const onRequest = z.enum(["acceptFriend", "declineFriend", "withdrawRequest"]);

const onPlayer = z.enum(["askFriend", "removeFriend", "block", "unblock"]);

const callSchema = z.discriminatedUnion("kind", [
  z.object({ kind: onPlayer, userId: z.string() }),
  z.object({
    kind: onRequest,
    ref: z.union([z.object({ requestId: z.string() }), z.object({ userId: z.string() })]),
  }),
  z.object({
    kind: z.enum(["friends", "incomingRequests", "outgoingRequests"]),
    limit: z.number().optional(),
    cursor: z.string().optional(),
  }),
  z.object({ kind: z.literal("isBlockedBetween"), userId: z.string(), otherId: z.string() }),
  z.object({
    kind: z.literal("report"),
    userId: z.string(),
    reason: z.enum(["name", "insult"]),
    subjectId: z.string().optional(),
    evidence: z.string().optional(),
  }),
  z.object({ kind: z.literal("openReports") }),
  z.object({ kind: z.literal("reportsAbout"), userId: z.string() }),
  z.object({ kind: z.literal("ownReports") }),
  z.object({
    kind: z.literal("decide"),
    id: z.string(),
    verdict: z.enum(GameReportVerdicts),
    note: z.string().optional(),
  }),
]);
export type Call = z.infer<typeof callSchema>;

export const gameFeature = defineFeature("test-social", (r) => {
  r.writeHandler(
    defineWriteHandler({
      name: "call",
      schema: z.object({ call: callSchema }),
      access: open,
      description: "Calls one function of the social block.",
      agent: { expose: false },
      handler: async (event, ctx) => {
        const call = event.payload.call;
        const run = async (): Promise<unknown> => {
          switch (call.kind) {
            case "friends":
            case "incomingRequests":
            case "outgoingRequests":
              return social[call.kind](ctx, ctx.user.id, call);
            case "acceptFriend":
            case "declineFriend":
            case "withdrawRequest":
              return social[call.kind](ctx, call.ref);
            case "isBlockedBetween":
              return social.isBlockedBetween(ctx, call.userId, call.otherId);
            case "report":
              return social.report(ctx, {
                userId: call.userId,
                reason: call.reason,
                evidence: call.evidence,
                ...(call.subjectId && { subject: { kind: "message", id: call.subjectId } }),
              });
            case "openReports":
              return social.listReports(ctx, { outcome: "open" });
            case "reportsAbout":
              return social.listReports(ctx, { reportedId: call.userId });
            case "ownReports":
              return social.ownReports(ctx, ctx.user.id);
            case "decide":
              return social.decide(ctx, call.id, call);
            default:
              return social[call.kind](ctx, call.userId);
          }
        };
        return { isSuccess: true as const, data: { value: (await run()) ?? null } };
      },
    }),
  );
});
