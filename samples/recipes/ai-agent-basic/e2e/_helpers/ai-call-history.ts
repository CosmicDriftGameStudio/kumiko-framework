// E2E-only: records model calls in the name of other functions, so the "AI calls" screen can show a
// realistic history (assistant replies, extractions, trial runs) spread over several days. Mounted
// only when the seed routes are on; the seeder back-dates each call through runSeedWritesAt.

import { createLLMProviderForTenant } from "@cosmicdrift/kumiko-ai-foundation";
import { getMockProvider } from "@cosmicdrift/kumiko-ai-foundation/testing";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { runSeedWritesAt } from "@cosmicdrift/kumiko-framework/event-store";
import type { E2eExtraSeeder } from "@cosmicdrift/kumiko-testing/e2e/seed-route";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { z } from "zod";

const FEATURE_NAME = "service-desk-e2e";
const RECORD_CALL_QN = `${FEATURE_NAME}:write:record-ai-call`;

const recordCallSchema = z.object({ handlerName: z.string().min(1) });

export const e2eAiCallHistoryFeature = defineFeature(FEATURE_NAME, (r) => {
  r.writeHandler({
    name: "record-ai-call",
    schema: recordCallSchema,
    // No description: that keeps the handler out of the in-app agent's tool catalog.
    access: { roles: ["TenantAdmin"] },
    handler: async (event, ctx) => {
      const provider = await createLLMProviderForTenant(
        ctx,
        event.user.tenantId,
        event.payload.handlerName,
      );
      await provider.chat({ cacheable: [], messages: [{ role: "user", content: "seed" }] });
      return { isSuccess: true, data: {} };
    },
  });
});

const historySchema = z.object({
  calls: z
    .array(
      z.object({
        at: z.string().min(1),
        handlerName: z.string().min(1),
        respondedModel: z.string().min(1),
        inputTokens: z.number().int().nonnegative(),
        outputTokens: z.number().int().nonnegative(),
        stopReason: z.enum(["end_turn", "max_tokens"]).default("end_turn"),
      }),
    )
    .min(1)
    .max(30),
});

// Calls are written oldest first: the seed clock only accepts ascending times.
export const aiCallHistorySeeder: E2eExtraSeeder = async (ctx, tenantId, body) => {
  const { calls } = historySchema.parse(body);
  const provider = getMockProvider(tenantId);
  const ordered = [...calls].sort((left, right) =>
    Temporal.Instant.compare(Temporal.Instant.from(left.at), Temporal.Instant.from(right.at)),
  );
  for (const call of ordered) {
    provider.script({
      text: "ok",
      toolCalls: [],
      usage: { inputTokens: call.inputTokens, outputTokens: call.outputTokens },
      stopReason: call.stopReason,
      respondedModel: call.respondedModel,
    });
    await runSeedWritesAt(Temporal.Instant.from(call.at), () =>
      ctx.writeAs(["TenantAdmin"], RECORD_CALL_QN, { handlerName: call.handlerName }),
    );
  }
  return { recorded: ordered.length };
};
