import type {
  ConfigKeyDefinition,
  ConfigSeedDef,
  ExtensionSelectorPanel,
  JobDefinition,
  NotificationDefinition,
  ReferenceDataDef,
  RegistrarExtensionDef,
  RegistrarExtensionRegistration,
  TranslationValue,
} from "@cosmicdrift/kumiko-types/config";
import type {
  FeatureMetricDef,
  SecretKeyDefinition,
  SecretNamespaceDefinition,
  StoreTableDef,
} from "@cosmicdrift/kumiko-types/feature";
import type { EntityDefinition } from "@cosmicdrift/kumiko-types/fields";
import type {
  AuthClaimsHookDef,
  ClaimKeyDefinition,
  EventDef,
  EventUpcastFn,
  QueryHandlerDef,
  StreamHandlerDef,
  WriteHandlerDef,
} from "@cosmicdrift/kumiko-types/handlers";
import type {
  OwnedFn,
  PhasedHook,
  PostDeleteHookFn,
  PostQueryHookFn,
  PostSaveHookFn,
  PreDeleteHookFn,
  PreSaveHookFn,
  SearchPayloadContributorFn,
} from "@cosmicdrift/kumiko-types/hooks";
import type { NavDefinition } from "@cosmicdrift/kumiko-types/nav";
import type {
  MultiStreamProjectionDefinition,
  ProjectionDefinition,
} from "@cosmicdrift/kumiko-types/projection";
import type { RelationDefinition } from "@cosmicdrift/kumiko-types/relations";
import type { ScreenDefinition } from "@cosmicdrift/kumiko-types/screen";
import type { TreeActionDef } from "@cosmicdrift/kumiko-types/tree-node";
import type { WorkspaceDefinition } from "@cosmicdrift/kumiko-types/workspace";
import { assertBackingTableSuperset, deriveEntityTableMeta } from "../db/entity-table-meta.ts";
import { asEntityTableMeta } from "../db/query.ts";
import { FRAMEWORK_OWNED_EXTENSIONS } from "./extension-names.ts";
import { qualifyEntityName } from "./qualified-name.ts";
import type { FeatureDefinition } from "./types/index.ts";

export type IncomingRelation = {
  sourceEntity: string;
  relationName: string;
  relation: RelationDefinition;
};

// One entry per `ReferenceFieldDef` with `searchable: true` —
// resolved once at boot so the read-path never re-parses `field.entity`
// per request. `labelField` is guaranteed defined here: buildSearchableSortableCaches
// throws at boot for a searchable reference missing an explicit labelField
// (the "id" default is a UUID column, ILIKE against it would 500 at request time).
export type SearchableReferenceField = {
  readonly fieldName: string;
  readonly targetEntityName: string;
  readonly labelField: string;
};

// One entry per `ReferenceFieldDef` with `sortable: true`. Same
// resolved shape as the searchable variant and the same boot guarantee on
// `labelField` — ORDER BY on the UUID column would look meaningful and be
// arbitrary.
export type SortableReferenceField = SearchableReferenceField;

// Validates a r.entity backing table is a superset of the entity's field-
// derived columns, then hands it back as the projection table. The cast is a
// system-boundary reconstitution: the table is stored as `unknown` on
// FeatureDefinition only to keep the table object out of the plain-data shape, and
// asEntityTableMeta confirms the kumiko-table shape at runtime.
export function resolveBackingTable(
  entityName: string,
  entity: EntityDefinition,
  backingTable: unknown,
): ProjectionDefinition["table"] {
  const tableMeta = asEntityTableMeta(backingTable);
  if (!tableMeta) {
    throw new Error(
      `r.entity({ name: "${entityName}", …, backingTable }): the backing table carries no ` +
        "EntityTableMeta — build it via table() / buildEntityTable.",
    );
  }
  assertBackingTableSuperset(
    entityName,
    deriveEntityTableMeta({ ...entity, name: entityName }),
    tableMeta,
  );
  return backingTable as ProjectionDefinition["table"];
}

// Same helper validateBoot uses, so ingest and validation cannot drift on the qualification rule.
export const qualify = qualifyEntityName;

// A function, because TypeScript would narrow a `const` holding `undefined` to just that.
const noWorkspaceYet = (): WorkspaceDefinition | undefined => undefined;

export type RegistryState = ReturnType<typeof createInitialState>;

