import type { TreeChildrenSubscribe } from "@cosmicdrift/kumiko-framework/engine";
import { isOpenToAllGranted } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ComponentType } from "react";
import { rendererError, rendererWarn } from "../dev-console.ts";
import type { ListRowViewModel } from "../headless/index.ts";
import type { ContentEditorComponent } from "./content-editors.tsx";
import type { ContentPreviewsMap } from "./content-previews.tsx";
import type { AppSchema, FeatureSchema, QualifiedContentCollection } from "./feature-schema.ts";
import { hasDetailScreen } from "./nav.tsx";
import { qualifyScreenId } from "./qualify-screen-id.ts";
import { findEditScreenForEntity, findOwnerFeature } from "./screen-lookup.ts";

export type ScreenDef = FeatureSchema["screens"][number];

// Structural slices of the web `ClientFeatureDefinition`: the boot helpers only read
// these fields, so a native binding can feed its own plugin type without importing web/.
type NamedClientFeature = { readonly name: string };

export type NavContributingFeature = NamedClientFeature & {
  readonly navProviders?: Readonly<Record<string, TreeChildrenSubscribe>>;
  readonly navEntities?: Readonly<Record<string, readonly string[]>>;
  readonly navProvidersFromCollections?: (collections: readonly QualifiedContentCollection[]) => {
    readonly providers: Readonly<Record<string, TreeChildrenSubscribe>>;
    readonly entities?: Readonly<Record<string, readonly string[]>>;
  };
};

type ContentEditorFeature = NamedClientFeature & {
  readonly contentEditors?: Readonly<Record<string, ContentEditorComponent>>;
};

type ContentPreviewFeature = NamedClientFeature & {
  readonly contentPreviews?: ContentPreviewsMap;
};

// Qualifies a navProvider key to its nav QN. Local IDs
// (e.g. "content") are qualified with the feature name as in r.nav;
// already qualified QNs (the app registers navigation for a bundled feature
// and passes the QN as navId, e.g. "publicstatus:nav:content") pass through
// unchanged. This MUST stay consistent with qualifyNavId, otherwise the
// schema-side NavTree node cannot find its provider.
export function qualifyNavProviderKey(feature: string, id: string): string {
  return id.includes(":nav:") ? id : `${feature}:nav:${id}`;
}

// Nav-provider map: a navProvider attaches dynamic children to a specific
// r.nav({provider:true}) node by QN. Local nav IDs are qualified with the
// feature name as in r.nav; already qualified QNs (for cross-feature use,
// e.g. when the app registers navigation for a bundled feature) pass through
// unchanged.
//
// Schema-derived providers (r.contentCollection) run first and hold the weaker
// claim on a QN — an explicitly registered navProvider overrides them without
// comment. Only two EXPLICIT registrations on the same QN are the conflict
// that deserves the warning.
export function buildNavProviderMaps(
  clientFeatures: readonly NavContributingFeature[],
  collections: readonly QualifiedContentCollection[],
): {
  readonly navProviders: ReadonlyMap<string, TreeChildrenSubscribe>;
  readonly navEntities: ReadonlyMap<string, readonly string[]>;
} {
  const navProviders = new Map<string, TreeChildrenSubscribe>();
  const navEntities = new Map<string, readonly string[]>();
  const derivedQns = new Set<string>();
  for (const f of clientFeatures) {
    if (f.navProvidersFromCollections === undefined) continue;
    const derived = f.navProvidersFromCollections(collections);
    for (const [qn, provider] of Object.entries(derived.providers)) {
      navProviders.set(qn, provider);
      derivedQns.add(qn);
    }
    for (const [qn, entities] of Object.entries(derived.entities ?? {})) {
      if (entities.length > 0) navEntities.set(qn, entities);
    }
  }
  for (const f of clientFeatures) {
    for (const [navId, provider] of Object.entries(f.navProviders ?? {})) {
      const qn = qualifyNavProviderKey(f.name, navId);
      if (navProviders.has(qn) && !derivedQns.delete(qn)) {
        rendererWarn(
          `[kumiko] navProvider for "${qn}" defined by multiple clientFeatures — last wins.`,
        );
      }
      navProviders.set(qn, provider);
    }
    for (const [navId, entities] of Object.entries(f.navEntities ?? {})) {
      if (entities.length > 0) navEntities.set(qualifyNavProviderKey(f.name, navId), entities);
    }
  }
  return { navProviders, navEntities };
}

