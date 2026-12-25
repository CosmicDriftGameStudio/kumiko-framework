import { getMockProvider } from "@cosmicdrift/kumiko-ai-foundation/testing";
import type { E2eExtraSeeder } from "@cosmicdrift/kumiko-testing/e2e/seed-route";
import { z } from "zod";

const scriptBodySchema = z.object({
  responses: z
    .array(
      z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("text"), text: z.string() }),
        z.object({
          kind: z.literal("tool"),
          name: z.string(),
          input: z.record(z.string(), z.unknown()),
        }),
        z.object({
          kind: z.literal("plan"),
          calls: z
            .array(z.object({ name: z.string(), input: z.record(z.string(), z.unknown()) }))
            .min(2),
        }),
        z.object({ kind: z.literal("reset") }),
      ]),
    )
    .min(1)
    .max(20),
});

// Queues scripted replies on the mock provider of one seeded e2e tenant; only reachable through
// the seed-token-gated seed routes, which exist only when the harness opts in.
export const agentScriptSeeder: E2eExtraSeeder = async (_ctx, tenantId, body) => {
  const { responses } = scriptBodySchema.parse(body);
  const provider = getMockProvider(tenantId);
  for (const response of responses) {
    if (response.kind === "reset") {
      provider.reset();
    } else if (response.kind === "plan") {
      provider.script({
        text: "",
        toolCalls: response.calls.map((call, index) => ({
          id: `toolu_plan_${index}`,
          name: call.name,
          input: call.input,
        })),
        usage: { inputTokens: 0, outputTokens: 0 },
        stopReason: "tool_use",
      });
    } else if (response.kind === "text") {
      provider.script({
        text: response.text,
        toolCalls: [],
        usage: { inputTokens: 0, outputTokens: 0 },
        stopReason: "end_turn",
      });
    } else {
      provider.scriptToolCall(response.name, response.input);
    }
  }
  return { queued: responses.length };
};
