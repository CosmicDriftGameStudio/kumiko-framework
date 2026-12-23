// Builds the client-safe AppSchema from a server registry for the
// browser renderer pipeline. The dev server can therefore drop its entire
// hand-written `clientSchema` mirror and simply send the resolved AppSchema
// during boot.
//
// JSON safety: project explicitly onto a whitelist instead of round-tripping
// through JSON.stringify. Functions would be silently dropped, and Zod schemas
// (v4 has .toJSON, but emits a _zod envelope) would appear as strange ghost
// properties. This is an intentional contract: everything read by the browser
// renderer pipeline must appear here. New fields needed by the browser must be
// added explicitly.
//
// Currently projected:
//   Entity:    { table?, fields: { type, required?, sortable?, default? } }
//   Screen:    verbatim (ScreenDefinition is JSON-safe by design —
//              custom screens have no functions; layout/columns/etc. are
//              plain literals)
//   Nav:       verbatim (NavDefinition contains only strings + literals)
//   Workspace: verbatim definition + getWorkspaceNavs() from the registry
//   Translations: verbatim feature.translations (raw r.translations keys,
//                 unfiltered — see FeatureSchema.translations doc)
//   queryLiveEntities: { <query QN>: liveEntities } of the feature's own
//                 query handlers with a non-empty liveEntities list
//
// Feature toggles: this schema is tenant-independent and lists every feature.
// The schema route strips features the caller's tenant has switched off
// (r.toggleable) via stripDisabledFeaturesFromAppSchema.

import { createFallbackLogger } from "../logging/utils.ts";
import type { AppSchema, FeatureSchema, WorkspaceSchema } from "../ui-types/index.ts";
import { projectEntities } from "./app-schema-entities.ts";
import { findNonJsonSafePath } from "./app-schema-json-safety.ts";
import { projectScreens, type ScreenProjectionContext } from "./app-schema-screens.ts";
import { attachSettingsHub } from "./app-schema-settings-hub.ts";
import { collectUrlPrefillFieldsByScreenQn } from "./boot-validator/url-prefill-fields.ts";
import { buildConfigFeatureSchema } from "./build-config-feature-schema.ts";
import { isEncryptedAtRest } from "./config-helpers.ts";
import { projectQueryLiveEntities } from "./project-query-live-entities.ts";
import { QnTypes, qualifyEntityName } from "./qualified-name.ts";
import type { FeatureDefinition, Registry } from "./types/feature.ts";

const log = createFallbackLogger("kumiko");

// Workspace ids are only unique per feature, and the schema carries the short id. The owner stays
// off the serialized schema; the tenant-level feature strip reads it from here by object identity.
const workspaceOwnerByDefinition = new WeakMap<WorkspaceSchema["definition"], string>();

export function workspaceOwnerOf(definition: WorkspaceSchema["definition"]): string | undefined {
  return workspaceOwnerByDefinition.get(definition);
}

export type BuildAppSchemaOptions = {
  /** Dev-server authoring hints (Settings-Hub placement). Default off — only
   *  `createKumikoServer` opts in; prod boot + unit tests stay silent. */
  readonly authoringWarnings?: boolean;
  /** Forwarded onto every FeatureSchema.searchAdapterMissing. Set by the boot
   *  entrypoint (createKumikoServer, runProdApp) from its own
   *  context.searchAdapter presence check — buildAppSchema itself has no
   *  context, only the registry. Omit/false when a SearchAdapter is wired. */
  readonly searchAdapterMissing?: boolean;
};

export function buildAppSchema(registry: Registry, options: BuildAppSchemaOptions = {}): AppSchema {
  const context = {
    registry,
    urlPrefillFieldsByScreenQn: collectUrlPrefillFieldsByScreenQn([...registry.features.values()]),
    encryptedConfigKeyQns: collectEncryptedConfigKeyQns(registry),
  };
  const features = [...registry.features].map(([featureName, feature]) =>
    projectFeature(feature, { ...context, featureName }, options),
  );
  const appWorkspaces = collectWorkspaces(registry);
  // Self-populating Settings Hub: screens/navs (plus one workspace) are
  // derived from the declared config keys with `mask` and attached here,
  // so the app author does not need manual r.screen/r.nav declarations.
  const workspaces = attachSettingsHub(
    features,
    appWorkspaces,
    buildConfigFeatureSchema(registry),
    options.authoringWarnings === true,
  );
  const schema = {
    features,
    ...(workspaces.length > 0 && { workspaces }),
  };
  reportNonJsonSafeSchema(schema);
  return schema;
}

