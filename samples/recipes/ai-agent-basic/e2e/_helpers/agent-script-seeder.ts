import { randomUUID } from "node:crypto";
import { getMockProvider } from "@cosmicdrift/kumiko-ai-foundation/testing";
import type { E2eExtraSeeder } from "@cosmicdrift/kumiko-testing/e2e/seed-route";
import { z } from "zod";

const scriptResponseSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("text"),
    text: z.string(),
    streamHold: z
      .object({
        afterChars: z.number().int().positive(),
        ms: z.number().int().positive().max(60_000),
      })
      .optional(),
    usage: z
      .object({
        inputTokens: z.number().int().nonnegative(),
        outputTokens: z.number().int().nonnegative(),
      })
      .optional(),
    respondedModel: z.string().min(1).optional(),
    stopReason: z.enum(["end_turn", "max_tokens"]).optional(),
  }),
  z.object({
    kind: z.literal("tool"),
    name: z.string(),
    input: z.record(z.string(), z.unknown()),
  }),
  z.object({
    kind: z.literal("tools"),
    calls: z.array(z.object({ name: z.string(), input: z.record(z.string(), z.unknown()) })).min(1),
  }),
  z.object({ kind: z.literal("reset") }),
]);
const scriptBodySchema = z.object({
  responses: z.array(scriptResponseSchema).min(1).max(20),
});

// Queues scripted replies on the mock provider of one seeded e2e tenant. Reachable only through
// the seed-token-gated seed routes, which exist only when the harness opts in.
export const agentScriptSeeder: E2eExtraSeeder = async (_ctx, tenantId, body) => {
  const { responses } = scriptBodySchema.parse(body);
  const provider = getMockProvider(tenantId);
  for (const response of responses) {
    if (response.kind === "reset") {
      provider.reset();
    } else if (response.kind === "text") {
      provider.script(
        {
          text: response.text,
          toolCalls: [],
          usage: response.usage ?? { inputTokens: 0, outputTokens: 0 },
          stopReason: response.stopReason ?? "end_turn",
          ...(response.respondedModel !== undefined && { respondedModel: response.respondedModel }),
        },
        response.streamHold !== undefined ? { streamHold: response.streamHold } : undefined,
      );
    } else if (response.kind === "tools") {
      provider.script({
        text: "",
        toolCalls: response.calls.map((call) => ({
          id: `toolu_script_${randomUUID()}`,
          name: call.name,
          input: call.input,
        })),
        usage: { inputTokens: 0, outputTokens: 0 },
        stopReason: "tool_use",
      });
    } else {
      provider.scriptToolCall(response.name, response.input);
    }
  }
  return { queued: responses.length };
};