// Fields are shared by reference: the ingest and validate phases mutate these instances in place.
export function createInitialState() {
  return {
    featureMap: new Map<string, FeatureDefinition>(),
    entityMap: new Map<string, EntityDefinition>(),
    readModelEntityMap: new Map<
      string,
      { readonly entity: EntityDefinition; readonly featureName: string }
    >(),
    relationMap: new Map<string, Record<string, RelationDefinition>>(),
    writeHandlerMap: new Map<string, WriteHandlerDef>(),
    queryHandlerMap: new Map<string, QueryHandlerDef>(),
    streamHandlerMap: new Map<string, StreamHandlerDef>(),
    preSaveHooks: new Map<string, OwnedFn<PreSaveHookFn>[]>(),
    postSaveHooks: new Map<string, PhasedHook<PostSaveHookFn>[]>(),
    preDeleteHooks: new Map<string, PhasedHook<PreDeleteHookFn>[]>(),
    postDeleteHooks: new Map<string, PhasedHook<PostDeleteHookFn>[]>(),
    postQueryHooks: new Map<string, OwnedFn<PostQueryHookFn>[]>(),
    entityPostSaveHooks: new Map<string, PhasedHook<PostSaveHookFn>[]>(),
    entityPreDeleteHooks: new Map<string, PhasedHook<PreDeleteHookFn>[]>(),
    entityPostDeleteHooks: new Map<string, PhasedHook<PostDeleteHookFn>[]>(),
    entityPostQueryHooks: new Map<string, OwnedFn<PostQueryHookFn>[]>(),
    searchPayloadExtensions: new Map<string, OwnedFn<SearchPayloadContributorFn>[]>(),
    configKeyMap: new Map<string, ConfigKeyDefinition>(),
    jobMap: new Map<string, JobDefinition>(),
    jobFeatureMap: new Map<string, string>(),
    notificationMap: new Map<string, NotificationDefinition>(),
    notificationFeatureMap: new Map<string, string>(),
    eventMap: new Map<string, EventDef>(),
    eventUpcasterMap: new Map<
      string,
      { readonly currentVersion: number; readonly chain: ReadonlyMap<number, EventUpcastFn> }
    >(),
    handlerEntityMap: new Map<string, string>(),
    handlerFeatureMap: new Map<string, string>(),
    extensionMap: new Map(
      [...FRAMEWORK_OWNED_EXTENSIONS].map((name): [string, RegistrarExtensionDef] => [name, {}]),
    ),
    extensionUsages: Array.of<RegistrarExtensionRegistration>(),
    extensionSelectorMap: new Map<string, string>(),
    extensionSelectorPanelsMap: new Map<string, readonly ExtensionSelectorPanel[]>(),
    allReferenceData: Array.of<ReferenceDataDef>(),
    allConfigSeeds: Array.of<ConfigSeedDef>(),
    mergedTranslations: Object.fromEntries<Record<string, TranslationValue>>([]),
    metricMap: new Map<string, FeatureMetricDef & { readonly featureName: string }>(),
    secretKeyMap: new Map<string, SecretKeyDefinition>(),
    secretNamespaceMap: new Map<string, SecretNamespaceDefinition>(),
    projectionMap: new Map<string, ProjectionDefinition>(),
    projectionsBySource: new Map<string, ProjectionDefinition[]>(),
    entityProjectionsByExtensionSource: new Map<string, ProjectionDefinition[]>(),
    multiStreamProjectionMap: new Map<string, MultiStreamProjectionDefinition>(),
    multiStreamProjectionFeatureMap: new Map<string, string>(),
    storeTableMap: new Map<string, StoreTableDef>(),
    physicalTableOwners: new Map<
      string,
      { kind: "entity" | "store"; owner: string; featureName: string }
    >(),
    authClaimsHooks: Array.of<AuthClaimsHookDef>(),
    claimKeyMap: new Map<string, ClaimKeyDefinition>(),
    screenMap: new Map<string, ScreenDefinition>(),
    screenFeatureMap: new Map<string, string>(),
    screensByEntity: new Map<string, ScreenDefinition[]>(),
    navMap: new Map<string, NavDefinition>(),
    navFeatureMap: new Map<string, string>(),
    navsByParent: new Map<string, NavDefinition[]>(),
    topLevelNavs: Array.of<NavDefinition>(),
    workspaceMap: new Map<string, WorkspaceDefinition>(),
    workspaceFeatureMap: new Map<string, string>(),
    navsByWorkspace: new Map<string, string[]>(),
    defaultWorkspace: noWorkspaceYet(),
    treeActionsMap: new Map<string, Readonly<Record<string, TreeActionDef>>>(),
    searchableFieldsCache: new Map<string, readonly string[]>(),
    sortableFieldsCache: new Map<string, readonly string[]>(),
    searchableReferencesCache: new Map<string, readonly SearchableReferenceField[]>(),
    sortableReferencesCache: new Map<string, readonly SortableReferenceField[]>(),
    incomingRelationsCache: new Map<string, IncomingRelation[]>(),
    hasRateLimitedHandlerCached: false,
  };
}

export function allHandlerQns(state: RegistryState): ReadonlySet<string> {
  return new Set([...state.writeHandlerMap.keys(), ...state.queryHandlerMap.keys()]);
}

export function projectionSourcesOf(projection: ProjectionDefinition): readonly string[] {
  return typeof projection.source === "string" ? [projection.source] : projection.source;
}