function projectFeature(
  feature: FeatureDefinition,
  context: ScreenProjectionContext,
  options: BuildAppSchemaOptions,
): FeatureSchema {
  const { featureName, registry } = context;
  // r.nav() may carry explicit `undefined` optionals; drop them so the
  // schema stays free of non-JSON-safe values.
  const navs = Object.values(feature.navs).map(
    (nav) =>
      Object.fromEntries(
        Object.entries(nav).filter(([, value]) => value !== undefined),
      ) as typeof nav, // @cast-boundary generic-record
  );
  // The nav entry alone doesn't say which kind a collection lists, so the
  // client can't derive its tree provider from `navs` — project the
  // collections separately, with the nav QN already qualified.
  const contentCollections = Object.values(feature.contentCollections ?? {}).map((collection) => ({
    ...collection,
    navQn: `${featureName}:nav:${collection.id}`,
  }));
  const queryLiveEntities = projectQueryLiveEntities(registry, featureName);
  return {
    featureName,
    entities: projectEntities(feature.entities ?? {}),
    screens: projectScreens(feature.screens, context),
    ...(navs.length > 0 && { navs }),
    ...(contentCollections.length > 0 && { contentCollections }),
    // Verbatim r.translations({keys}) — see FeatureSchema.translations
    // doc for why this must NOT go through registry.getAllTranslations()
    // (double-prefixes features that already qualify their own keys).
    ...(Object.keys(feature.translations ?? {}).length > 0 && {
      translations: feature.translations,
    }),
    ...(options.searchAdapterMissing === true && { searchAdapterMissing: true }),
    ...(Object.keys(queryLiveEntities).length > 0 && { queryLiveEntities }),
  };
}

// getAllWorkspaces() returns QUALIFIED ids (the Registry writes them during store
// overwrite), but the browser renderer expects short ids (URL segment and
// navigate({ workspaceId })). So the definitions come from `feature.workspaces`
// and only the pre-resolved navMembers from the registry.
function collectWorkspaces(registry: Registry): WorkspaceSchema[] {
  return [...registry.features].flatMap(([featureName, feature]) =>
    Object.entries(feature.workspaces).map(([shortId, definition]) => {
      const projectedDefinition = { ...definition, id: shortId };
      workspaceOwnerByDefinition.set(projectedDefinition, featureName);
      return {
        definition: projectedDefinition,
        navMembers: registry.getWorkspaceNavs(`${featureName}:workspace:${shortId}`),
      };
    }),
  );
}

function reportNonJsonSafeSchema(schema: AppSchema): void {
  // skip: dev-time diagnostic only
  if (typeof process === "undefined" || process.env.NODE_ENV === "production") return;
  // A stringify-roundtrip comparison can never fire here: JSON.stringify
  // drops functions/undefined identically on both sides. Walk the value
  // instead so a leaked function renderer is actually caught.
  const offender = findNonJsonSafePath(schema, "schema");
  if (offender !== null) {
    log.error(
      `buildAppSchema: output is not JSON-safe, non-serializable value at "${offender}" (a function renderer or class instance in the schema?).`,
      { offender },
    );
  }
}

function collectEncryptedConfigKeyQns(registry: Registry): ReadonlySet<string> {
  const qns = new Set<string>();
  for (const [featureName, feature] of registry.features) {
    for (const [key, def] of Object.entries(feature.configKeys)) {
      if (isEncryptedAtRest(def)) qns.add(qualifyEntityName(featureName, QnTypes.config, key));
    }
  }
  return qns;
}
