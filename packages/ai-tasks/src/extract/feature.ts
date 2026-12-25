// kumiko-feature-version: 1
//
// ai-extract — schema-driven structured extraction from a document.
//
// Thin adapter over the pure `extractStructured` handler, exactly like
// ai-triage's: resolves the per-tenant provider via ai-foundation and the
// per-tenant system-prompt via prompt-store/config, then forwards.
//
// queryHandler (read-only LLM-call, no DB mutation) — the consumer decides
// what to write from the result in a separate action.

import { aiFoundationFeature } from "@cosmicdrift/kumiko-ai-foundation";
import { requestContext } from "@cosmicdrift/kumiko-framework/api";
import { access, createTenantConfig, defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { resolvePromptAndProvider } from "@cosmicdrift/kumiko-prompt-store";
import * as z from "zod";
import { EXTRACT_SYSTEM_DEFAULT, type ExtractResult, extractStructured } from "./handler.ts";

const EXTRACT_PROMPT_KEY = "ai-extract:system";

/** Largest PDF ai-extract accepts, in raw bytes (10 MiB); callers that pre-filter documents use this. */
export const EXTRACT_DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
/** base64 length of a PDF of `EXTRACT_DOCUMENT_MAX_BYTES`. */
export const EXTRACT_DOCUMENT_MAX_BASE64_LENGTH = Math.ceil(EXTRACT_DOCUMENT_MAX_BYTES / 3) * 4;

// Exported so its caps can be unit-tested directly: the framework's default
// HTTP body limit (1 MiB, api/route-registrars.ts DEFAULT_MAX_REQUEST_BYTES)
// already rejects a request this size before it reaches the dispatcher, so a
// full HTTP round-trip can't actually exercise these `.max()`s — only a
// direct `.safeParse()` can.
export const extractInput = z.object({
  /** The caller's zod schema, already through `z.toJSONSchema()`. Not
   *  validated further here: it is handed to the provider as the tool's input
   *  schema, and the provider rejects what it cannot use. */
  outputSchema: z.record(z.string(), z.unknown()),
  instructions: z.string().min(1),
  text: z.string().optional(),
  document: z
    .object({
      // base64 PDF, capped at 10 MiB raw: a scanned multi-page contract is well over 1 MiB. The page
      // count is not capped here and not every provider caps it, so in-process callers must bound
      // pages themselves; over HTTP the framework's 1 MiB body limit still applies first.
      data: z.string().min(1).max(EXTRACT_DOCUMENT_MAX_BASE64_LENGTH),
      mimeType: z.literal("application/pdf"),
    })
    .optional(),
  // Same cost-amplification concern as `document.data` — bounded to stay
  // well within every provider's actual max_tokens ceiling.
  maxTokens: z.number().int().positive().max(32_000).optional(),
});

export const aiExtractFeature = defineFeature("ai-extract", (r) => {
  r.describe(
    "Query handler (`ai-extract:query:extract`) that reads one document — as text, as a PDF, or both — and returns the data it contains, shaped by a JSON-Schema the caller supplies. Domain-agnostic: a rental contract, a receipt and an invoice are the same call with a different schema. The system prompt is editable per-tenant via the prompt-store or a config-key, so operators tune extraction rules without a deploy; the caller re-validates the result against its own schema and decides what to write. The `document` (PDF) path needs a model that accepts PDFs: an Anthropic provider, or an openai-compat model whose profile or listing accepts `application/pdf`; otherwise the call is refused and only the `text` path works. Model, effort and token budget come from the prompt revision in the prompt-store, falling back to the tenant defaults.",
  );
  r.requires({ features: [aiFoundationFeature.name] });
  r.requires({ features: ["config"] });
  r.requires({ features: ["prompt-store"] });

  const promptConfigKey = r.config({
    keys: {
      extractSystemPrompt: createTenantConfig("text", {
        default: EXTRACT_SYSTEM_DEFAULT,
        write: access.roles("TenantAdmin", "SystemAdmin"),
        read: access.roles("TenantAdmin", "SystemAdmin"),
      }),
    },
  }).extractSystemPrompt;

  const extractQuery = r.queryHandler({
    name: "extract",
    description:
      "Reads one document — as text, as a PDF, or both — and returns the data it contains, shaped by the caller-supplied JSON-Schema. Calls the tenant's configured LLM provider with the document content and a tool-call forcing the model to answer in that schema; writes no domain data, but every call spends provider budget on a real LLM request. A `maxTokens` in the payload is a code-side default: model settings stored on the prompt revision (model, effort, maxTokens) take precedence over it.",
    schema: extractInput,
    access: { roles: ["TenantAdmin", "SystemAdmin"] },
    agent: { risk: "mid" },
    handler: async (event, ctx): Promise<ExtractResult> => {
      const fallback = (await ctx.config?.(promptConfigKey)) ?? EXTRACT_SYSTEM_DEFAULT;
      const {
        content: systemPrompt,
        provider,
        revision,
      } = await resolvePromptAndProvider(ctx, event.user.tenantId, EXTRACT_PROMPT_KEY, {
        fallback,
        handlerName: extractQuery.qualifiedName,
        capability: event.payload.document ? "image" : "text",
      });
      const signal = requestContext.get()?.signal;
      const result = await extractStructured(provider, {
        outputSchema: event.payload.outputSchema,
        instructions: event.payload.instructions,
        systemPrompt,
        ...(event.payload.text !== undefined && { text: event.payload.text }),
        ...(event.payload.document !== undefined && { document: event.payload.document }),
        ...(event.payload.maxTokens !== undefined && { maxTokens: event.payload.maxTokens }),
        ...(signal !== undefined && { signal }),
      });
      return revision === undefined ? result : { ...result, promptRevision: revision };
    },
  });

  return { promptConfigKey, extractQuery };
});

export const AI_EXTRACT = aiExtractFeature.exports.extractQuery;
export const EXTRACT_SYSTEM_PROMPT_CONFIG = aiExtractFeature.exports.promptConfigKey;
