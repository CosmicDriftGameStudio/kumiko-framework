import type { ModelSettings } from "@cosmicdrift/kumiko-ai-foundation";
import {
  createAiPipelineFeature,
  defineAiStep,
  resolveStepPolicy,
  type StepPolicy,
} from "@cosmicdrift/kumiko-ai-pipeline";
import { defineFeature, type HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { resolvePromptAndProvider } from "@cosmicdrift/kumiko-prompt-store";
import { z } from "zod";

const PROMPT_KEY = "tickets:summarize";
const Params = z.object({ maxSentences: z.number().int().min(1).max(10) });

export const summarizeStep = defineAiStep({
  stepKey: "tickets:summarize",
  paramsSchema: Params,
  defaults: { enabled: true, params: { maxSentences: 2 } },
  promptKey: PROMPT_KEY,
  promptFallbackSettings: { providerId: "mock" },
  dryRun: async (ctx, tenantId, input, policy, modelSettings, promptOverride) => {
    const response = await run(ctx, tenantId, String(input), policy, modelSettings, promptOverride);
    return { output: response.text, usage: response.usage };
  },
});

async function run(
  ctx: HandlerContext,
  tenantId: string,
  text: string,
  policy: StepPolicy,
  override?: ModelSettings,
  promptOverride?: string,
) {
  const { content, provider } = await resolvePromptAndProvider(ctx, tenantId, PROMPT_KEY, {
    fallback: "Summarize the ticket.",
    fallbackSettings: summarizeStep.promptFallbackSettings,
    modelSettingsOverride: override,
    handlerName: "tickets:query:summarize",
  });
  const { maxSentences } = Params.parse(policy.params);
  const system = `${promptOverride ?? content} Use at most ${maxSentences} sentences.`;
  return provider.chat({
    cacheable: [{ role: "system", content: system }],
    messages: [{ role: "user", content: text }],
  });
}

export const ticketsFeature = defineFeature("tickets", (r) => {
  r.requires({ features: ["ai-foundation", "ai-pipeline", "prompt-store"] });
  r.queryHandler({
    name: "summarize",
    schema: z.object({ text: z.string().min(1).max(20_000) }),
    access: { roles: ["TenantAdmin"] },
    handler: async (query, ctx) => {
      const policy = await resolveStepPolicy(ctx, query.user.tenantId, summarizeStep);
      if (!policy.enabled) return { summary: null };
      const response = await run(ctx, query.user.tenantId, query.payload.text, policy);
      return { summary: response.text };
    },
  });
});

export const aiPipelineFeature = createAiPipelineFeature([summarizeStep]);
