// Which connections and models can do which job. One implementation behind the select options of
// the standard models, the prompt editor's catalog and the capability availability.

import type { AiProviderContext } from "../ai-provider-context.ts";
import { allowedPlatformModels } from "../foundation-options.ts";
import { type CatalogCapabilities, modelServesModality } from "../providers/model-serving.ts";
import {
  type AiCapability,
  type AiModality,
  type ConnectionKind,
  isConnectionKind,
} from "../web.ts";
import { modelScopeFor } from "./catalog.ts";
import { endpointWithoutCredentials } from "./endpoint.ts";
import { foundationTextKey, platformSlotById } from "./platform.ts";
import {
  mountedPlugins,
  type ProviderExtensionName,
  type ProviderModelSurface,
} from "./plugins.ts";
import {
  credentiallessSummaries,
  listConnectionSummaries,
  listInvalidPlatformSlots,
} from "./resolver.ts";
import { operatorConfigText } from "./standard-model-lock.ts";
import type { CatalogModelRecord, ConnectionSummary } from "./types.ts";

export function modalityOfCapability(capability: AiCapability): AiModality {
  return capability === "image" ? "text" : capability;
}

export function extensionOfModality(modality: AiModality): ProviderExtensionName {
  switch (modality) {
    case "text":
      return "llmProvider";
    case "transcription":
      return "transcribeProvider";
    case "speech":
      return "speechProvider";
  }
}

function pluginFor(
  ctx: AiProviderContext,
  modality: AiModality,
  kind: string,
): ProviderModelSurface<CatalogCapabilities> | undefined {
  return mountedPlugins<ProviderModelSurface<CatalogCapabilities>>(
    ctx.registry,
    extensionOfModality(modality),
  ).get(kind);
}

function hasModalityData(catalog: readonly CatalogModelRecord[]): boolean {
  return catalog.some((model) => model.inputModalities !== undefined);
}

function acceptsImages(model: CatalogModelRecord): boolean {
  return model.inputModalities?.includes("image") === true;
}

async function serves(
  ctx: AiProviderContext,
  tenantId: string,
  connection: ConnectionSummary,
  capability: AiCapability,
): Promise<boolean> {
  const modality = modalityOfCapability(capability);
  const plugin = pluginFor(ctx, modality, connection.kind);
  if (!plugin) return false;
  switch (connection.kind) {
    case "anthropic":
      return capability === "text" || capability === "image";
    case "openai":
      return true;
    case "openai-compatible": {
      const scope = await modelScopeFor(ctx, tenantId, connection.id);
      if (capability === "text") return true;
      if (capability === "image") {
        return scope.catalog?.some(acceptsImages) === true;
      }
      return (await plugin.modelsFor(ctx, scope)).length > 0;
    }
    default:
      // A credential-less adapter (the mock) serves what it registered for.
      return true;
  }
}

/** Every connection a tenant can reference: its own, the visible platform ones, mounted keyless adapters. */
async function knownConnections(
  ctx: AiProviderContext,
  tenantId: string,
  platformOnly: boolean,
): Promise<readonly ConnectionSummary[]> {
  const all = [...(await listConnectionSummaries(ctx, tenantId)), ...credentiallessSummaries(ctx)];
  // The system-wide default is shared by tenants, so it can only point at what every tenant sees.
  return platformOnly ? all.filter((connection) => !isOwnConnection(ctx, connection)) : all;
}

function isOwnConnection(ctx: AiProviderContext, connection: ConnectionSummary): boolean {
  return (
    !connection.isPlatform &&
    !credentiallessSummaries(ctx).some((keyless) => keyless.id === connection.id)
  );
}

/** Connections a tenant can pick for a capability: its own, the visible platform ones, mounted keyless adapters. */
export async function connectionsServing(
  ctx: AiProviderContext,
  tenantId: string,
  capability: AiCapability,
  platformOnly = false,
): Promise<readonly ConnectionSummary[]> {
  const all = await knownConnections(ctx, tenantId, platformOnly);
  const flags = await Promise.all(
    all.map((connection) => serves(ctx, tenantId, connection, capability)),
  );
  return all.filter((_, index) => flags[index] === true);
}

export type SelectOption = {
  readonly value: string;
  readonly label: string;
  readonly description?: string;
  readonly group?: string;
};

/** A leading "no choice" row; selects have no empty label of their own. */
function withEmptyRow(
  rows: readonly SelectOption[],
  emptyLabel: string | undefined,
): readonly SelectOption[] {
  return emptyLabel === undefined ? rows : [{ value: "", label: emptyLabel }, ...rows];
}

