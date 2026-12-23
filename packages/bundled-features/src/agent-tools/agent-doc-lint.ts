import type {
  FeatureDefinition,
  QueryHandlerDef,
  WriteHandlerDef,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  handlerDescriptionKey,
  handlerFieldLabelKey,
  handlerTitleKey,
  isAgentVisibleScreen,
  QnTypes,
  qn,
  resolveAgentExposure,
  toKebab,
} from "@cosmicdrift/kumiko-framework/engine";
import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
import { errorMessageOf } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import { systemOnlyPropertyNames } from "./handler-schema.ts";
import { localizedLabels } from "./labels.ts";
import type { RegistryManifestView } from "./types.ts";

export const AgentDocGapKinds = {
  handlerSchemaNotExpressible: "handler-schema-not-expressible",
  handlerWithoutDescription: "handler-without-description",
  customScreenWithoutDescription: "custom-screen-without-description",
  exposedEntityWithoutDescription: "exposed-entity-without-description",
  handlerWithoutTranslation: "handler-without-translation",
  handlerWithoutDescriptionTranslation: "handler-without-description-translation",
} as const;

export type AgentDocGapKind = (typeof AgentDocGapKinds)[keyof typeof AgentDocGapKinds];

export type AgentDocGap = {
  readonly qn: string;
  readonly feature: string;
  readonly kind: AgentDocGapKind;
  readonly message: string;
  readonly locale?: string;
};

// No shared screen-type union exists in the codebase to import (ScreenDefinition
// is a discriminated union keyed by inline string literals) — name the one
// value this lint cares about instead of comparing against a bare string.
const CUSTOM_SCREEN_TYPE = "custom";

const ENTITY_QN_SEGMENT = "entity";

const DESCRIPTION_FALLBACK_LOCALE = "en";

// agent-manifest.ts silently drops an exposed handler whose schema can't be
// converted; surface it here so the missing tool doesn't go unnoticed.
function schemaNotExpressibleGap(
  feature: FeatureDefinition,
  handlerQn: string,
  def: WriteHandlerDef | QueryHandlerDef,
  handlerNoun: string,
): AgentDocGap | undefined {
  try {
    z.toJSONSchema(def.schema, { io: "input" });
    return undefined;
  } catch (error) {
    return {
      qn: handlerQn,
      feature: feature.name,
      kind: AgentDocGapKinds.handlerSchemaNotExpressible,
      message: `This ${handlerNoun} is exposed to the AI agent but its input schema can't be converted to JSON Schema (${errorMessageOf(error)}), so it is left out of the agent manifest.`,
    };
  }
}

function handlerDocGapsOfKind(
  feature: FeatureDefinition,
  handlerKind: "write" | "query",
  // Set for the API docs: only these handlers are checked, and an agent opt-out
  // doesn't excuse them because the docs show every handler a token reaches.
  onlyQns?: ReadonlySet<string>,
): readonly AgentDocGap[] {
  const gaps: AgentDocGap[] = [];
  const handlers: Readonly<Record<string, WriteHandlerDef | QueryHandlerDef>> =
    (handlerKind === "write" ? feature.writeHandlers : feature.queryHandlers) ?? {};
  const handlerNoun = `${handlerKind} handler`;
  const isApiDocs = onlyQns !== undefined;
  for (const [name, def] of Object.entries(handlers)) {
    const handlerQn = qn(toKebab(feature.name), QnTypes[handlerKind], toKebab(name));
    if (onlyQns && !onlyQns.has(handlerQn)) continue;
    const isExposed = resolveAgentExposure(def, handlerKind).expose;
    if (isExposed || isApiDocs) {
      const schemaGap = schemaNotExpressibleGap(feature, handlerQn, def, handlerNoun);
      if (schemaGap) gaps.push(schemaGap);
    }
    const isOptedOut = !isApiDocs && def.agent?.expose === false;
    const isDescribed = def.description !== undefined && def.description.trim() !== "";
    if (isOptedOut || isDescribed) continue;
    gaps.push({
      qn: handlerQn,
      feature: feature.name,
      kind: AgentDocGapKinds.handlerWithoutDescription,
      message: isExposed
        ? `This ${handlerNoun} is exposed to the AI agent but has no usable description, so the agent sees an empty tool text — set a non-empty \`description\`, or \`agent: { expose: false }\` to opt out deliberately.`
        : `This ${handlerNoun} has no description, so it stays invisible to the AI agent — set \`description\` to expose it, or \`agent: { expose: false }\` to opt out deliberately.`,
    });
  }
  return gaps;
}

