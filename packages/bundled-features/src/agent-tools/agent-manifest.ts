import type {
  AccessRule,
  QueryHandlerDef,
  TranslationKeys,
  WorkspaceDefinition,
  WriteHandlerDef,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  hasAccess,
  isAgentVisibleScreen,
  resolveAgentExposure,
} from "@cosmicdrift/kumiko-framework/engine";
import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
import { handlerInputJsonSchema } from "./handler-schema.ts";
import { entryAsLabels, labelsForSuffix, pickLabel, screenTitleLabels } from "./labels.ts";
import { recordManifestDenyQns } from "./manifest-deny-qns.ts";
import { reachableQueryEntity } from "./entity-tools.ts";
import type {
  AgentManifest,
  AgentManifestEntity,
  AgentManifestFeature,
  AgentManifestField,
  AgentManifestHandler,
  AgentManifestNav,
  AgentManifestOptions,
  AgentManifestScreen,
  AgentManifestWorkspace,
  RegistryManifestView,
} from "./types.ts";

function labelProp(
  labels: Readonly<Record<string, string>>,
  locale: string,
): { readonly label?: string } {
  const label = pickLabel(labels, locale);
  return label === undefined ? {} : { label };
}

/** Nav/screen/workspace gating is opt-in: no rule means visible to everyone
 *  (NavDefinition.access). Handlers are the opposite — `hasAccess` is
 *  default-deny there. */
function uiVisible(access: AccessRule | undefined, roles: readonly string[]): boolean {
  return access === undefined || hasAccess({ roles }, access);
}

function dedupeSorted(values: readonly string[]): readonly string[] {
  return [...new Set(values)].sort(compareByCodepoint);
}

// Map iteration follows the feature-mount order; the manifest must not depend on it.
function sortedByKey<T>(items: readonly T[], key: (item: T) => string): readonly T[] {
  return [...items].sort((a, b) => compareByCodepoint(key(a), key(b)));
}

function visibleWorkspaceIds(
  workspaceIds: readonly string[] | undefined,
  workspaces: ReadonlyMap<string, WorkspaceDefinition>,
  roles: readonly string[],
): readonly string[] {
  if (!workspaceIds) return [];
  return dedupeSorted(
    workspaceIds.filter((id) => {
      const workspace = workspaces.get(id);
      return workspace !== undefined && uiVisible(workspace.access, roles);
    }),
  );
}

type ManifestContext = {
  readonly registry: RegistryManifestView;
  readonly translations: TranslationKeys;
  readonly roles: readonly string[];
  readonly locale: string;
  readonly denyQns: ReadonlySet<string>;
};

/** Shape, never data. Only entities the role reaches are emitted: the manifest is
 *  prompt payload, so every extra schema costs tokens on each turn. */
function buildEntities(
  { registry, translations, locale }: ManifestContext,
  visibleEntityNames: ReadonlySet<string>,
): readonly AgentManifestEntity[] {
  const label = (suffix: string) => labelProp(labelsForSuffix(translations, suffix), locale);
  const visible = [...registry.getAllEntities()].filter(([name]) => visibleEntityNames.has(name));
  return visible.map(([entityName, entity]) => {
    const searchableFields = new Set(registry.getSearchableFields(entityName));
    const fields = Object.entries(entity.fields).map(
      ([fieldName, field]): AgentManifestField => ({
        name: fieldName,
        type: field.type,
        ...label(`:entity:${entityName}:field:${fieldName}`),
        ...(field.description !== undefined && { description: field.description }),
        ...((field.type === "select" || field.type === "multiSelect") && {
          options: field.options,
        }),
        ...(field.type === "reference" && { references: field.entity }),
        ...(searchableFields.has(fieldName) && { searchable: true as const }),
        ...("filterable" in field && field.filterable === true && { filterable: true as const }),
        ...("pii" in field && field.pii === true && { pii: true as const }),
      }),
    );
    return {
      name: entityName,
      ...label(`:entity:${entityName}`),
      ...(entity.description !== undefined && { description: entity.description }),
      fields,
    };
  });
}

const FEATURE_DESCRIPTION_MAX_CHARS = 300;

