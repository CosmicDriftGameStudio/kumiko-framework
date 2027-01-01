// Per-role projection of a fully-built AppSchema. GET /api/schema
// used to ship the same full schema — screens, navs, workspaces, content
// collections — to every authenticated user regardless of role, relying on
// client-side UI checks (isUiAccessGranted) alone to hide what a role
// shouldn't see. That leaves the raw schema JSON itself as a disclosure
// surface (role-gated screen ids/labels/handler QNs visible to anyone who
// can read the response). This module removes what a set of roles may not
// see from the schema BEFORE it's serialized — entities and translations
// stay complete (decided: option (a), a projected schema is still one
// screen/nav/workspace registry, not a per-entity capability list).
//
// Pure function: never mutates `schema`, returns a new object only where
// something actually changed — every helper below returns the ORIGINAL
// reference when nothing needed stripping, so a fully-open role (no access
// rules anywhere, or a role matching every rule) gets back the exact same
// object graph it was given, not a structurally-equal copy. `patched` removes a
// key whose projected value is `undefined`, so no explicit `undefined` reaches
// buildAppSchema's JSON-safety check.
//
// The dispatcher's own `hasAccess` (./access.ts) is UNCHANGED by this file —
// that's the default-deny handler-invocation gate, still the sole authority
// over whether a write/query actually executes. This module only decides
// what a client's schema fetch renders/lists, using the default-VISIBLE
// `isUiAccessGranted` predicate (see its doc comment in
// @cosmicdrift/kumiko-types/handlers) — an unset `access` here means every
// signed-in user may see the entry, the opposite stance from `hasAccess`.
//
// Reference-site coverage (every place boot-validator/screens*.ts resolves a
// screen target is a site this file also projects):
//   - nav.screen / nav.parent (author-registered AND settings-hub-generated
//     navs — the latter use short ids relative to the synthetic "config"
//     feature, so target resolution applies the same isValidQn-guarded
//     qualify-or-verbatim rule uniformly, never assuming pre-qualification)
//   - nav/content-collection actions[] and createAction (TreeAction.screen —
//     always fully qualified per validateTreeAction, checked directly)
//   - rowActions/toolbarActions on entityList/projectionList (kind:"navigate"
//     resolves app-wide via a global short-id map, mirroring
//     resolveRowActionNavigateTarget; kind:"drawer" resolves same-feature
//     only, mirroring validateDrawerTargetAction)
//   - bulkActions[].screen on entityList/projectionList/relatedList (resolveScreenTargetQn)
//   - projectionDetail and dashboard header actions + projectionDetail metrics[].navigate
//   - entityEdit/actionForm/secretMint redirect + actionForm successLinks and cancelTarget
//     (resolveScreenTargetQn: same-feature short id or cross-feature QN)
//   - dashboard DashboardScreenPanel.screen (resolveScreenTargetQn)
//   - every EditSectionSpec kind's own `actions` (fields/extension/writeForm/
//     relatedList all carry one), plus relatedList's rowActions,
//     toolbarActions, rowClick.entity (via detailFor) and
//     emptyState.action — leak sites beyond the spec's literal enumeration,
//     closed here because they're real screen-navigate fields the same
//     boot-validator machinery resolves
//   - QualifiedContentCollection.nav.actions/createAction — a verbatim copy
//     distinct from the "real" nav entry's own actions, not kept in sync by
//     buildAppSchema
//   - WorkspaceSchema.definition.nav — the raw explicit nav-QN list,
//     verbatim in JSON, distinct from the computed/filtered navMembers
//   - entityList.createScreen (same-feature target, dropped when not kept)
//   - entityList.expandableRow (a relatedList: same projection as a relatedList section)
//   - listScreenId (projectionDetail/entityEdit/actionForm/secretMint/custom —
//     the breadcrumb "back to list" target). It's serialized, so a visible
//     screen would otherwise disclose a denied screen's short id. Resolved
//     the same way resolveNavParentScreen/renderer breadcrumbs do: a global
//     short-id lookup across every feature's screens (screen-helpers.ts),
//     the same convention as RowAction/ToolbarAction navigate-by-`.screen`,
//     not the same-feature-or-QN rule `resolveScreenTargetQn` uses.
//
// Deliberately OUT of scope: `TargetRef`-based `target` fields on nav/tree
// entries (an EditorPanel dispatch target, not a screen navigate — nothing
// to resolve against keptScreenQns).