function handlerDocGaps(
  feature: FeatureDefinition,
  onlyQns?: ReadonlySet<string>,
): readonly AgentDocGap[] {
  return [
    ...handlerDocGapsOfKind(feature, "write", onlyQns),
    ...handlerDocGapsOfKind(feature, "query", onlyQns),
  ];
}

function screenDocGaps(feature: FeatureDefinition): readonly AgentDocGap[] {
  return Object.entries(feature.screens ?? {})
    .filter(
      ([, screen]) =>
        screen.type === CUSTOM_SCREEN_TYPE &&
        screen.description === undefined &&
        isAgentVisibleScreen(screen),
    )
    .map(([shortId]) => ({
      qn: qn(toKebab(feature.name), QnTypes.screen, toKebab(shortId)),
      feature: feature.name,
      kind: AgentDocGapKinds.customScreenWithoutDescription,
      message:
        "This custom screen has no description, so the AI agent can't tell what it's for — set `description` to explain it, or `agent: { expose: false }` to hide it from the agent deliberately.",
    }));
}

// The handlerEntityMappings record can't distinguish write from query
// namespaces (both share one short-name-keyed map), so both must be probed
// per mapped handler name.
function agentVisibleEntityNames(feature: FeatureDefinition): ReadonlySet<string> {
  const isExposed = (def: WriteHandlerDef | QueryHandlerDef | undefined, kind: "write" | "query") =>
    def !== undefined && resolveAgentExposure(def, kind).expose;
  const exposedMappings = Object.entries(feature.handlerEntityMappings ?? {}).filter(
    ([handlerName]) =>
      isExposed(feature.writeHandlers?.[handlerName], "write") ||
      isExposed(feature.queryHandlers?.[handlerName], "query"),
  );
  return new Set(exposedMappings.map(([, entityName]) => entityName));
}

function exposedEntityDocGaps(feature: FeatureDefinition): readonly AgentDocGap[] {
  const isUndescribed = (entityName: string) => {
    const entity = feature.entities?.[entityName];
    return entity !== undefined && entity.description === undefined;
  };
  return [...agentVisibleEntityNames(feature)].filter(isUndescribed).map((entityName) => ({
    // Registry keeps entities under their raw, non-kebab name (unlike
    // handlers/screens) — qn() would throw on a camelCase segment.
    qn: `${toKebab(feature.name)}:${ENTITY_QN_SEGMENT}:${entityName}`,
    feature: feature.name,
    kind: AgentDocGapKinds.exposedEntityWithoutDescription,
    message:
      "This entity is reachable through an agent-visible handler, but the agent can't explain its schema — set `description` to describe it.",
  }));
}

function actionFormHandlerQns(features: readonly FeatureDefinition[]): ReadonlySet<string> {
  const screens = features.flatMap((feature) => Object.values(feature.screens ?? {}));
  return new Set(
    screens.flatMap((screen) => (screen.type === "actionForm" ? [screen.handler] : [])),
  );
}

function agentVisibleInputFieldNames(schema: z.ZodType): readonly string[] {
  if (!(schema instanceof z.ZodObject)) return [];
  const fieldNames = Object.keys(schema.shape);
  try {
    const systemOnly = new Set(systemOnlyPropertyNames(z.toJSONSchema(schema, { io: "input" })));
    return fieldNames.filter((field) => !systemOnly.has(field));
  } catch {
    // skip: a schema without JSON Schema form is reported as its own gap kind
    return fieldNames;
  }
}

