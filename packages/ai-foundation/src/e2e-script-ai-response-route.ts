import type { ExtraRouteDefinition } from "@cosmicdrift/kumiko-framework/api";
import * as z from "zod";
import { getMockProvider } from "./mock-provider-feature.ts";

export const E2E_SCRIPT_AI_RESPONSE_PATH = "/api/_debug/e2e/script-ai-response";

const whenSchema = z.strictObject({
  requestIncludes: z.string().min(1).optional(),
  toolOffered: z.string().min(1).optional(),
});

const scriptAiResponseBodySchema = z.union([
  z.strictObject({
    text: z.string(),
    toolCalls: z
      .array(z.object({ name: z.string(), input: z.record(z.string(), z.unknown()) }))
      .optional(),
    usage: z.object({ inputTokens: z.number(), outputTokens: z.number() }).optional(),
    respondedModel: z.string().optional(),
    when: whenSchema.optional(),
  }),
  z.strictObject({
    failWithHttpStatus: z.number().int().min(400).max(599),
    when: whenSchema.optional(),
  }),
  z.strictObject({ holdAnswers: z.boolean() }),
]);

// The mock provider lives in the server process and Playwright reaches it only over HTTP.
// The tenant comes from the session, never from the body. Register this only in the e2e
// server start, never in a production entry point.
// Conditioned answers let parallel AI calls of one flow get their own answer; holdAnswers keeps
// answers back until released so a spec can see the waiting state.
export function buildE2eScriptAiResponseRoute(): ExtraRouteDefinition {
  return {
    method: "POST",
    path: E2E_SCRIPT_AI_RESPONSE_PATH,
    entry: "user",
    handler: async (c, { user }) => {
      const parsed = scriptAiResponseBodySchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        return c.json(
          {
            error:
              "expected JSON body { text: string, toolCalls?: { name: string, input: object }[], usage?: { inputTokens: number, outputTokens: number }, respondedModel?: string, when?: { requestIncludes?: string, toolOffered?: string } } or { failWithHttpStatus: number (400-599), when?: { requestIncludes?: string, toolOffered?: string } } or { holdAnswers: boolean }",
          },
          400,
        );
      }
      const body = parsed.data;
      const provider = getMockProvider(user.tenantId);
      if ("holdAnswers" in body) {
        if (body.holdAnswers) provider.holdAnswers();
        else provider.releaseAnswers();
        return c.json({ ok: true });
      }
      const when = body.when;
      if ("failWithHttpStatus" in body) {
        provider.scriptFailure(body.failWithHttpStatus, when ? { when } : undefined);
        return c.json({ ok: true });
      }
      const { text, usage, respondedModel } = body;
      const toolCalls = (body.toolCalls ?? []).map((call, index) => ({
        id: `toolu_e2e_${index + 1}`,
        name: call.name,
        input: call.input,
      }));
      provider.script(
        {
          text,
          toolCalls,
          usage: usage ?? { inputTokens: 0, outputTokens: 0 },
          stopReason: toolCalls.length > 0 ? "tool_use" : "end_turn",
          ...(respondedModel === undefined ? {} : { respondedModel }),
        },
        when ? { when } : undefined,
      );
      return c.json({ ok: true });
    },
  };
}