import type {
  AppSchema,
  FeatureSchema,
  QualifiedContentCollection,
  WorkspaceSchema,
} from "../ui-types/app-schema.ts";
import { hasAccess } from "./access.ts";
import { resolveScreenTargetQn } from "./boot-validator/screens.ts";
import { normalizeAccessEntry, type OwnershipMap, restrictsAccess } from "./ownership.ts";
import { isValidQn, qualifyEntityName } from "./qualified-name.ts";
import { isFieldsEditSection, normalizeListColumn } from "./screen-helpers.ts";
import { isUiAccessGranted } from "./types/handlers.ts";
import type { NavDefinition } from "./types/nav.ts";
import type {
  ActionFormRedirect,
  ActionFormScreenDefinition,
  DashboardPanelDefinition,
  EditFieldSpec,
  EditLayout,
  EditRelatedListSection,
  EditSectionSpec,
  EntityEditScreenDefinition,
  EntityListExpandableRow,
  EntityListScreenDefinition,
  ListBulkAction,
  ListColumnSpec,
  ListPhoneRow,
  MetricNavigate,
  MetricSpec,
  ProjectionDetailScreenDefinition,
  ProjectionListScreenDefinition,
  RecordHeaderSpec,
  RecordHeaderSubtitlePart,
  RelatedListToolbarAction,
  RowAction,
  RowActionDownload,
  ScreenDefinition,
  SecretMintScreenDefinition,
  ToolbarAction,
} from "./types/screen.ts";
import type { TreeAction } from "./types/tree-node.ts";

type Registry = Pick<import("./types/index.ts").Registry, "getEntity" | "getWriteHandler">;

type ScreenLocation = { readonly featureName: string; readonly screen: ScreenDefinition };

type IndexedSchema = {
  readonly screensByShortId: ReadonlyMap<string, ScreenLocation>;
  readonly detailForScreens: ReadonlyMap<string, ScreenLocation>;
  readonly screensByQn: ReadonlyMap<string, ScreenDefinition>;
};

type NavContext = {
  readonly nav: NavDefinition;
  readonly qn: string;
  readonly screenQn: string | undefined;
  readonly parentQn: string | undefined;
};

type RoleView = {
  readonly roles: readonly string[];
  readonly indices: IndexedSchema;
  readonly keptScreenQns: ReadonlySet<string>;
  readonly keptNavQns: ReadonlySet<string>;
  readonly registry: Registry | undefined;
};

type FeatureView = RoleView & { readonly featureName: string };

type Changes<T> = { readonly [K in keyof T]?: T[K] | undefined };

// Returns `original` itself when every change is identical to what it already holds. A change to
// `undefined` removes the key: an explicit `undefined` would break JSON-safety.
function patched<T extends object>(original: T, wanted: Changes<NoInfer<T>>): T {
  const changes: Changes<T> = wanted;
  const next = { ...original };
  let changed = false;
  for (const key in changes) {
    const value = changes[key];
    if (value === original[key]) continue;
    changed = true;
    if (value === undefined) Reflect.deleteProperty(next, key);
    else next[key] = value;
  }
  return changed ? next : original;
}

// Same array when every element comes back identical; `undefined` from `project` drops it.
function projectEach<T>(items: readonly T[], project: (item: T) => T | undefined): readonly T[] {
  let changed = false;
  const next: T[] = [];
  for (const item of items) {
    const projected = project(item);
    if (projected !== item) changed = true;
    if (projected !== undefined) next.push(projected);
  }
  return changed ? next : items;
}

// Like projectEach, but a list the projection emptied becomes `undefined`, never `[]` — the same
// JSON-safety convention as buildAppSchema. A list that was empty to begin with stays.
function projectOrOmit<T>(
  items: readonly T[] | undefined,
  project: (item: T) => T | undefined,
): readonly T[] | undefined {
  if (items === undefined) return undefined;
  const next = projectEach(items, project);
  return next !== items && next.length === 0 ? undefined : next;
}

