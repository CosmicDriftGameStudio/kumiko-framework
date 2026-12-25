// The two persisted shapes behind AI connections. The API key is a write-only field of the
// connection: ciphertext at rest, stripped from events and masked to true/null in every
// response. Only the server-side resolver reads the plaintext, through the executor.

import {
  createBooleanField,
  createEntity,
  createJsonbField,
  createNumberField,
  createSelectField,
  createTextField,
  createTimestampField,
} from "@cosmicdrift/kumiko-framework/engine";
import { CONNECTION_ERROR_REASONS, CONNECTION_KINDS, CONNECTION_STATUSES } from "../web.ts";

export const AI_CONNECTION_ENTITY = "ai-connection";
export const AI_MODEL_CATALOG_ENTITY = "ai-model-catalog";

export const aiConnectionEntity = createEntity({
  name: "ai-connection",
  description:
    "A tenant's connection to an AI provider: a display name, the kind of API it speaks (anthropic, openai, openai-compatible), an endpoint for compatible servers, the API key (write-only: reads only say whether one is set) and the result of the last model refresh.",
  table: "ai_connections",
  fields: {
    name: createTextField({
      required: true,
      sortable: true,
      personal: false,
      reason: "is_business_data",
    }),
    kind: createSelectField({
      options: CONNECTION_KINDS,
      required: true,
      display: "radio",
      personal: false,
      reason: "technical_reference",
    }),
    endpoint: createTextField({ personal: false, reason: "technical_reference" }),
    apiKey: createTextField({
      personal: "tenant",
      find: "secret",
      writeOnly: true,
      format: "password",
    }),
    /** OpenRouter `provider` object (zdr, data_collection, allow_fallbacks, order, only). */
    providerRouting: createJsonbField({ personal: false, reason: "technical_reference" }),
    /** EU only + ZDR required: only allow-listed EU endpoints, zdr and data_collection deny forced. */
    requireEuZdr: createBooleanField(),
    status: createSelectField({
      options: CONNECTION_STATUSES,
      required: true,
      default: "unchecked",
      optionTones: { connected: "ok", error: "bad", unchecked: "neutral" },
      personal: false,
      reason: "technical_reference",
    }),
    modelCount: createNumberField({ integer: true, min: 0 }),
    modelsRefreshedAt: createTimestampField(),
  },
});

export const aiModelCatalogEntity = createEntity({
  name: "ai-model-catalog",
  description:
    "The model listing last fetched for one connection (a tenant connection or a platform connection), with the models as the provider reports them, when it was fetched and whether the fetch worked.",
  table: "ai_model_catalogs",
  systemRowsReadable: true,
  fields: {
    connectionId: createTextField({
      required: true,
      sortable: true,
      personal: false,
      reason: "technical_reference",
    }),
    models: createJsonbField({ personal: false, reason: "technical_reference" }),
    refreshedAt: createTimestampField(),
    modelCount: createNumberField({ integer: true, min: 0 }),
    status: createSelectField({
      options: CONNECTION_STATUSES,
      required: true,
      default: "unchecked",
      personal: false,
      reason: "technical_reference",
    }),
    errorReason: createSelectField({
      options: CONNECTION_ERROR_REASONS,
      required: false,
      personal: false,
      reason: "technical_reference",
    }),
  },
  indexes: [
    {
      columns: ["tenantId", "connectionId"],
      unique: true,
      name: "ai_model_catalogs_tenant_connection_uniq",
    },
  ],
});