function translationGapsOfFeature(
  feature: FeatureDefinition,
  coveredHandlerQns: ReadonlySet<string>,
  translated: ReadonlySet<string>,
): readonly AgentDocGap[] {
  return Object.entries(feature.writeHandlers ?? {}).flatMap(([name, def]) => {
    if (!resolveAgentExposure(def, "write").expose) return [];
    if (feature.handlerEntityMappings?.[name] !== undefined) return [];
    const handlerQn = qn(toKebab(feature.name), QnTypes.write, toKebab(name));
    if (coveredHandlerQns.has(handlerQn)) return [];
    const fieldKeys = agentVisibleInputFieldNames(def.schema).map((field) =>
      handlerFieldLabelKey(handlerQn, field),
    );
    const missing = [handlerTitleKey(handlerQn), ...fieldKeys].filter(
      (key) => !translated.has(key),
    );
    if (missing.length === 0) return [];
    return {
      qn: handlerQn,
      feature: feature.name,
      kind: AgentDocGapKinds.handlerWithoutTranslation,
      message: `This write handler has no entity and no actionForm screen, so its title and field labels can only come from translations — missing keys: ${missing.join(", ")}.`,
    };
  });
}

// Map/Record iteration follows feature-mount order; the result must not
// depend on it (mirrors agent-manifest.ts's sortedByKey rationale).
function sortedByQn(gaps: readonly AgentDocGap[]): readonly AgentDocGap[] {
  return [...gaps].sort(
    (a, b) => compareByCodepoint(a.qn, b.qn) || compareByCodepoint(a.locale ?? "", b.locale ?? ""),
  );
}

export function findAgentDocGaps(features: readonly FeatureDefinition[]): readonly AgentDocGap[] {
  return sortedByQn(
    features.flatMap((feature) => [
      ...handlerDocGaps(feature),
      ...screenDocGaps(feature),
      ...exposedEntityDocGaps(feature),
    ]),
  );
}

/** Description and schema gaps of exactly the handlers the API docs list. */
export function findApiDocHandlerGaps(
  features: readonly FeatureDefinition[],
  handlerQns: ReadonlySet<string>,
): readonly AgentDocGap[] {
  return sortedByQn(features.flatMap((feature) => handlerDocGaps(feature, handlerQns)));
}

// The client merges every feature's translations verbatim (no feature prefix), so a
// fully spelled-out key counts from whichever feature registers it: an app labels the
// handlers a bundled feature derives from its config, e.g. template-resolver's `<id>-set`.
function verbatimTranslationKeys(features: readonly FeatureDefinition[]): ReadonlySet<string> {
  return new Set(features.flatMap((feature) => Object.keys(feature.translations ?? {})));
}

// Kept out of findAgentDocGaps because the agent-manifest guard reports those gaps separately; `kumiko agent lint` fails on both.
export function findHandlerTranslationGaps(
  features: readonly FeatureDefinition[],
): readonly AgentDocGap[] {
  const coveredHandlerQns = actionFormHandlerQns(features);
  const translated = verbatimTranslationKeys(features);
  return sortedByQn(
    features.flatMap((feature) => translationGapsOfFeature(feature, coveredHandlerQns, translated)),
  );
}

// "en" is skipped because the docs fall back to the handler's `description` for it.
// Advisory like findHandlerTranslationGaps: not part of findAgentDocGaps.
export function findDescriptionTranslationGaps(
  registry: Pick<RegistryManifestView, "getAllTranslations">,
  options: { readonly handlerQns: readonly string[]; readonly locales: readonly string[] },
): readonly AgentDocGap[] {
  const translations = registry.getAllTranslations();
  const gaps = options.handlerQns.flatMap((handlerQn) => {
    const key = handlerDescriptionKey(handlerQn);
    const labels = localizedLabels(translations, key);
    const isMissing = (locale: string) =>
      locale !== DESCRIPTION_FALLBACK_LOCALE &&
      (labels[locale] === undefined || labels[locale] === "");
    return options.locales.filter(isMissing).map((locale) => ({
      qn: handlerQn,
      feature: handlerQn.split(":")[0] ?? handlerQn,
      kind: AgentDocGapKinds.handlerWithoutDescriptionTranslation,
      locale,
      message: `No \`${locale}\` translation under ${key}.`,
    }));
  });
  return sortedByQn(gaps);
}

export function formatAgentDocGap(gap: AgentDocGap): string {
  return `${gap.qn} — ${gap.message}`;
}