function filterOrOmit<T>(
  items: readonly T[] | undefined,
  isKept: (item: T) => boolean,
): readonly T[] | undefined {
  return projectOrOmit(items, (item) => (isKept(item) ? item : undefined));
}

function keepIf<T>(value: T | undefined, isKept: (value: T) => boolean): T | undefined {
  return value !== undefined && isKept(value) ? value : undefined;
}

// With `registry`, create entry points and form fields also follow the write handlers and field
// access, which the client schema does not carry.
export function projectAppSchemaForRoles(
  schema: AppSchema,
  roles: readonly string[],
  registry?: Registry,
): AppSchema {
  const indices = buildScreenIndices(schema);
  const keptScreenQns = buildKeptScreenQns(schema, roles);
  const keptNavQns = buildKeptNavQns(schema, { roles, indices, keptScreenQns, registry });
  const view: RoleView = { roles, indices, keptScreenQns, keptNavQns, registry };

  return patched(schema, {
    features: projectEach(schema.features, (feature) =>
      projectFeature(feature, { ...view, featureName: feature.featureName }),
    ),
    // An empty result behaves like `undefined` on the client (WorkspaceShell requires
    // `.length > 0` either way).
    workspaces: projectWorkspaces(schema.workspaces, view),
  });
}

// --- indices over the ORIGINAL (unprojected) schema ---

const screenQnOf = (featureName: string, screenId: string): string =>
  qualifyEntityName(featureName, "screen", screenId);

const navQnOf = (featureName: string, navId: string): string =>
  qualifyEntityName(featureName, "nav", navId);

const qnsOf = (navs: readonly NavContext[]): Set<string> => new Set(navs.map((nav) => nav.qn));

function buildKeptScreenQns(schema: AppSchema, roles: readonly string[]): ReadonlySet<string> {
  return new Set(
    schema.features.flatMap(({ featureName, screens }) =>
      screens
        .filter((screen) => isUiAccessGranted(screen.access, roles))
        .map((screen) => screenQnOf(featureName, screen.id)),
    ),
  );
}

function buildScreenIndices(schema: AppSchema): IndexedSchema {
  const screensByShortId = new Map<string, ScreenLocation>();
  const detailForScreens = new Map<string, ScreenLocation>();
  const screensByQn = new Map<string, ScreenDefinition>();
  for (const { featureName, screens } of schema.features) {
    for (const screen of screens) {
      screensByQn.set(screenQnOf(featureName, screen.id), screen);
      if (!screensByShortId.has(screen.id)) {
        screensByShortId.set(screen.id, { featureName, screen });
      }
      if (screen.detailFor !== undefined && !detailForScreens.has(screen.detailFor)) {
        detailForScreens.set(screen.detailFor, { featureName, screen });
      }
    }
  }
  return { screensByShortId, detailForScreens, screensByQn };
}

// Settings-hub-generated navs share the short-id-relative-to-owning-feature
// convention with author-registered ones (they're merged verbatim into the
// synthetic "config" feature's own `navs`) — the isValidQn guard makes this
// resolution correct for both without needing to know which regime a given
// nav came from.
function resolveNavTargetQn(featureName: string, ref: string): string {
  return isValidQn(ref) ? ref : navQnOf(featureName, ref);
}

function navContextsOf({ features }: AppSchema): readonly NavContext[] {
  return features.flatMap(({ featureName, navs = [] }) =>
    navs.map((nav) => ({
      nav,
      qn: navQnOf(featureName, nav.id),
      screenQn: nav.screen && resolveScreenTargetQn(featureName, nav.screen),
      parentQn: nav.parent && resolveNavTargetQn(featureName, nav.parent),
    })),
  );
}

