import type { EntityWriteExcludedFields } from "@cosmicdrift/kumiko-types/screen";
import { ZodObject, type ZodType } from "zod";
import type {
  ActionFormScreenDefinition,
  ConfigEditScreenDefinition,
  EntityDefinition,
  ListTableOptions,
  ProjectionListScreenDefinition,
  ScreenDefinition,
} from "../ui-types/index.ts";
import { compareByCodepoint } from "../utils/compare.ts";
import { assertValidScreenMultilineRows } from "./app-schema-multiline-rows.ts";
import { withRelatedListServerSort, withServerSortFields } from "./app-schema-server-sort.ts";
import { isListQueryWithoutSearchableFields } from "./entity-list-searchability.ts";
import { projectNamedFilterRoles } from "./named-filter-roles.ts";
import { QnTypes, qualifyEntityName } from "./qualified-name.ts";
import type { Registry } from "./types/feature.ts";

export type ScreenProjectionContext = {
  readonly featureName: string;
  readonly registry: Registry;
  readonly urlPrefillFieldsByScreenQn: ReadonlyMap<string, ReadonlySet<string>>;
  readonly encryptedConfigKeyQns: ReadonlySet<string>;
};

export function projectScreens(
  screens: Readonly<Record<string, ScreenDefinition>>,
  context: ScreenProjectionContext,
): ScreenDefinition[] {
  return Object.entries(screens).map(([shortId, screen]) => {
    assertValidScreenMultilineRows(context.featureName, shortId, screen);
    return projectScreen(shortId, screen, context);
  });
}

function projectScreen(
  shortId: string,
  screen: ScreenDefinition,
  context: ScreenProjectionContext,
): ScreenDefinition {
  const { featureName, registry } = context;
  const urlPrefillFields = () =>
    context.urlPrefillFieldsByScreenQn.get(qualifyEntityName(featureName, "screen", shortId));
  switch (screen.type) {
    case "configEdit":
      return projectConfigEditScreen(screen, context);
    case "projectionList":
      return projectProjectionListScreen(screen, registry);
    case "entityList": {
      const projected = withoutUndefinedTableOptOuts(
        projectNamedFilterRoles(
          screen,
          registry.features.get(featureName)?.entities?.[screen.entity]?.namedFilters,
        ),
      );
      return projected.expandableRow === undefined
        ? projected
        : { ...projected, expandableRow: withServerSortFields(projected.expandableRow, registry) };
    }
    case "projectionDetail":
      return { ...screen, layout: withRelatedListServerSort(screen.layout, registry) };
    case "entityEdit": {
      const { writeExcludedFields: _authoredExclusions, ...authoredScreen } = screen;
      return {
        ...authoredScreen,
        layout: withRelatedListServerSort(screen.layout, registry),
        urlPrefillFields: sortedUrlPrefillFields(urlPrefillFields()),
        ...entityEditWriteExcludedFields(featureName, screen.entity, registry),
      };
    }
    case "actionForm":
      return projectActionFormScreen(screen, urlPrefillFields(), context);
    case "secretMint":
      return {
        ...screen,
        urlPrefillFields: sortedUrlPrefillFields(urlPrefillFields()),
        ...handlerReturnsSecret(screen.handler, registry),
      };
    default:
      return screen;
  }
}

function projectActionFormScreen(
  screen: ActionFormScreenDefinition,
  urlPrefillFields: ReadonlySet<string> | undefined,
  { featureName, registry }: ScreenProjectionContext,
): ScreenDefinition {
  const {
    writeExcludedFields: _authoredExclusions,
    labelEntityFields: _authoredLabelEntityFields,
    ...authoredScreen
  } = screen;
  const excluded = registry.getWriteHandler(screen.handler)?.excludedFields;
  const labelEntityFields = actionFormLabelEntityFields(
    screen,
    screen.labelEntity === undefined
      ? undefined
      : registry.features.get(featureName)?.entities?.[screen.labelEntity],
  );
  return {
    ...authoredScreen,
    urlPrefillFields: sortedUrlPrefillFields(
      new Set([...(urlPrefillFields ?? []), ...(screen.linkPrefillFields ?? [])]),
    ),
    ...(excluded !== undefined && { writeExcludedFields: excluded }),
    ...handlerReturnsSecret(screen.handler, registry),
    ...(labelEntityFields.length > 0 && { labelEntityFields }),
  };
}

function handlerReturnsSecret(handler: string, registry: Registry): { returnsSecret?: true } {
  return registry.getWriteHandler(handler)?.returnsSecret ? { returnsSecret: true } : {};
}

function actionFormLabelEntityFields(
  screen: ActionFormScreenDefinition,
  labelEntity: EntityDefinition | undefined,
): string[] {
  if (labelEntity === undefined) return [];
  return Object.keys(screen.fields).filter((field) => Object.hasOwn(labelEntity.fields, field));
}

