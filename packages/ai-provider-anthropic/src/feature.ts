// kumiko-feature-version: 1
//
// ai-provider-anthropic — concrete Anthropic-SDK-implementation for the ai-foundation plugin-API.
//
// This feature only registers the adapter for connections of kind "anthropic" at ai-foundation's
// `llmProvider` extension point. Keys, endpoints and the choice of model live in ai-foundation
// (AI connections and the standard models); `build` receives the finished route.

import type {
  CatalogModelRecord,
  LLMProviderPlugin,
  ModelCapabilities,
  ProviderRoute,
} from "@cosmicdrift/kumiko-ai-foundation";
import {
  ModelListingHttpError,
  refuseUnroutableEuZdrRequest,
  withoutTrailingSlashes,
} from "@cosmicdrift/kumiko-ai-foundation";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { readResponseCapped } from "@cosmicdrift/kumiko-framework/http";
import { parseJsonOrThrow } from "@cosmicdrift/kumiko-framework/utils";
import {
  anthropicModelPrefixes,
  createAnthropicProvider,
  DEFAULT_ANTHROPIC_MODEL,
  DEFAULT_BASE_URL,
  resolveModelCapabilities,
} from "./anthropic.ts";

const FEATURE_NAME = "ai-provider-anthropic";
const CONNECTION_KIND = "anthropic";
const ANTHROPIC_API_VERSION = "2023-06-01";
const MODELS_PAGE_LIMIT = 1000;
const MAX_MODEL_LISTING_BYTES = 16 * 1024 * 1024;

function modelIdsOf(body: unknown): readonly string[] | undefined {
  if (typeof body !== "object" || body === null || !("data" in body) || !Array.isArray(body.data)) {
    return undefined;
  }
  const ids: string[] = [];
  for (const entry of body.data) {
    if (
      typeof entry === "object" &&
      entry !== null &&
      "id" in entry &&
      typeof entry.id === "string"
    ) {
      ids.push(entry.id);
    }
  }
  return ids;
}

async function listAnthropicModels(
  route: ProviderRoute,
  fetchImpl: typeof fetch,
): Promise<readonly CatalogModelRecord[]> {
  const base = withoutTrailingSlashes(route.endpoint ?? DEFAULT_BASE_URL);
  const response = await fetchImpl(`${base}/v1/models?limit=${MODELS_PAGE_LIMIT}`, {
    headers: {
      "anthropic-version": ANTHROPIC_API_VERSION,
      ...(route.apiKey !== undefined && { "x-api-key": route.apiKey }),
    },
  });
  if (!response.ok) throw new ModelListingHttpError(response.status);
  const body = await readResponseCapped(response, MAX_MODEL_LISTING_BYTES);
  if (body.kind === "too-large") {
    throw new Error(`model listing exceeds ${MAX_MODEL_LISTING_BYTES} bytes`);
  }
  const listing = parseJsonOrThrow<unknown>(new TextDecoder().decode(body.bytes), "model listing");
  const ids = modelIdsOf(listing);
  if (ids === undefined) throw new Error("model listing answered with an unexpected shape");
  return ids.map((id) => ({ id, inputModalities: ["text", "image"] }));
}

export function createAiProviderAnthropicFeature() {
  return defineFeature(FEATURE_NAME, (r) => {
    r.describe(
      'Registers the Anthropic Claude models as the `"anthropic"` adapter in ai-foundation. Owns the `@anthropic-ai/sdk` dependency; the API key and the choice of model live in ai-foundation (an AI connection of kind "anthropic", the standard models).',
    );
    r.requires({ features: ["ai-foundation"] });

    const plugin: LLMProviderPlugin = {
      build: async (_ctx, _tenantId, overrides, route) => {
        refuseUnroutableEuZdrRequest(route, "an Anthropic request");
        return createAnthropicProvider({
          apiKey: route.apiKey ?? null,
          ...(route.endpoint !== undefined && { baseURL: route.endpoint }),
          model: overrides.model,
        });
      },
      // A listed id outside the capability table (a model released after this table) is rejected
      // before any call: the table decides what the SDK mapping can serve.
      capabilitiesFor: async (_ctx, _scope, model): Promise<ModelCapabilities | undefined> =>
        resolveModelCapabilities(model),
      modelsFor: async (_ctx, scope) =>
        scope.catalog === undefined
          ? anthropicModelPrefixes()
          : scope.catalog.map((entry) => entry.id).filter((id) => resolveModelCapabilities(id)),
      defaultModel: DEFAULT_ANTHROPIC_MODEL,
      defaultEndpoint: DEFAULT_BASE_URL,
      listModels: listAnthropicModels,
    };
    r.applyExtension({ name: "llmProvider", entity: CONNECTION_KIND, ...plugin });
  });
}

export const aiProviderAnthropicFeature = createAiProviderAnthropicFeature();