// A nav goes when the role may not see it or its screen. That can take others with it, its children
// or a section left without any, so the second step repeats until nothing changes any more.
function buildKeptNavQns(
  schema: AppSchema,
  view: Omit<RoleView, "keptNavQns">,
): ReadonlySet<string> {
  const navs = navContextsOf(schema);
  const childrenByParent = Map.groupBy(navs, (nav) => nav.parentQn);
  const dropped = qnsOf(navs.filter((nav) => isNavDeniedOrDead(nav, view)));
  let droppedBefore: number;
  do {
    droppedBefore = dropped.size;
    for (const nav of navs) {
      if (isUnreachable(nav, dropped, childrenByParent)) dropped.add(nav.qn);
    }
  } while (dropped.size > droppedBefore);
  return qnsOf(navs.filter((nav) => !dropped.has(nav.qn)));
}

function isNavDeniedOrDead(
  { nav, screenQn }: NavContext,
  { roles, indices, keptScreenQns }: Omit<RoleView, "keptNavQns">,
): boolean {
  // A nav made from a content collection already carries that collection's access.
  if (screenQn === undefined) return !isUiAccessGranted(nav.access, roles);
  if (!keptScreenQns.has(screenQn)) return true;
  return !isUiAccessGranted(nav.access ?? indices.screensByQn.get(screenQn)?.access, roles);
}

export function isPureGroupingNav(
  nav: Pick<NavDefinition, "screen" | "target" | "provider">,
): boolean {
  return nav.screen === undefined && nav.target === undefined && nav.provider !== true;
}

function isUnreachable(
  { nav, qn, parentQn }: NavContext,
  dropped: ReadonlySet<string>,
  childrenByParent: ReadonlyMap<string | undefined, readonly NavContext[]>,
): boolean {
  if (parentQn !== undefined && dropped.has(parentQn)) return true;
  // The children of a `provider` nav appear at runtime and are not known here.
  if (!isPureGroupingNav(nav)) return false;
  const children = childrenByParent.get(qn) ?? [];
  return children.length > 0 && children.every((child) => dropped.has(child.qn));
}

// --- screen-target resolution helpers (mirror boot-validator/screens*.ts) ---

function isScreenTargetKept(target: string, view: FeatureView): boolean {
  return view.keptScreenQns.has(resolveScreenTargetQn(view.featureName, target));
}

function isRedirectTargetKept(
  target: string | Pick<ActionFormRedirect, "screen">,
  view: FeatureView,
): boolean {
  return isScreenTargetKept(typeof target === "string" ? target : target.screen, view);
}

function isTargetKept(target: ScreenLocation | undefined, view: FeatureView): boolean {
  if (target === undefined) return false;
  return view.keptScreenQns.has(screenQnOf(target.featureName, target.screen.id));
}

// A QN names exactly one screen; resolving it through the short-id index could land on another
// feature's same-named screen and keep a reference to a hidden one.
function isScreenRefKept(ref: string, view: FeatureView): boolean {
  if (isValidQn(ref)) return view.keptScreenQns.has(ref);
  return isTargetKept(view.indices.screensByShortId.get(ref), view);
}

function isNavigateTargetKept(
  action: { readonly screen?: string; readonly entity?: string },
  view: FeatureView,
): boolean {
  if (action.entity === undefined) {
    return action.screen !== undefined && isScreenRefKept(action.screen, view);
  }
  return isTargetKept(view.indices.detailForScreens.get(action.entity), view);
}

function keepMetricNavigate(navigate: MetricNavigate, view: FeatureView): boolean {
  if (navigate.screen === undefined && navigate.entity === undefined) return true; // same-record tab jump
  return isNavigateTargetKept(navigate, view);
}

function keepTreeAction(action: TreeAction, keptScreenQns: ReadonlySet<string>): boolean {
  if (action.screen === undefined) return true; // target-based dispatch, not a screen navigate
  return keptScreenQns.has(action.screen);
}

// --- RowAction / ToolbarAction / RelatedListToolbarAction array projectors ---

type ScreenTargetAction = RowAction | RowActionDownload | ToolbarAction | RelatedListToolbarAction;