// A sentence ends at ./!/? plus a capital; a capital with its own period ("B." in "z. B.")
// continues the abbreviation, and a known abbreviation before the period is no end either.
const SENTENCE_END = /[.!?]\s+(?=\p{Lu})(?!\p{Lu}\.)/gu;
const ABBREVIATION_BEFORE_END = /(?:^|[^\p{L}])(?:e\.g|i\.e|z\. ?B|d\. ?h|u\. ?a|Dr|Art|Nr|vs)\.$/u;
const TRUNCATION_MARK = "…";

function firstSentence(text: string): string {
  for (const end of text.matchAll(SENTENCE_END)) {
    const candidate = text.slice(0, end.index + 1);
    if (!ABBREVIATION_BEFORE_END.test(candidate)) return candidate;
  }
  return text;
}

/** The manifest is prompt payload; the full text stays in `FeatureDefinition.description`
 *  for the docs generators. Cut by code point so no surrogate pair is split. */
function leadSentence(description: string): string {
  const sentence = firstSentence(description.replace(/\s+/g, " ").trim());
  const codePoints = Array.from(sentence);
  if (codePoints.length <= FEATURE_DESCRIPTION_MAX_CHARS) return sentence;
  return codePoints.slice(0, FEATURE_DESCRIPTION_MAX_CHARS - 1).join("") + TRUNCATION_MARK;
}

function buildFeatures(
  registry: RegistryManifestView,
  handlers: readonly AgentManifestHandler[],
  screens: readonly AgentManifestScreen[],
  navs: readonly AgentManifestNav[],
  workspaces: readonly AgentManifestWorkspace[],
): readonly AgentManifestFeature[] {
  const visibleFeatureNames = new Set([
    ...handlers.map((h) => registry.getHandlerFeature(h.qn)),
    ...screens.map((s) => registry.getScreenFeature(s.id)),
    ...navs.map((n) => registry.getNavFeature(n.id)),
    ...workspaces.map((w) => registry.getWorkspaceFeature(w.id)),
  ]);
  return [...registry.features.values()]
    .filter((feature) => visibleFeatureNames.has(feature.name))
    .map((feature) => ({
      name: feature.name,
      ...(feature.description !== undefined && {
        description: leadSentence(feature.description),
      }),
      ...(feature.uiHints?.displayLabel !== undefined && {
        displayLabel: feature.uiHints.displayLabel,
      }),
    }));
}

function buildHandlerEntry(
  { registry, roles, denyQns }: ManifestContext,
  qn: string,
  kind: "query" | "write",
  def: QueryHandlerDef | WriteHandlerDef,
): AgentManifestHandler | undefined {
  if (denyQns.has(qn)) return undefined;
  const exposure = resolveAgentExposure(def, kind);
  if (!exposure.expose) return undefined;
  if (!hasAccess({ roles }, def.access)) return undefined;

  // `agent.expose: true` without a `description` still opts in — the author
  // asked for exposure explicitly, there's just nothing to show as prose.
  const description =
    def.description !== undefined && def.description !== "" ? def.description : undefined;

  // Left out rather than shipped as a broken tool when the schema isn't expressible.
  const inputSchema = handlerInputJsonSchema(def);
  if (inputSchema === undefined) return undefined;

  const entity = registry.getHandlerEntity(qn);
  const excludedFields = "excludedFields" in def ? def.excludedFields : undefined;
  return {
    qn,
    kind,
    ...(description !== undefined && { description }),
    risk: exposure.risk,
    ...(exposure.effect !== undefined && { effect: exposure.effect }),
    inputSchema,
    ...(entity !== undefined && { entity }),
    ...(excludedFields !== undefined && { excludedFields }),
  };
}

function buildHandlers(context: ManifestContext): readonly AgentManifestHandler[] {
  const queries = [...context.registry.getAllQueryHandlers()].map(([qn, def]) =>
    buildHandlerEntry(context, qn, "query", def),
  );
  const writes = [...context.registry.getAllWriteHandlers()].map(([qn, def]) =>
    buildHandlerEntry(context, qn, "write", def),
  );
  return [...queries, ...writes].filter((entry) => entry !== undefined);
}

