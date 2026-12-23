import { buildMetricName, validateMetricName } from "../observability/metric-validator.ts";
import { claimEntityTable } from "./registry-ingest-tables.ts";
import { qualify, type RegistryState } from "./registry-state.ts";
import type { FeatureDefinition } from "./types/index.ts";

export function populateFeatureCore(state: RegistryState, feature: FeatureDefinition): void {
  if (state.featureMap.has(feature.name)) {
    throw new Error(`Duplicate feature: "${feature.name}"`);
  }
  state.featureMap.set(feature.name, feature);
  populateEntities(state, feature);
  populateRelations(state, feature);
}

// Entity names are not prefixed, so they must be globally unique.
function populateEntities(state: RegistryState, feature: FeatureDefinition): void {
  for (const [name, entity] of Object.entries(feature.entities ?? {})) {
    if (state.entityMap.has(name)) {
      throw new Error(`Duplicate entity: "${name}" (registered by multiple features)`);
    }
    state.entityMap.set(name, entity);
    claimEntityTable(state, { featureName: feature.name, name, definition: entity });
  }
}

// Several features may add relations to one entity, but not under the same name.
function populateRelations(state: RegistryState, feature: FeatureDefinition): void {
  for (const [entityName, rels] of Object.entries(feature.relations ?? {})) {
    const existing = state.relationMap.get(entityName) ?? {};
    for (const [relName, relDef] of Object.entries(rels)) {
      if (existing[relName]) {
        throw new Error(
          `Duplicate relation: "${entityName}.${relName}" (registered by multiple features)`,
        );
      }
      existing[relName] = relDef;
    }
    state.relationMap.set(entityName, existing);
  }
}

export function populateHandlers(state: RegistryState, feature: FeatureDefinition): void {
  const register = <T extends { readonly name: string }>(
    kind: "write" | "query" | "stream",
    declared: Readonly<Record<string, T>> | undefined,
    registered: Map<string, T>,
  ): void => {
    for (const [name, handler] of Object.entries(declared ?? {})) {
      const qualified = qualify(feature.name, kind, name);
      if (registered.has(qualified)) {
        throw new Error(
          `Duplicate ${kind} handler: "${qualified}" (registered by multiple features)`,
        );
      }
      registered.set(qualified, { ...handler, name: qualified });
      state.handlerFeatureMap.set(qualified, feature.name);
    }
  };
  register("write", feature.writeHandlers, state.writeHandlerMap);
  register("query", feature.queryHandlers, state.queryHandlerMap);
  register("stream", feature.streamHandlers, state.streamHandlerMap);
}

export function populateConfigKeys(state: RegistryState, feature: FeatureDefinition): void {
  for (const [key, keyDef] of Object.entries(feature.configKeys ?? {})) {
    const qualifiedKey = qualify(feature.name, "config", key);
    if (state.configKeyMap.has(qualifiedKey)) {
      throw new Error(`Duplicate config key: "${qualifiedKey}" (registered by multiple features)`);
    }
    state.configKeyMap.set(qualifiedKey, keyDef);
  }
}

// Migrations stay keyed by short name on the feature; buildEventUpcasterChains stitches them
// once every feature is ingested.
export function populateEvents(state: RegistryState, feature: FeatureDefinition): void {
  for (const [eventName, eventDef] of Object.entries(feature.events ?? {})) {
    const qualified = qualify(feature.name, "event", eventName);
    state.eventMap.set(qualified, { ...eventDef, name: qualified });
  }
}

export function populateExtensionsAndSeeds(state: RegistryState, feature: FeatureDefinition): void {
  for (const [extName, extDef] of Object.entries(feature.registrarExtensions ?? {})) {
    if (state.extensionMap.has(extName)) {
      throw new Error(
        `Duplicate registrar extension: "${extName}" (registered by multiple features)`,
      );
    }
    state.extensionMap.set(extName, extDef);
  }
  // The owner lets readiness gating map a registration back to the feature's config keys + secrets.
  state.extensionUsages.push(
    ...(feature.extensionUsages ?? []).map((u) => ({ ...u, featureName: feature.name })),
  );
  populateExtensionSelectors(state, feature);
  state.allReferenceData.push(...(feature.referenceData ?? []));
  state.allConfigSeeds.push(...(feature.configSeeds ?? []));
}