const OWN_GROUP = { de: "Eigene", en: "Own", es: "Propias" } as const;

const PLATFORM_LABEL_PREFIX = {
  de: "Plattform",
  en: "Platform",
  es: "Plataforma",
} as const;

function isPlatformLabelLanguage(value: string): value is keyof typeof PLATFORM_LABEL_PREFIX {
  return value in PLATFORM_LABEL_PREFIX;
}

/** "Plattform: Anthropic": a platform entry must be recognisable in a select next to own ones. */
export function platformLabel(ctx: AiProviderContext, name: string): string {
  return `${PLATFORM_LABEL_PREFIX[localeLanguage(ctx)]}: ${name}`;
}

const COMPATIBLE_KIND_LABEL = {
  de: "OpenAI-kompatibel",
  en: "OpenAI-compatible",
  es: "Compatible con OpenAI",
} as const;

function kindLabel(ctx: AiProviderContext, kind: ConnectionKind): string {
  if (kind === "openai-compatible") return COMPATIBLE_KIND_LABEL[localeLanguage(ctx)];
  return kind === "openai" ? "OpenAI" : "Anthropic";
}

/** The kind, or the address for a tenant's own compatible server (never a platform one's: it stays internal). */
function connectionDescription(
  ctx: AiProviderContext,
  connection: ConnectionSummary,
): string | undefined {
  if (
    connection.kind === "openai-compatible" &&
    !connection.isPlatform &&
    connection.endpoint !== undefined
  ) {
    return endpointWithoutCredentials(connection.endpoint) ?? undefined;
  }
  return isConnectionKind(connection.kind) ? kindLabel(ctx, connection.kind) : undefined;
}

const UNCONFIRMED_BY_LISTING = {
  de: "Modellliste bestätigt das nicht",
  en: "The model list does not confirm this",
  es: "La lista de modelos no lo confirma",
} as const;

function localeLanguage(ctx: AiProviderContext): keyof typeof UNCONFIRMED_BY_LISTING {
  const language = ("locale" in ctx ? ctx.locale : "en").slice(0, 2).toLowerCase();
  return isPlatformLabelLanguage(language) ? language : "en";
}

function optionOf(
  ctx: AiProviderContext,
  connection: ConnectionSummary,
  description: string | undefined,
): SelectOption {
  return {
    value: connection.id,
    label: connection.isPlatform ? platformLabel(ctx, connection.name) : connection.name,
    ...(description !== undefined && { description }),
    group: connection.isPlatform
      ? PLATFORM_LABEL_PREFIX[localeLanguage(ctx)]
      : OWN_GROUP[localeLanguage(ctx)],
  };
}

const UNAVAILABLE_PLATFORM_SUFFIX = {
  noKey: { de: "kein Schlüssel", en: "no key", es: "sin clave" },
  invalidAddress: { de: "Adresse ungültig", en: "address invalid", es: "dirección no válida" },
} as const;

const NOT_SHARED_BY_ALL_TENANTS = {
  de: "gehört nur diesem Mandanten",
  en: "belongs to this tenant only",
  es: "pertenece solo a este inquilino",
} as const;

const UNKNOWN_CONNECTION_LABEL = {
  de: "Unbekannte Verbindung",
  en: "Unknown connection",
  es: "Conexión desconocida",
} as const;

/** A stored value the caller cannot pick right now still gets a label instead of its raw id. */
async function unavailableOption(ctx: AiProviderContext, value: string): Promise<SelectOption> {
  const language = localeLanguage(ctx);
  const slot = platformSlotById(value);
  if (slot === undefined) return { value, label: UNKNOWN_CONNECTION_LABEL[language] };
  const addressInvalid = (await listInvalidPlatformSlots(ctx)).some(
    (invalid) => invalid.slot.id === slot.id,
  );
  const suffix = UNAVAILABLE_PLATFORM_SUFFIX[addressInvalid ? "invalidAddress" : "noKey"][language];
  return {
    value,
    label: `${platformLabel(ctx, slot.name)} (${suffix})`,
    group: PLATFORM_LABEL_PREFIX[language],
  };
}

export type ConnectionOptionsRequest = {
  readonly emptyLabel?: string | undefined;
  /** The value the field holds now: kept as an option, with its label, even when the listing cannot confirm it. */
  readonly selected?: string | undefined;
  /** Only platform connections and keyless adapters (the system-wide default). */
  readonly platformOnly?: boolean | undefined;
};

