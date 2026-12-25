import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { resolvePromptAndProvider } from "@cosmicdrift/kumiko-prompt-store";
import { AI_AGENT_SYSTEM_PROMPT } from "./prompt.ts";

export const AI_AGENT_PROMPT_KEY = "ai-agent:system";

/** Every site that builds the agent's provider goes through here: sites that only read
 *  `capabilities.inputMimeTypes` must see the model the turn will actually use. */
export function resolveAgentPromptAndProvider(
  ctx: HandlerContext,
  tenantId: string,
  handlerName: string,
  capability: "text" | "image" = "text",
) {
  return resolvePromptAndProvider(ctx, tenantId, AI_AGENT_PROMPT_KEY, {
    fallback: AI_AGENT_SYSTEM_PROMPT,
    handlerName,
    capability,
  });
}