function keepScreenTargetAction(action: ScreenTargetAction, view: FeatureView): boolean {
  if (action.kind === "drawer") {
    return view.keptScreenQns.has(screenQnOf(view.featureName, action.screen));
  }
  if (action.kind === "navigate") return isNavigateTargetKept(action, view);
  return true; // no screen target
}

function projectActionArray<TAction extends ScreenTargetAction>(
  actions: readonly TAction[] | undefined,
  view: FeatureView,
): readonly TAction[] | undefined {
  return filterOrOmit(actions, (action) => keepScreenTargetAction(action, view));
}

function projectBulkActions(
  actions: readonly ListBulkAction[] | undefined,
  view: FeatureView,
): readonly ListBulkAction[] | undefined {
  return filterOrOmit(
    actions,
    (action) => !("screen" in action) || isScreenTargetKept(action.screen, view),
  );
}

// --- EditLayout / EditSectionSpec projection ---

function projectEmptyState(
  emptyState: EditRelatedListSection["emptyState"],
  view: FeatureView,
): EditRelatedListSection["emptyState"] {
  if (emptyState?.action === undefined) return emptyState;
  if (keepScreenTargetAction(emptyState.action, view)) return emptyState;
  return patched(emptyState, { action: undefined });
}

function projectPhoneRow(
  phoneRow: ListPhoneRow | undefined,
  view: FeatureView,
): ListPhoneRow | undefined {
  if (phoneRow?.link === undefined || isScreenTargetKept(phoneRow.link.screen, view)) {
    return phoneRow;
  }
  return patched(phoneRow, { link: undefined });
}

function projectRelatedListSection(s: EntityListExpandableRow, view: FeatureView): typeof s;
function projectRelatedListSection(s: EditRelatedListSection, view: FeatureView): typeof s;
function projectRelatedListSection(
  section: EditRelatedListSection | EntityListExpandableRow,
  view: FeatureView,
): EditRelatedListSection | EntityListExpandableRow {
  return patched(section, {
    actions: projectActionArray(section.actions, view),
    rowActions: projectActionArray(section.rowActions, view),
    toolbarActions: projectActionArray(section.toolbarActions, view),
    rowClick: keepIf(section.rowClick, ({ entity }) =>
      isTargetKept(view.indices.detailForScreens.get(entity), view),
    ),
    emptyState: projectEmptyState(section.emptyState, view),
    phoneRow: projectPhoneRow(section.phoneRow, view),
  });
}

function projectEditSection(section: EditSectionSpec, view: FeatureView): EditSectionSpec {
  switch (section.kind) {
    case "relatedList":
      return patched(projectRelatedListSection(section, view), {
        bulkActions: projectBulkActions(section.bulkActions, view),
      });
    case "stepList":
      return section;
    default:
      return patched(section, { actions: projectActionArray(section.actions, view) });
  }
}

function projectEditLayout(layout: EditLayout, view: FeatureView): EditLayout {
  return patched(layout, {
    sections: projectEach(layout.sections, (s) => projectEditSection(s, view)),
  });
}

function projectMetrics(
  metrics: readonly MetricSpec[] | undefined,
  view: FeatureView,
): readonly MetricSpec[] | undefined {
  if (metrics === undefined) return undefined;
  return projectEach(metrics, (m) =>
    m.navigate === undefined || keepMetricNavigate(m.navigate, view)
      ? m
      : patched(m, { navigate: undefined }),
  );
}

function projectHeader(
  header: RecordHeaderSpec | undefined,
  view: FeatureView,
): RecordHeaderSpec | undefined {
  const subtitle = header?.subtitle;
  if (header === undefined || typeof subtitle === "string" || subtitle === undefined) {
    return header;
  }
  return patched(header, {
    subtitle: projectEach(subtitle, (part): RecordHeaderSubtitlePart => {
      if (typeof part === "string" || part.navigate === undefined) return part;
      return keepMetricNavigate(part.navigate, view) ? part : part.field;
    }),
  });
}

