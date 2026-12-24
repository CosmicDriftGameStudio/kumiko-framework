import type { AccessRule } from "@cosmicdrift/kumiko-types/handlers";
import type { AppSchema, FeatureSchema } from "../ui-types/app-schema.ts";
import { hasAccess } from "./access.ts";
import type {
  ActionFormScreenDefinition,
  EditLayout,
  EditSectionSpec,
  EntityEditScreenDefinition,
  EntityListScreenDefinition,
  MetricSpec,
  ProjectionDetailScreenDefinition,
  ScreenDefinition,
} from "./types/screen.ts";

export type QueryAccessLookup = (queryQn: string) => AccessRule | undefined;
export type WriteAccessLookup = (writeQn: string) => AccessRule | undefined;

type RoleCan = {
  readonly query: (queryQn: string) => boolean;
  readonly write: (writeQn: string) => boolean;
};

// A relatedList section runs its own query; a caller whose roles cannot execute that query would
// see a tab that only ever errors, so the section is removed from the role's schema. Likewise a
// drag grip (arrange) or undo button whose write the caller is not allowed to run.
export function stripUnreadableRelatedLists(
  schema: AppSchema,
  roles: readonly string[],
  queryAccess: QueryAccessLookup,
  writeAccess: WriteAccessLookup,
): AppSchema {
  const can: RoleCan = {
    query: (qn) => hasAccess({ roles }, queryAccess(qn)),
    write: (qn) => hasAccess({ roles }, writeAccess(qn)),
  };
  let changed = false;
  const features = schema.features.map((feature) => {
    const next = stripFeature(feature, can);
    if (next !== feature) changed = true;
    return next;
  });
  return changed ? { ...schema, features } : schema;
}

function stripFeature(feature: FeatureSchema, can: RoleCan): FeatureSchema {
  let changed = false;
  const screens = feature.screens.map((screen) => {
    const next = stripScreen(screen, can);
    if (next !== screen) changed = true;
    return next;
  });
  return changed ? { ...feature, screens } : feature;
}

function stripScreen(screen: ScreenDefinition, can: RoleCan): ScreenDefinition {
  switch (screen.type) {
    case "projectionDetail":
      return stripProjectionDetail(screen, can.query);
    case "entityEdit":
      return stripEntityEdit(screen, can.query);
    case "entityList":
      return stripExpandableRow(screen, can);
    case "actionForm":
      return stripUndo(screen, can);
    default:
      return screen;
  }
}

function stripExpandableRow(screen: EntityListScreenDefinition, can: RoleCan): ScreenDefinition {
  const { expandableRow } = screen;
  if (expandableRow === undefined) return screen;
  if (!can.query(expandableRow.query)) {
    const { expandableRow: _removed, ...rest } = screen;
    return rest;
  }
  if (expandableRow.arrange === undefined || can.write(expandableRow.arrange.handler)) {
    return screen;
  }
  const { arrange: _removed, ...rest } = expandableRow;
  return { ...screen, expandableRow: rest };
}

function stripUndo(screen: ActionFormScreenDefinition, can: RoleCan): ScreenDefinition {
  if (screen.undo === undefined || can.write(screen.undo.handler)) return screen;
  const { undo: _removed, ...rest } = screen;
  return rest;
}

function stripEntityEdit(
  screen: EntityEditScreenDefinition,
  canRun: (qn: string) => boolean,
): ScreenDefinition {
  const { layout } = stripLayout(screen.layout, canRun);
  return layout === screen.layout ? screen : { ...screen, layout };
}

function stripProjectionDetail(
  screen: ProjectionDetailScreenDefinition,
  canRun: (qn: string) => boolean,
): ScreenDefinition {
  const { layout, removedIds } = stripLayout(screen.layout, canRun);
  if (layout === screen.layout) return screen;
  const metrics = screen.metrics?.map((metric) => stripDeadTabNavigate(metric, removedIds));
  return { ...screen, layout, ...(metrics !== undefined && { metrics }) };
}

function stripLayout(
  layout: EditLayout,
  canRun: (qn: string) => boolean,
): { readonly layout: EditLayout; readonly removedIds: readonly string[] } {
  const removedIds: string[] = [];
  const sections = layout.sections.filter((section) => {
    if (!isUnrunnableRelatedList(section, canRun)) return true;
    if (section.id !== undefined) removedIds.push(section.id);
    return false;
  });
  if (sections.length === layout.sections.length) return { layout, removedIds };
  return { layout: { ...layout, sections }, removedIds };
}

function isUnrunnableRelatedList(
  section: EditSectionSpec,
  canRun: (qn: string) => boolean,
): boolean {
  return section.kind === "relatedList" && !canRun(section.query);
}

function stripDeadTabNavigate(metric: MetricSpec, removedTabIds: readonly string[]): MetricSpec {
  const navigate = metric.navigate;
  const pointsAtRemovedTab =
    navigate?.tab !== undefined &&
    navigate.screen === undefined &&
    navigate.entity === undefined &&
    removedTabIds.includes(navigate.tab);
  if (!pointsAtRemovedTab) return metric;
  const { navigate: _removed, ...rest } = metric;
  return rest;
}