// Nav reachability is required, otherwise a dormant `type: "custom"`
// screen a feature only registers for manual app-side placement (e.g.
// auth-mfa's enable screen) can win by declaration order alone, landing
// every app without an explicit `screenQn` on a screen nobody wired a
// component for.
function firstNavReachableScreenQn(
  features: readonly FeatureSchema[],
  acceptsScreen: (screen: ScreenDef) => boolean,
): string | undefined {
  // NavDefinition.screen carries two shapes in practice: most bundled
  // features author it pre-qualified ("tenant:screen:members"), but the
  // config settings-hub generator emits the bare short id. Index both
  // forms so nav-reachability doesn't depend on which convention a given
  // feature happens to use.
  const navScreenQns = new Set<string>();
  for (const f of features) {
    for (const n of f.navs ?? []) {
      if (n.screen === undefined) continue;
      navScreenQns.add(n.screen);
      navScreenQns.add(qualifyScreenId(f.featureName, n.screen));
    }
  }
  for (const feature of features) {
    const screen = feature.screens.find(
      (s) => acceptsScreen(s) && navScreenQns.has(qualifyScreenId(feature.featureName, s.id)),
    );
    if (screen !== undefined) return qualifyScreenId(feature.featureName, screen.id);
  }
  return undefined;
}

// Only screens whose `access` excludes nobody: on an unprojected schema the
// landing is picked without knowing the user's roles, so a role-restricted
// screen would land every non-admin on access-denied.
export function firstOpenScreenQn(features: readonly FeatureSchema[]): string | undefined {
  return firstNavReachableScreenQn(
    features,
    (s) => s.access === undefined || isOpenToAllGranted(s.access),
  );
}

// Landing fallback for a schema that arrived already role-projected by the
// server (fetch mode, GET /api/schema strips screens the caller's roles
// can't see) — a pure SystemAdmin whose only screens are role-restricted
// must still get a landing instead of the "no-open-screen" banner.
// Regular users keep today's
// firstOpenScreenQn landing; only when that yields nothing do we fall back
// to any nav-reachable screen, since the projection already removed
// everything the caller's roles may not see.
export function firstLandingScreenQnForProjectedSchema(
  features: readonly FeatureSchema[],
): string | undefined {
  return firstOpenScreenQn(features) ?? firstNavReachableScreenQn(features, () => true);
}

// The server's role projection may strip an explicitly configured screenQn
// for this caller's roles; the root route then falls back to the first
// reachable landing instead of "Screen not found". An unprojected schema
// keeps the explicit screen as configured.
export function resolveRootScreenQn(
  features: readonly FeatureSchema[],
  explicitScreenQn: string | undefined,
  schemaIsRoleProjected: boolean,
): string | undefined {
  if (explicitScreenQn === undefined) {
    return schemaIsRoleProjected
      ? firstLandingScreenQnForProjectedSchema(features)
      : firstOpenScreenQn(features);
  }
  if (!schemaIsRoleProjected) return explicitScreenQn;
  if (findOwnerFeature(features, explicitScreenQn) !== undefined) return explicitScreenQn;
  return firstLandingScreenQnForProjectedSchema(features);
}

