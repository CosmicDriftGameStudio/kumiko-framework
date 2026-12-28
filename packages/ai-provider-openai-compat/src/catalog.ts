// The generic model listing of an OpenAI-style `/models` endpoint. OpenAI itself reports only ids;
// OpenRouter also reports architecture (input/output modalities), supported parameters and the
// output-token limit and the context length, which the capability mapping uses when present. A backend that reports
// nothing but ids yields records without metadata, never a guess.

import {
  type CatalogModelRecord,
  ModelListingHttpError,
  type ProviderRoute,
  withoutTrailingSlashes,
} from "@cosmicdrift/kumiko-ai-foundation";
import { parseJsonOrThrow } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";
import { readTextCapped } from "./response-cap.ts";

const listedModelSchema = z.looseObject({
  id: z.string().min(1),
  architecture: z
    .looseObject({
      input_modalities: z.array(z.string()).optional(),
      output_modalities: z.array(z.string()).optional(),
    })
    .optional(),
  supported_parameters: z.array(z.string()).optional(),
  context_length: z.number().nullish(),
  top_provider: z.looseObject({ max_completion_tokens: z.number().nullish() }).nullish(),
});
const listingSchema = z.looseObject({ data: z.array(listedModelSchema) });

type ListedModel = z.infer<typeof listedModelSchema>;

function recordOf(model: ListedModel): CatalogModelRecord {
  const maxCompletionTokens = model.top_provider?.max_completion_tokens;
  return {
    id: model.id,
    inputModalities: model.architecture?.input_modalities,
    outputModalities: model.architecture?.output_modalities,
    supportedParameters: model.supported_parameters,
    maxCompletionTokens: maxCompletionTokens ?? undefined,
    contextLength: model.context_length ?? undefined,
  };
}

/** Parses a `/models` response body; throws when it has no `data` list. */
export function parseModelListing(body: unknown): readonly CatalogModelRecord[] {
  const parsed = listingSchema.safeParse(body);
  if (!parsed.success) throw new Error("model listing answered with an unexpected shape");
  return parsed.data.data.map(recordOf);
}

const EXTRA_OUTPUT_MODALITIES = ["transcription", "speech"] as const;

async function fetchListing(
  fetchImpl: typeof fetch,
  base: string,
  route: ProviderRoute,
  query: string,
): Promise<readonly CatalogModelRecord[]> {
  const response = await fetchImpl(`${base}/models${query}`, {
    headers: route.apiKey ? { Authorization: `Bearer ${route.apiKey}` } : {},
  });
  if (!response.ok) throw new ModelListingHttpError(response.status);
  const listing = await readTextCapped(response, "model listing");
  return parseModelListing(parseJsonOrThrow<unknown>(listing, "model listing"));
}

function reportsModalities(models: readonly CatalogModelRecord[]): boolean {
  return models.some((model) => model.outputModalities !== undefined);
}

/**
 * Fetches the listing of one connection. A backend that reports modalities (OpenRouter) hides its
 * audio models from the plain listing, so those are asked for with `output_modalities`; a backend
 * that does not report them is never asked, so an Ollama or OpenAI endpoint sees one request.
 */
export async function listOpenAiStyleModels(
  endpoint: string,
  route: ProviderRoute,
  fetchImpl: typeof fetch,
): Promise<readonly CatalogModelRecord[]> {
  const base = withoutTrailingSlashes(endpoint);
  const all = await fetchListing(fetchImpl, base, route, "");
  if (!reportsModalities(all)) return all;
  const extras = await Promise.all(
    EXTRA_OUTPUT_MODALITIES.map((modality) =>
      fetchListing(fetchImpl, base, route, `?output_modalities=${modality}`),
    ),
  );
  const seen = new Set(all.map((model) => model.id));
  return [...all, ...extras.flat().filter((model) => !seen.has(model.id) && seen.add(model.id))];
}