// A typo or a QN renamed by a framework update would otherwise deny nothing
// and leave the handler exposed without anyone noticing.
function assertDenyQnsExist(denyQns: readonly string[], registry: RegistryManifestView): void {
  const queryHandlers = registry.getAllQueryHandlers();
  const writeHandlers = registry.getAllWriteHandlers();
  const unknown = denyQns.filter((qn) => !queryHandlers.has(qn) && !writeHandlers.has(qn));
  if (unknown.length > 0) {
    throw new Error(`agent denyQns names handlers that are not registered: ${unknown.join(", ")}`);
  }
}

function buildNavs({
  registry,
  translations,
  roles,
  locale,
}: ManifestContext): readonly AgentManifestNav[] {
  const screens = registry.getAllScreens();
  const workspaces = registry.getAllWorkspaces();
  const result: AgentManifestNav[] = [];
  for (const [, nav] of registry.getAllNavs()) {
    if (!uiVisible(nav.access, roles)) continue;
    // A nav pointing at an opted-out screen would leak its id and label back
    // into the manifest the screen was just removed from.
    const target = nav.screen !== undefined ? screens.get(nav.screen) : undefined;
    if (target !== undefined && !isAgentVisibleScreen(target)) continue;
    const visibleWorkspaces = visibleWorkspaceIds(nav.workspaces, workspaces, roles);
    const hasWorkspaces = nav.workspaces !== undefined && nav.workspaces.length > 0;
    if (hasWorkspaces && visibleWorkspaces.length === 0) continue;

    result.push({
      id: nav.id,
      ...labelProp(entryAsLabels(translations[nav.label] ?? {}), locale),
      ...(nav.screen !== undefined && { screen: nav.screen }),
      ...(nav.parent !== undefined && { parent: nav.parent }),
      ...(visibleWorkspaces.length > 0 && { workspaces: visibleWorkspaces }),
    });
  }
  return withoutOrphanedNavs(result);
}

// A child under a parent hidden from this role would point at an id that
// isn't in the manifest; hiding cascades down the whole subtree.
function withoutOrphanedNavs(navs: readonly AgentManifestNav[]): readonly AgentManifestNav[] {
  let remaining = navs;
  for (;;) {
    const ids = new Set(remaining.map((nav) => nav.id));
    const reachable = remaining.filter((nav) => nav.parent === undefined || ids.has(nav.parent));
    if (reachable.length === remaining.length) return remaining;
    remaining = reachable;
  }
}

/** Reachable = tagged on a manifest handler, shown by a manifest screen, or read by a
 *  registry-derived `get_`/`list_` tool (which takes labels from the manifest entity). */
function visibleEntityNamesOf(
  { registry, roles, denyQns }: ManifestContext,
  handlers: readonly AgentManifestHandler[],
  screens: readonly AgentManifestScreen[],
): ReadonlySet<string> {
  const queryToolEntities = [...registry.getAllQueryHandlers()].map(([qn, def]) =>
    reachableQueryEntity(registry, qn, def, { roles }, denyQns),
  );
  const reachable = new Set(
    [
      ...handlers.map((handler) => handler.entity),
      ...screens.flatMap((screen) => [screen.entity, screen.detailFor]),
      ...queryToolEntities,
    ].filter((name) => name !== undefined),
  );
  const entities = registry.getAllEntities();
  // A reference target is "entity" or "<feature>:entity"; registry entity keys are the bare name.
  const referenced = [...reachable].flatMap((name) =>
    Object.values(entities.get(name)?.fields ?? {}).flatMap((field) =>
      field.type === "reference" ? [field.entity.slice(field.entity.lastIndexOf(":") + 1)] : [],
    ),
  );
  return new Set([...reachable, ...referenced]);
}