// The form cannot pass its own field value to the query (the boot validator rejects a self reference), so the server reads it.
async function configuredConnection(
  ctx: AiProviderContext,
  tenantId: string,
  capability: AiCapability,
  platformOnly: boolean,
): Promise<string | undefined> {
  // The system-wide default edits the operator's value, not the caller's tenant override.
  if (platformOnly) return operatorConfigText(ctx, tenantId, `${capability}Connection`);
  const value = await ctx.config?.(foundationTextKey(`${capability}Connection`));
  return typeof value === "string" ? value.trim() : undefined;
}

/** Why a stored connection is missing from the listing: a system-wide default cannot offer a tenant's own one. */
function unlistedReason(
  ctx: AiProviderContext,
  connection: ConnectionSummary,
  platformOnly: boolean,
): string {
  const language = localeLanguage(ctx);
  return platformOnly && isOwnConnection(ctx, connection)
    ? NOT_SHARED_BY_ALL_TENANTS[language]
    : UNCONFIRMED_BY_LISTING[language];
}

export async function connectionOptions(
  ctx: AiProviderContext,
  tenantId: string,
  capability: AiCapability,
  request: ConnectionOptionsRequest = {},
): Promise<readonly SelectOption[]> {
  const platformOnly = request.platformOnly === true;
  const connections = await connectionsServing(ctx, tenantId, capability, platformOnly);
  const options = connections.map((connection) =>
    optionOf(ctx, connection, connectionDescription(ctx, connection)),
  );
  const selected =
    request.selected ?? (await configuredConnection(ctx, tenantId, capability, platformOnly));
  if (selected !== undefined && selected !== "" && !connections.some((c) => c.id === selected)) {
    const known = (await knownConnections(ctx, tenantId, false)).find(
      (connection) => connection.id === selected,
    );
    options.push(
      known
        ? optionOf(ctx, known, unlistedReason(ctx, known, platformOnly))
        : await unavailableOption(ctx, selected),
    );
  }
  return withEmptyRow(options, request.emptyLabel);
}

export type ConnectionModels = {
  readonly models: readonly string[];
  readonly capabilities: Readonly<Record<string, CatalogCapabilities>>;
};

/** The models of one connection that can do the capability's job, with their capabilities. */
export async function modelsOfConnection(
  ctx: AiProviderContext,
  tenantId: string,
  connection: ConnectionSummary,
  capability: AiCapability,
  platformOnly = false,
): Promise<ConnectionModels> {
  const modality = modalityOfCapability(capability);
  const plugin = pluginFor(ctx, modality, connection.kind);
  if (!plugin) return { models: [], capabilities: {} };
  const scope = await modelScopeFor(ctx, tenantId, connection.id);
  const imageOnly =
    capability === "image" && scope.catalog !== undefined && hasModalityData(scope.catalog);
  const imageModels = new Set(
    imageOnly ? scope.catalog?.filter(acceptsImages).map((model) => model.id) : [],
  );
  const allowedOnPlatform =
    connection.isPlatform && !platformOnly
      ? await allowedPlatformModels(ctx, tenantId, modality)
      : undefined;
  const offered = (await plugin.modelsFor(ctx, scope)).filter(
    (model) =>
      (!imageOnly || imageModels.has(model)) &&
      (allowedOnPlatform === undefined || allowedOnPlatform.includes(model)),
  );
  const capabilities: Record<string, CatalogCapabilities> = {};
  const models: string[] = [];
  for (const model of offered) {
    const found = await plugin.capabilitiesFor(ctx, scope, model);
    if (found !== undefined && modelServesModality(modality, found)) {
      capabilities[model] = found;
      models.push(model);
    }
  }
  return { models, capabilities };
}

export type ModelOptionsRequest = {
  /** Empty counts as missing and offers no model: a submit with a model but no connection is a 422. */
  readonly connectionId?: string | undefined;
  readonly emptyLabel?: string | undefined;
  /** The model list of a platform connection is not narrowed by a tenant's allow-list. */
  readonly platformOnly?: boolean | undefined;
};

export async function modelOptions(
  ctx: AiProviderContext,
  tenantId: string,
  capability: AiCapability,
  request: ModelOptionsRequest,
): Promise<readonly SelectOption[]> {
  const platformOnly = request.platformOnly === true;
  const serving = await connectionsServing(ctx, tenantId, capability, platformOnly);
  const chosen = serving.filter((candidate) => candidate.id === request.connectionId);
  const models = new Set<string>();
  for (const connection of chosen) {
    for (const model of (
      await modelsOfConnection(ctx, tenantId, connection, capability, platformOnly)
    ).models) {
      models.add(model);
    }
  }
  return withEmptyRow(
    [...models].map((model) => ({ value: model, label: model })),
    request.emptyLabel,
  );
}