function populateExtensionSelectors(state: RegistryState, feature: FeatureDefinition): void {
  for (const sel of feature.extensionSelectors ?? []) {
    if (state.extensionSelectorMap.has(sel.extensionName)) {
      throw new Error(
        `Duplicate extension selector for "${sel.extensionName}" ` +
          `(feature "${feature.name}") — one owning feature declares the selector.`,
      );
    }
    state.extensionSelectorMap.set(sel.extensionName, sel.qualifiedKey);
    if (sel.panels !== undefined) {
      state.extensionSelectorPanelsMap.set(sel.extensionName, sel.panels);
    }
  }
}

export function populateMetricsAndSecrets(state: RegistryState, feature: FeatureDefinition): void {
  populateMetrics(state, feature);
  populateSecrets(state, feature);
}

function populateMetrics(state: RegistryState, feature: FeatureDefinition): void {
  for (const [shortName, def] of Object.entries(feature.metrics ?? {})) {
    const fullName = buildMetricName(feature.name, shortName);
    validateMetricName(fullName, def.type);
    if (state.metricMap.has(fullName)) {
      throw new Error(
        `[Kumiko Observability] Metric "${fullName}" registered multiple times ` +
          `(Feature: ${feature.name}). Metric names must be globally unique.`,
      );
    }
    state.metricMap.set(fullName, { ...def, featureName: feature.name });
  }
}

// Already qualified by defineFeature, but an extension could register into another feature's namespace.
function populateSecrets(state: RegistryState, feature: FeatureDefinition): void {
  for (const def of Object.values(feature.secretKeys ?? {})) {
    if (state.secretKeyMap.has(def.qualifiedName)) {
      throw new Error(
        `[Kumiko Secrets] Secret key "${def.qualifiedName}" registered multiple times. ` +
          "Secret names must be globally unique across features.",
      );
    }
    state.secretKeyMap.set(def.qualifiedName, def);
  }
  for (const def of Object.values(feature.secretNamespaces ?? {})) {
    if (state.secretNamespaceMap.has(def.qualifiedPrefix)) {
      throw new Error(
        `[Kumiko Secrets] Secret namespace "${def.qualifiedPrefix}" registered multiple times. ` +
          "Namespace prefixes must be globally unique across features.",
      );
    }
    state.secretNamespaceMap.set(def.qualifiedPrefix, def);
  }
}

export function populateClaimsAndAuth(state: RegistryState, feature: FeatureDefinition): void {
  const declaredKeys = populateClaimKeys(state, feature);
  // Registration order is preserved. The feature name travels with the hook so the resolver can
  // prefix keys at merge time, and `declaredKeys` lets it warn on undeclared ones.
  state.authClaimsHooks.push(
    ...(feature.authClaimsHooks ?? []).map((fn) => ({
      featureName: feature.name,
      fn,
      ...(declaredKeys && { declaredKeys }),
    })),
  );
}

// Undefined for a feature without claim keys: the undeclared-key warning is opt-in.
function populateClaimKeys(
  state: RegistryState,
  feature: FeatureDefinition,
): Set<string> | undefined {
  const declaredShortNames = new Set<string>();
  for (const def of Object.values(feature.claimKeys ?? {})) {
    if (state.claimKeyMap.has(def.qualifiedName)) {
      throw new Error(
        `[Kumiko ClaimKeys] Claim key "${def.qualifiedName}" registered multiple times. ` +
          "Claim short-names must be globally unique across features.",
      );
    }
    state.claimKeyMap.set(def.qualifiedName, def);
    declaredShortNames.add(def.shortName);
  }
  return declaredShortNames.size > 0 ? declaredShortNames : undefined;
}