function buildScreens(
  { registry, translations, roles, locale }: ManifestContext,
  visibleNavIds: ReadonlySet<string>,
): readonly AgentManifestScreen[] {
  const allNavs = [...registry.getAllNavs().values()];
  const workspaces = registry.getAllWorkspaces();
  const result: AgentManifestScreen[] = [];

  for (const [, screen] of registry.getAllScreens()) {
    // An opted-out screen must not reach the manifest at all — the tool catalog
    // builds `navigate`'s screen-id enum straight from `manifest.screens`.
    if (!isAgentVisibleScreen(screen)) continue;
    const matchingNavs = allNavs.filter((nav) => nav.screen === screen.id);
    const accessibleNavs = matchingNavs.filter(
      (nav) => visibleNavIds.has(nav.id) && uiVisible(nav.access, roles),
    );

    // A screen with no nav pointing at it is a detail view, reached only via
    // navigation from a list row — never hidden by nav/workspace gating.
    const reachable =
      matchingNavs.length === 0 ||
      accessibleNavs.some((nav) => {
        if (!nav.workspaces || nav.workspaces.length === 0) return true;
        return visibleWorkspaceIds(nav.workspaces, workspaces, roles).length > 0;
      });
    if (!uiVisible(screen.access, roles) || !reachable) continue;

    const screenWorkspaces = dedupeSorted(
      accessibleNavs.flatMap((nav) => visibleWorkspaceIds(nav.workspaces, workspaces, roles)),
    );

    const title = pickLabel(screenTitleLabels(translations, screen.id), locale);
    result.push({
      id: screen.id,
      type: screen.type,
      ...(title !== undefined && { title }),
      // `screen.description` may be a raw i18n key (`registry.getAllTranslations()`
      // double-prefixes it, see build-app-schema.ts:77-81) — match on suffix like
      // entity/field labels do, else fall back to the literal string as authored.
      ...(screen.description !== undefined && {
        description:
          pickLabel(labelsForSuffix(translations, screen.description), locale) ??
          screen.description,
      }),
      ...("entity" in screen && screen.entity !== undefined && { entity: screen.entity }),
      // A detail screen takes the row id under its idParam; everything else is parameterless.
      ...(screen.detailFor !== undefined && {
        params: [screen.type === "projectionDetail" ? (screen.idParam ?? "id") : "id"],
      }),
      ...(screenWorkspaces.length > 0 && { workspaces: screenWorkspaces }),
      ...(screen.detailFor !== undefined && { detailFor: screen.detailFor }),
      ...("handler" in screen && typeof screen.handler === "string" && { handler: screen.handler }),
    });
  }
  return result;
}

function buildWorkspaces({
  registry,
  translations,
  roles,
  locale,
}: ManifestContext): readonly AgentManifestWorkspace[] {
  return [...registry.getAllWorkspaces().values()]
    .filter((workspace) => uiVisible(workspace.access, roles))
    .map((workspace) => ({
      id: workspace.id,
      ...labelProp(entryAsLabels(translations[workspace.label] ?? {}), locale),
      ...(workspace.default === true && { default: true as const }),
    }));
}

/** Registry snapshot → AI-agent manifest. Pure, deterministic, no I/O — mirrors
 *  `buildToolCatalog`'s contract, just describing the app's shape instead of
 *  generating callable tools from it. */
export function buildAgentManifest(
  registry: RegistryManifestView,
  options: AgentManifestOptions,
): AgentManifest {
  assertDenyQnsExist(options.denyQns ?? [], registry);
  const { roles } = options;
  const denyQns = new Set(options.denyQns ?? []);
  const context: ManifestContext = {
    registry,
    translations: registry.getAllTranslations(),
    roles,
    locale: options.locale,
    denyQns,
  };

  const handlers = buildHandlers(context);
  const navs = buildNavs(context);
  const screens = buildScreens(context, new Set(navs.map((nav) => nav.id)));
  const workspaces = buildWorkspaces(context);
  const features = buildFeatures(registry, handlers, screens, navs, workspaces);
  const entities = buildEntities(context, visibleEntityNamesOf(context, handlers, screens));

  const manifest: AgentManifest = {
    builtForRoles: [...roles],
    features: sortedByKey(features, (f) => f.name),
    entities: sortedByKey(entities, (e) => e.name),
    handlers: sortedByKey(handlers, (h) => h.qn),
    screens: sortedByKey(screens, (s) => s.id),
    navs: sortedByKey(navs, (n) => n.id),
    workspaces: sortedByKey(workspaces, (w) => w.id),
    tenantSettings: {
      locale: options.locale,
      ...(options.currency && { currency: options.currency }),
    },
  };
  recordManifestDenyQns(manifest, denyQns);
  return manifest;
}