function projectDashboardPanel(
  panel: DashboardPanelDefinition,
  view: FeatureView,
): DashboardPanelDefinition | undefined {
  if (panel.kind !== "screen") return panel;
  if (!isScreenTargetKept(panel.screen, view)) return undefined;
  if (panel.fallback === undefined || isScreenTargetKept(panel.fallback, view)) return panel;
  // The role cannot reach the stand-in, so the tile just hides.
  return patched(panel, { fallback: undefined });
}

// --- per-screen-type projection ---

function projectListScreenId(
  listScreenId: string | undefined,
  view: FeatureView,
): string | undefined {
  return keepIf(listScreenId, (ref) => isScreenRefKept(ref, view));
}

function projectRedirect<Redirect extends string | ActionFormRedirect>(
  redirect: Redirect | undefined,
  view: FeatureView,
): Redirect | undefined {
  return keepIf(redirect, (target) => isRedirectTargetKept(target, view));
}

function projectCancelTarget(
  cancelTarget: string | false | undefined,
  view: FeatureView,
): string | false | undefined {
  return keepIf(cancelTarget, (target) => target === false || isScreenTargetKept(target, view));
}

function dropUnreachableCreateScreen(
  screen: EntityListScreenDefinition | ProjectionListScreenDefinition,
  view: FeatureView,
): EntityListScreenDefinition | ProjectionListScreenDefinition {
  if (screen.type !== "entityList" || screen.createScreen === undefined) return screen;
  const target = view.indices.screensByQn.get(
    resolveScreenTargetQn(view.featureName, screen.createScreen),
  );
  const denied = target !== undefined && isCreateDenied(target, view);
  if (isScreenTargetKept(screen.createScreen, view) && !denied) return screen;
  const { createScreen: _unreachable, ...rest } = screen;
  // Marker, not a bare delete: the renderer treats a missing createScreen as
  // "not set" and would fall back to the entity's edit form.
  return { ...rest, createUnavailable: true };
}

// Whether the write behind a create screen is refused to the role. No registered handler: unknown,
// so the screen stays as declared.
function isCreateDenied(screen: ScreenDefinition, view: FeatureView): boolean {
  const qn =
    screen.type === "entityEdit"
      ? `${qualifyEntityName(view.featureName, "write", screen.entity)}:create`
      : screen.type === "actionForm"
        ? screen.handler
        : undefined;
  if (qn === undefined) return false;
  const handler = view.registry?.getWriteHandler(qn);
  return handler !== undefined && !hasAccess({ roles: view.roles }, handler.access);
}

// Role gate only: an ownership rule depends on the row, so a role the map names keeps the field.
function isRoleLeftOut(map: OwnershipMap | undefined, view: FeatureView): boolean {
  return restrictsAccess(map) && !view.roles.some((role) => map[role] !== undefined);
}

// Fields of the entity that no row shows to these roles.
function unreadableFields(entity: string, view: FeatureView): ReadonlySet<string> {
  const fields = Object.entries(view.registry?.getEntity(entity)?.fields ?? {});
  return new Set(
    fields
      .filter(([, field]) => isRoleLeftOut(normalizeAccessEntry(field.access?.read), view))
      .map(([name]) => name),
  );
}

function projectListColumns(
  screen: EntityListScreenDefinition,
  view: FeatureView,
): readonly ListColumnSpec[] {
  const hidden = unreadableFields(screen.entity, view);
  return projectEach(screen.columns, (column) =>
    hidden.has(normalizeListColumn(column).field) ? undefined : column,
  );
}

function projectListScreen(
  original: EntityListScreenDefinition | ProjectionListScreenDefinition,
  view: FeatureView,
): ScreenDefinition {
  const screen = dropUnreachableCreateScreen(original, view);
  const projected = patched(screen, {
    rowActions: projectActionArray(screen.rowActions, view),
    toolbarActions: projectActionArray(screen.toolbarActions, view),
    bulkActions: projectBulkActions(screen.bulkActions, view),
    ...(screen.type === "entityList" && {
      phoneRow: projectPhoneRow(screen.phoneRow, view),
      columns: projectListColumns(screen, view),
    }),
  });
  if (projected.type !== "entityList" || projected.expandableRow === undefined) return projected;
  return patched(projected, {
    expandableRow: projectRelatedListSection(projected.expandableRow, view),
  });
}

