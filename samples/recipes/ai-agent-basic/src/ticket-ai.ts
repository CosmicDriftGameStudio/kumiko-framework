// Two AI steps of the service desk (draft a reply, triage a ticket). They give the AI trial run
// something to run and the prompt editor two prompts whose model can be set; the model call
// itself goes through the tenant's standard model or the prompt's own model.

import { resolveProviderForModelSettings } from "@cosmicdrift/kumiko-ai-foundation";
import { type AiStepSpec, defineAiStep } from "@cosmicdrift/kumiko-ai-pipeline";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { registerPromptTemplate, resolveActivePrompt } from "@cosmicdrift/kumiko-prompt-store";
import { z } from "zod";

const FEATURE_NAME = "service-desk-ai";

export const TICKET_REPLY_STEP_KEY = "ticket-reply";
export const TICKET_TRIAGE_STEP_KEY = "ticket-triage";
export const TICKET_REPLY_PROMPT_KEY = `${FEATURE_NAME}:reply-draft`;
export const TICKET_TRIAGE_PROMPT_KEY = `${FEATURE_NAME}:ticket-triage`;

const REPLY_PROMPT_FALLBACK = "Draft a short, friendly reply to the customer.";
const TRIAGE_PROMPT_FALLBACK =
  "Assign the ticket to exactly one category: hardware, access or billing.";

type TicketStepDeclaration = {
  readonly stepKey: string;
  readonly promptKey: string;
  readonly promptFallback: string;
  readonly label: string;
  readonly usedIn: string;
  readonly exactOutput: boolean;
};

const STEP_DECLARATIONS: readonly TicketStepDeclaration[] = [
  {
    stepKey: TICKET_REPLY_STEP_KEY,
    promptKey: TICKET_REPLY_PROMPT_KEY,
    promptFallback: REPLY_PROMPT_FALLBACK,
    label: `${FEATURE_NAME}:step.reply.label`,
    usedIn: `${FEATURE_NAME}:step.reply.used-in`,
    exactOutput: false,
  },
  {
    stepKey: TICKET_TRIAGE_STEP_KEY,
    promptKey: TICKET_TRIAGE_PROMPT_KEY,
    promptFallback: TRIAGE_PROMPT_FALLBACK,
    label: `${FEATURE_NAME}:step.triage.label`,
    usedIn: `${FEATURE_NAME}:step.triage.used-in`,
    exactOutput: true,
  },
];

function ticketStepSpec(declaration: TicketStepDeclaration): AiStepSpec {
  return defineAiStep({
    stepKey: declaration.stepKey,
    paramsSchema: z.object({}).strict(),
    defaults: { enabled: true, params: {} },
    promptKey: declaration.promptKey,
    label: declaration.label,
    usedIn: declaration.usedIn,
    exactOutput: declaration.exactOutput,
    dryRun: async (ctx, tenantId, input, _policy, modelSettings, promptOverride) => {
      const prompt =
        promptOverride ??
        (await resolveActivePrompt(ctx, tenantId, declaration.promptKey, {
          fallback: declaration.promptFallback,
        }));
      const provider = await resolveProviderForModelSettings(ctx, tenantId, modelSettings);
      const response = await provider.chat({
        cacheable: [{ role: "system", content: prompt }],
        messages: [{ role: "user", content: JSON.stringify(input) }],
      });
      return {
        output: { text: response.text.trim() },
        usage: response.usage,
        ...(response.respondedModel !== undefined && { respondedModel: response.respondedModel }),
      };
    },
  });
}

export const ticketStepSpecs: readonly AiStepSpec[] = STEP_DECLARATIONS.map(ticketStepSpec);

export const serviceDeskAiFeature = defineFeature(FEATURE_NAME, (r) => {
  r.requires({ features: ["ai-foundation"] });
  r.requires({ features: ["prompt-store"] });
  r.translations({
    keys: {
      [`${FEATURE_NAME}:step.reply.label`]: { en: "Draft a reply", de: "Antwort entwerfen" },
      [`${FEATURE_NAME}:step.reply.used-in`]: {
        en: "Tickets › Edit ticket",
        de: "Tickets › Ticket bearbeiten",
      },
      [`${FEATURE_NAME}:step.triage.label`]: { en: "Triage a ticket", de: "Ticket einordnen" },
      [`${FEATURE_NAME}:step.triage.used-in`]: {
        en: "Tickets › New ticket",
        de: "Tickets › Neues Ticket",
      },
    },
  });
  for (const declaration of STEP_DECLARATIONS) {
    registerPromptTemplate(r, declaration.promptKey, { fallback: declaration.promptFallback });
  }
});