function sortedUrlPrefillFields(declared: ReadonlySet<string> | undefined): string[] {
  return declared === undefined ? [] : [...declared].sort(compareByCodepoint);
}

// The screen is the one thing the renderer reads, so the per-verb excludeFields
// of the entity's generic create/update handlers are projected onto it here.
function entityEditWriteExcludedFields(
  featureName: string,
  entityName: string,
  registry: Registry,
): { writeExcludedFields?: EntityWriteExcludedFields } {
  const excludedFor = (verb: "create" | "update"): readonly string[] | undefined =>
    registry.getWriteHandler(`${qualifyEntityName(featureName, QnTypes.write, entityName)}:${verb}`)
      ?.excludedFields;
  const create = excludedFor("create");
  const update = excludedFor("update");
  if (create === undefined && update === undefined) return {};
  return {
    writeExcludedFields: {
      ...(create !== undefined && { create }),
      ...(update !== undefined && { update }),
    },
  };
}

// A hand-written configEdit field over an encrypted-at-rest key would load the
// read mask as editable text and a partial edit would overwrite the secret with
// it. Forcing writeOnly here matches what deriveField does for generated screens.
function projectConfigEditScreen(
  screen: ConfigEditScreenDefinition,
  { encryptedConfigKeyQns, registry }: ScreenProjectionContext,
): ConfigEditScreenDefinition {
  const withoutUnmountedActions = withoutActionsOfUnmountedFeatures(screen, registry);
  const forcedWriteOnly = Object.entries(screen.fields).flatMap(([fieldName, field]) => {
    const qualified = screen.configKeys[fieldName];
    if (field.type !== "text" || qualified === undefined) return [];
    if (!encryptedConfigKeyQns.has(qualified)) return [];
    return [[fieldName, { ...field, writeOnly: true }] as const];
  });
  if (forcedWriteOnly.length === 0) return withoutUnmountedActions;
  return {
    ...withoutUnmountedActions,
    fields: { ...screen.fields, ...Object.fromEntries(forcedWriteOnly) },
  };
}

// A button whose handler cannot work in this app is not offered at all.
function withoutActionsOfUnmountedFeatures(
  screen: ConfigEditScreenDefinition,
  registry: Registry,
): ConfigEditScreenDefinition {
  if (screen.actions === undefined) return screen;
  const actions = screen.actions
    .filter(
      (action) =>
        action.requiresFeature === undefined || registry.features.has(action.requiresFeature),
    )
    .map(({ requiresFeature: _requiresFeature, ...action }) => action);
  return { ...screen, actions };
}

// projectionList screens don't declare searchable/sortable/paginated as
// authoring intent — they're derived here from the bound query handler's
// Zod schema, the source of truth for what parameters it actually accepts.
// A hand-written `searchable: true` still wins over the derived
// default (screen.searchable ?? derived); the boot-validator (3a) rejects
// one that contradicts the schema.
function projectProjectionListScreen(
  screen: ProjectionListScreenDefinition,
  registry: Registry,
): ProjectionListScreenDefinition {
  const handler = registry.getQueryHandler(screen.query);
  const capabilities = deriveProjectionListCapabilities(handler?.schema);
  // A search box over an entity without searchable fields would never match.
  const searchable =
    capabilities.searchable &&
    !isListQueryWithoutSearchableFields(screen.query, handler, (name) => registry.getEntity(name));
  return withoutUndefinedTableOptOuts({
    ...screen,
    searchable: screen.searchable ?? searchable,
    sortable: capabilities.sortable,
    paginated: capabilities.paginated,
  });
}

// `table: { export: undefined }` or `{ density: undefined }` opts a list out of the app-wide default. Once
// the defaults are merged it carries no information, and an explicit undefined would trip the JSON-safety walk.
function withoutUndefinedTableOptOuts<S extends { readonly table?: ListTableOptions }>(
  screen: S,
): S {
  if (screen.table === undefined) return screen;
  const { export: exportOptions, density, ...table } = screen.table;
  return {
    ...screen,
    table: {
      ...table,
      ...(exportOptions !== undefined && { export: exportOptions }),
      ...(density !== undefined && { density }),
    },
  };
}

// Zod v4: a ZodObject's param names live on `.shape`. A schema that isn't a
// ZodObject (e.g. a z.union across payload shapes) yields no capability
// instead of throwing — same as a missing/unresolved query handler.
function deriveProjectionListCapabilities(schema: ZodType | undefined) {
  const shape = schema instanceof ZodObject ? schema.shape : undefined;
  return {
    searchable: shape !== undefined && "search" in shape,
    sortable: shape !== undefined && "sort" in shape,
    paginated: shape !== undefined && ("cursor" in shape || "offset" in shape),
  };
}