function projectProjectionDetailScreen(
  screen: ProjectionDetailScreenDefinition,
  view: FeatureView,
): ScreenDefinition {
  const { banner, steps } = screen;
  return patched(screen, {
    metrics: projectMetrics(screen.metrics, view),
    header: projectHeader(screen.header, view),
    actions: projectActionArray(screen.actions, view),
    layout: projectEditLayout(screen.layout, view),
    listScreenId: projectListScreenId(screen.listScreenId, view),
    banner: banner && patched(banner, { actions: projectActionArray(banner.actions, view) }),
    steps: steps && patched(steps, { actions: projectActionArray(steps.actions, view) }),
  });
}

function projectEntityEditScreen(
  screen: EntityEditScreenDefinition,
  view: FeatureView,
): ScreenDefinition {
  const projected = patched(screen, {
    redirect: projectRedirect(screen.redirect, view),
    actions: projectActionArray(screen.actions, view),
    layout: projectEditLayout(screen.layout, view),
    listScreenId: projectListScreenId(screen.listScreenId, view),
    ...(isCreateDenied(screen, view) && { allowCreate: false }),
  });
  return projectFieldAccess(projected, view);
}

// A field the role may not write leaves the create form and turns read-only on update (both through
// writeExcludedFields, which also keeps it out of the payload); one it may not read either is gone.
function projectFieldAccess(
  screen: EntityEditScreenDefinition,
  view: FeatureView,
): EntityEditScreenDefinition {
  const fields = Object.entries(view.registry?.getEntity(screen.entity)?.fields ?? {});
  const unwritable = fields.filter(([, field]) =>
    isRoleLeftOut(normalizeAccessEntry(field.access?.write), view),
  );
  if (unwritable.length === 0) return screen;
  const excluded = unwritable.map(([name]) => name);
  const unreadable = unreadableFields(screen.entity, view);
  const hidden = new Set(excluded.filter((name) => unreadable.has(name)));
  const isShown = (spec: EditFieldSpec) =>
    !hidden.has(typeof spec === "string" ? spec : spec.field);
  const withExcluded = (declared: readonly string[] | undefined) => [
    ...new Set([...(declared ?? []), ...excluded]),
  ];
  return patched(screen, {
    writeExcludedFields: {
      create: withExcluded(screen.writeExcludedFields?.create),
      update: withExcluded(screen.writeExcludedFields?.update),
    },
    layout: patched(screen.layout, {
      sections: projectEach(screen.layout.sections, (section) => {
        if (!isFieldsEditSection(section)) return section;
        // A section this projection emptied goes with its title, unless it still offers buttons.
        const emptied = (before: number, after: number) =>
          before > 0 && after === 0 && !section.actions?.length;
        if ("groups" in section) {
          const groups = projectEach(section.groups, (group) => {
            const fields = group.fields.filter(isShown);
            if (fields.length === group.fields.length) return group;
            return fields.length === 0 ? undefined : { ...group, fields };
          });
          return emptied(section.groups.length, groups.length) ? undefined : { ...section, groups };
        }
        const fields = section.fields.filter(isShown);
        return emptied(section.fields.length, fields.length) ? undefined : { ...section, fields };
      }),
    }),
  });
}

// The hints stay without their link: what they say is still true for the role.
function projectSuccessItems(
  successItems: ActionFormScreenDefinition["successItems"],
  view: FeatureView,
): ActionFormScreenDefinition["successItems"] {
  if (successItems?.link === undefined) return successItems;
  return isRedirectTargetKept(successItems.link, view)
    ? successItems
    : { field: successItems.field };
}

function projectActionFormScreen(
  screen: ActionFormScreenDefinition,
  view: FeatureView,
): ScreenDefinition {
  return patched(screen, {
    redirect: projectRedirect(screen.redirect, view),
    successLinks: filterOrOmit(screen.successLinks, (link) => isRedirectTargetKept(link, view)),
    successItems: projectSuccessItems(screen.successItems, view),
    cancelTarget: projectCancelTarget(screen.cancelTarget, view),
    layout: projectEditLayout(screen.layout, view),
    listScreenId: projectListScreenId(screen.listScreenId, view),
  });
}