// Last-wins merge for a clientFeature-contributed map (contentEditors,
// columnRenderers, extensionSectionComponents, ...): later features in
// `clientFeatures` override earlier ones on key collision, logging once
// per collision so an accidental override isn't silent.
export function mergeByKey<TFeature extends NamedClientFeature, T>(
  clientFeatures: readonly TFeature[],
  pick: (f: TFeature) => Readonly<Record<string, T>> | undefined,
  label: string,
): Record<string, T> {
  const merged: Record<string, T> = {};
  for (const f of clientFeatures) {
    const entries = pick(f);
    if (entries === undefined) continue;
    for (const [key, value] of Object.entries(entries)) {
      // The same value registered by two plugins (a shared preview renderer) is no override.
      if (merged[key] !== undefined && merged[key] !== value) {
        rendererWarn(
          `[kumiko] ${label} "${key}" defined by multiple clientFeatures — last definition (from "${f.name}") wins.`,
        );
      }
      merged[key] = value;
    }
  }
  return merged;
}

// Merges the content-editor map — same last-wins semantics as
// columnRenderers. No entry for a contentFormat → useContentEditor falls
// back to the textarea on its own, no warning needed.
export function mergeContentEditors(
  clientFeatures: readonly ContentEditorFeature[],
): Record<string, ContentEditorComponent> {
  return mergeByKey(clientFeatures, (f) => f.contentEditors, "contentEditor");
}

// Merges the preview-renderer map; a target without an entry renders through the "text"
// fallback of useContentPreview.
export function mergeContentPreviews(
  clientFeatures: readonly ContentPreviewFeature[],
): ContentPreviewsMap {
  return mergeByKey(clientFeatures, (f) => f.contentPreviews, "contentPreview");
}

// Fail loud at boot instead of per-URL: a mounted server feature can
// declare a `type: "custom"` screen that's reachable directly by URL
// even without nav placement — without this check, a missing client
// plugin only surfaces as an error placeholder to whoever happens to
// open that URL. Screens flagged `dormant`
// (e.g. user-data-rights privacy-center, auth-mfa's enable screen) are
// registered without a self-owned r.nav on purpose — an app opts in by
// navving them explicitly, so a consumer that hasn't done that yet isn't
// missing anything. Still dev-only: several
// bundled screens that ARE self-navved (e.g. compliance-profiles'
// profile-picker) have real unmounted-client-plugin bugs in existing
// consumer apps today — running this in
// production before those are fixed would just
// spam every affected app's console.
export function warnMissingCustomScreens(
  app: AppSchema,
  customScreens: Readonly<Record<string, ComponentType>>,
): void {
  if (typeof process === "undefined" || process.env.NODE_ENV === "production") return;
  const missingCustomScreens = app.features.flatMap((f) =>
    f.screens
      .filter((s) => s.type === "custom" && s.dormant !== true && customScreens[s.id] === undefined)
      .map((s) => `${f.featureName}:${s.id}`),
  );
  if (missingCustomScreens.length > 0) {
    rendererError(
      `[kumiko] ${missingCustomScreens.length} custom screen(s) have no registered component in clientFeatures.components — they render an error placeholder instead of the intended UI: ${missingCustomScreens.join(", ")}. Add the feature's web client plugin to clientFeatures.`,
    );
  }
}

// A list screen with no reachable click target (no `detailFor`
// screen for its entity, no app-wide onRowClick, no entityEdit screen)
// must render without the row-click affordance instead of a silent no-op —
// mirrors the precedence effectiveOnRowClick itself resolves at click time.
// Only entityList/projectionList screens ever render RenderList; every other
// screen type never wires onRowClick at all, so it can never have a target.
export function hasRowClickTarget(
  app: AppSchema,
  screen: ScreenDef | undefined,
  onRowClick: ((row: ListRowViewModel, entityName: string) => void) | undefined,
): boolean {
  if (screen === undefined) return false;
  if (screen.type !== "entityList" && screen.type !== "projectionList") return false;
  if (onRowClick !== undefined) return true;
  if (screen.type !== "entityList") return false;
  if (hasDetailScreen(app.features, screen.entity)) return true;
  return findEditScreenForEntity(app.features, screen.entity) !== undefined;
}
