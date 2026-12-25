import type { AccessRule } from "@cosmicdrift/kumiko-types/handlers";
import type { AppSchema, FeatureSchema } from "../ui-types/app-schema.ts";
import { hasAccess } from "./access.ts";
import type {
  ActionFormScreenDefinition,
  EditLayout,
  EditRelatedListSection,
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
// drag grip (arrange), undo button or inline select (cell, header badge) whose write the caller is
// not allowed to run.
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
      return stripProjectionDetail(screen, can);
    case "entityEdit":
      return stripEntityEdit(screen, can);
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
  const editable = stripColumnEdits(expandableRow, can);
  if (editable.arrange === undefined || can.write(editable.arrange.handler)) {
    return editable === expandableRow ? screen : { ...screen, expandableRow: editable };
  }
  const { arrange: _removed, ...rest } = editable;
  return { ...screen, expandableRow: rest };
}

function stripUndo(screen: ActionFormScreenDefinition, can: RoleCan): ScreenDefinition {
  if (screen.undo === undefined || can.write(screen.undo.handler)) return screen;
  const { undo: _removed, ...rest } = screen;
  return rest;
}

function stripEntityEdit(screen: EntityEditScreenDefinition, can: RoleCan): ScreenDefinition {
  const { layout } = stripLayout(screen.layout, can);
  return layout === screen.layout ? screen : { ...screen, layout };
}

function stripProjectionDetail(
  screen: ProjectionDetailScreenDefinition,
  can: RoleCan,
): ScreenDefinition {
  const { layout, removedIds } = stripLayout(screen.layout, can);
  const header = stripStatusEdit(screen.header, can);
  if (layout === screen.layout && header === screen.header) return screen;
  const metrics = screen.metrics?.map((metric) => stripDeadTabNavigate(metric, removedIds));
  return {
    ...screen,
    layout,
    ...(header !== undefined && { header }),
    ...(metrics !== undefined && { metrics }),
  };
}

function stripStatusEdit(
  header: ProjectionDetailScreenDefinition["header"],
  can: RoleCan,
): ProjectionDetailScreenDefinition["header"] {
  if (header?.statusEdit === undefined || can.write(header.statusEdit.handler)) return header;
  const { statusEdit: _removed, ...rest } = header;
  return rest;
}

function stripColumnEdits<TSection extends Pick<EditRelatedListSection, "columns">>(
  section: TSection,
  can: RoleCan,
): TSection {
  let changed = false;
  const columns = section.columns.map((column) => {
    if (typeof column === "string" || column.edit === undefined || can.write(column.edit.handler)) {
      return column;
    }
    changed = true;
    const { edit: _removed, ...rest } = column;
    return rest;
  });
  return changed ? { ...section, columns } : section;
}

function stripLayout(
  layout: EditLayout,
  can: RoleCan,
): { readonly layout: EditLayout; readonly removedIds: readonly string[] } {
  const removedIds: string[] = [];
  let changed = false;
  const sections = layout.sections.flatMap((section): EditSectionSpec[] => {
    if (isUnrunnableRelatedList(section, can.query)) {
      changed = true;
      if (section.id !== undefined) removedIds.push(section.id);
      return [];
    }
    if (section.kind !== "relatedList") return [section];
    const next = stripColumnEdits(section, can);
    if (next !== section) changed = true;
    return [next];
  });
  if (!changed) return { layout, removedIds };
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