function projectSecretMintScreen(
  screen: SecretMintScreenDefinition,
  view: FeatureView,
): ScreenDefinition {
  const { confirm } = screen;
  return patched(screen, {
    redirect: projectRedirect(screen.redirect, view),
    cancelTarget: projectCancelTarget(screen.cancelTarget, view),
    layout: projectEditLayout(screen.layout, view),
    listScreenId: projectListScreenId(screen.listScreenId, view),
    confirm: confirm && patched(confirm, { layout: projectEditLayout(confirm.layout, view) }),
  });
}

function projectScreen(screen: ScreenDefinition, view: FeatureView): ScreenDefinition {
  switch (screen.type) {
    case "entityList":
    case "projectionList":
      return projectListScreen(screen, view);
    case "projectionDetail":
      return projectProjectionDetailScreen(screen, view);
    case "dashboard":
      return patched(screen, {
        panels: projectEach(screen.panels, (panel) => projectDashboardPanel(panel, view)),
        actions: projectActionArray(screen.actions, view),
      });
    case "entityEdit":
      return projectEntityEditScreen(screen, view);
    case "actionForm":
      return projectActionFormScreen(screen, view);
    case "secretMint":
      return projectSecretMintScreen(screen, view);
    case "custom":
      return patched(screen, { listScreenId: projectListScreenId(screen.listScreenId, view) });
    // configEdit / secretsEdit carry no screen-navigate fields (see
    // screen.ts's own definitions) — nothing to project.
    default:
      return screen;
  }
}

// --- nav / content-collection / workspace projection ---

function projectTreeActions(
  nav: Pick<NavDefinition, "actions" | "createAction">,
  { keptScreenQns }: RoleView,
): Pick<NavDefinition, "actions" | "createAction"> {
  const isKept = (action: TreeAction) => keepTreeAction(action, keptScreenQns);
  return {
    actions: filterOrOmit(nav.actions, isKept),
    createAction: keepIf(nav.createAction, isKept),
  };
}

function projectContentCollection(
  collection: QualifiedContentCollection,
  view: RoleView,
): QualifiedContentCollection | undefined {
  const isVisible =
    isUiAccessGranted(collection.access, view.roles) && view.keptNavQns.has(collection.navQn);
  if (!isVisible) return undefined;
  return patched(collection, {
    nav: patched(collection.nav, projectTreeActions(collection.nav, view)),
  });
}

function projectWorkspaces(
  workspaces: readonly WorkspaceSchema[] | undefined,
  { roles, keptNavQns }: RoleView,
): readonly WorkspaceSchema[] | undefined {
  const isNavKept = (qn: string) => keptNavQns.has(qn);
  return projectOrOmit(workspaces, (workspace) => {
    if (!isUiAccessGranted(workspace.definition.access, roles)) return undefined;
    // Only a workspace the projection emptied goes; one declared without members stays.
    const navMembers = filterOrOmit(workspace.navMembers, isNavKept);
    if (navMembers === undefined) return undefined;
    const nav = filterOrOmit(workspace.definition.nav, isNavKept);
    return patched(workspace, { navMembers, definition: patched(workspace.definition, { nav }) });
  });
}

function projectFeature(feature: FeatureSchema, view: FeatureView): FeatureSchema {
  const { featureName, keptScreenQns, keptNavQns } = view;
  return patched(feature, {
    screens: projectEach(feature.screens, (screen) =>
      keptScreenQns.has(screenQnOf(featureName, screen.id))
        ? projectScreen(screen, view)
        : undefined,
    ),
    navs: projectOrOmit(feature.navs, (nav) =>
      keptNavQns.has(navQnOf(featureName, nav.id))
        ? patched(nav, projectTreeActions(nav, view))
        : undefined,
    ),
    contentCollections: projectOrOmit(feature.contentCollections, (collection) =>
      projectContentCollection(collection, view),
    ),
    workspaces: projectWorkspaces(feature.workspaces, view),
  });
}
