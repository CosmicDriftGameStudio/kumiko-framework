// kumiko-feature-version: 1
//
// ai-triage — classifies an inbound message and proposes next actions
// from a caller-provided action catalogue.
//
// Thin adapter over the pure `triageMessage` handler: resolves the
// per-tenant provider via ai-foundation AND the per-tenant system-prompt
// via the config-feature, then forwards the payload.
//
// **System-prompt resolution order:** prompt-store active revision →
// per-tenant config-key → TRIAGE_SYSTEM_DEFAULT. TenantAdmin tunes it
// live without a deploy (Layer-2 of the prompt-model); the shipped
// constant is only the last fallback.
//
// queryHandler (read-only LLM-call, no DB mutation) — the consumer
// applies the result in a separate action.

import { aiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import { requestContext } from "@cosmicdrift/kumiko-framework/api";
import { access, createTenantConfig, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { resolvePromptAndProvider } from "@cosmicdrift/kumiko-prompt-store";
import * as z from "zod";
import { TRIAGE_SYSTEM_DEFAULT, type TriageMessageResult, triageMessage } from "./handler.ts";

// prompt-store key for the triage system-prompt (versioned, no-deploy edits).
const TRIAGE_PROMPT_KEY = "ai-triage:system";

const MAX_CATEGORIES = 50;
const MAX_CATEGORY_VALUE_LENGTH = 64;
const MAX_CATEGORY_DESCRIPTION_LENGTH = 300;

// The vocabulary is copied into the tool schema of every LLM request, so its size is bounded and
// a repeated value is refused instead of silently replacing the earlier description.
export const triageCategoriesSchema = z
  .array(
    z.object({
      value: z.string().min(1).max(MAX_CATEGORY_VALUE_LENGTH),
      description: z.string().max(MAX_CATEGORY_DESCRIPTION_LENGTH),
    }),
  )
  .max(MAX_CATEGORIES)
  .refine((categories) => new Set(categories.map((c) => c.value)).size === categories.length, {
    message: "category values must be unique",
  });

const triageInput = z.object({
  message: z.object({
    subject: z.string(),
    from: z.string(),
    body: z.string(),
  }),
  // Empty is allowed and means classification only, same as the pure handler:
  // a caller with no action type for this input still wants the category.
  availableActions: z.array(
    z.object({
      type: z.string().min(1),
      description: z.string(),
    }),
  ),
  categories: triageCategoriesSchema.optional(),
  operatorAnswer: z
    .object({ question: z.string().max(4000), answer: z.string().min(1).max(2000) })
    .optional(),
  maxTokens: z.number().int().positive().optional(),
});

export const aiTriageFeature = defineFeature("ai-triage", (r) => {
  r.describe(
    "Query handler (`ai-triage:query:triage`) that classifies an inbound message (subject, sender, body) against a caller-supplied list of action types and returns a category and proposed next actions. The system prompt is editable per-tenant via the prompt-store or a config-key so operators can tune classification rules without a deploy; the caller applies the result in a separate action. Model, effort and token budget come from the prompt revision in the prompt-store, falling back to the tenant defaults. An optional category vocabulary and the sentiment and urgency definitions travel with the tool schema of every request, independent of the tenant's prompt revision; a category outside the vocabulary comes back as an `error`.",
  );
  r.requires({ features: [aiFoundationFeature.name] });
  r.requires({ features: ["config"] });
  r.requires({ features: ["prompt-store"] });

  // Editable per-tenant system-prompt. Default = shipped baseline;
  // TenantAdmin overrides it live (no deploy). The prompt-store (versioned,
  // with rollback) takes precedence; this config-key is the fallback.
  const promptConfigKey = r.config({
    keys: {
      triageSystemPrompt: createTenantConfig("text", {
        default: TRIAGE_SYSTEM_DEFAULT,
        write: access.roles("TenantAdmin", "SystemAdmin"),
        read: access.roles("TenantAdmin", "SystemAdmin"),
      }),
    },
  }).triageSystemPrompt;

  const triageQuery = r.queryHandler({
    name: "triage",
    description:
      "Classifies an inbound message (subject, sender, body) against a caller-supplied list of action types and returns a category, sentiment, urgency, a one-sentence summary, and proposed next actions — or a clarify request if the model needs more context. Calls the tenant's configured LLM provider; writes no domain data, but every call spends provider budget on a real LLM request. A `maxTokens` in the payload is a code-side default: model settings stored on the prompt revision (model, effort, maxTokens) take precedence over it. An optional `categories` vocabulary (value + description) and the sentiment and urgency definitions go with the tool schema of every request, independent of the tenant's prompt revision; a category outside the vocabulary comes back as an `error`.",
    schema: triageInput,
    access: { roles: ["TenantAdmin", "SystemAdmin"] },
    agent: { risk: "mid" },
    handler: async (event, ctx): Promise<TriageMessageResult> => {
      // Resolution: prompt-store active revision → per-tenant config-key →
      // shipped code default.
      const fallback = (await ctx.config?.(promptConfigKey)) ?? TRIAGE_SYSTEM_DEFAULT;
      const {
        content: systemPrompt,
        provider,
        revision,
      } = await resolvePromptAndProvider(ctx, event.user.tenantId, TRIAGE_PROMPT_KEY, {
        fallback,
        handlerName: triageQuery.qualifiedName,
      });
      const signal = requestContext.get()?.signal;
      const result = await triageMessage(provider, {
        message: event.payload.message,
        availableActions: event.payload.availableActions,
        ...(event.payload.categories !== undefined && {
          categories: event.payload.categories,
        }),
        ...(event.payload.operatorAnswer !== undefined && {
          operatorAnswer: event.payload.operatorAnswer,
        }),
        systemPrompt,
        ...(event.payload.maxTokens !== undefined && {
          maxTokens: event.payload.maxTokens,
        }),
        ...(signal !== undefined && { signal }),
      });
      return revision === undefined ? result : { ...result, promptRevision: revision };
    },
  });

  return { promptConfigKey, triageQuery };
});

export const AI_TRIAGE = aiTriageFeature.exports.triageQuery;
export const TRIAGE_SYSTEM_PROMPT_CONFIG = aiTriageFeature.exports.promptConfigKey;
