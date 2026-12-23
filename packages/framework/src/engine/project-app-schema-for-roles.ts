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
// object graph it was given, not a structurally-equal copy. That relies on
// object-spread's `...(cond && { key })` idiom already used throughout
// build-app-schema.ts: spreading `false` contributes nothing, so an
// omitted/undefined key never round-trips into an explicit `undefined`
// (buildAppSchema's own JSON-safety check would reject that).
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
import { resolveScreenTargetQn } from "./boot-validator/screens.ts";
import { isValidQn, qualifyEntityName } from "./qualified-name.ts";
import type { AccessRule } from "./types/handlers.ts";
import { isUiAccessGranted } from "./types/handlers.ts";
import type { NavDefinition } from "./types/nav.ts";
import type {
  ActionFormRedirect,
  ActionFormScreenDefinition,
  DashboardPanelDefinition,
  EditLayout,
  EditRelatedListSection,
  EditSectionSpec,
  EntityEditScreenDefinition,
  EntityListExpandableRow,
  EntityListScreenDefinition,
  ListBulkAction,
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
import type { WorkspaceDefinition } from "./types/workspace.ts";

type ScreenLocation = { readonly featureName: string; readonly screen: ScreenDefinition };

type IndexedSchema = {
  readonly screensByShortId: ReadonlyMap<string, ScreenLocation>;
  readonly detailForScreens: ReadonlyMap<string, ScreenLocation>;
  readonly screenAccessByQn: ReadonlyMap<string, AccessRule | undefined>;
};

type NavContext = {
  readonly qn: string;
  readonly featureName: string;
  readonly nav: NavDefinition;
  readonly resolvedScreenQn: string | undefined;
  readonly resolvedParentQn: string | undefined;
};

type FeatureView = {
  readonly featureName: string;
  readonly indices: IndexedSchema;
  readonly keptScreenQns: ReadonlySet<string>;
};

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

export function projectAppSchemaForRoles(schema: AppSchema, roles: readonly string[]): AppSchema {
  const keptScreenQns = buildKeptScreenQns(schema, roles);
  const indices = buildScreenIndices(schema);
  const navContexts = buildNavContexts(schema);
  const droppedNavQns = buildDroppedNavQns(
    navContexts,
    indices.screenAccessByQn,
    keptScreenQns,
    roles,
  );
  const survivingNavQns = new Set(
    navContexts.filter((ctx) => !droppedNavQns.has(ctx.qn)).map((ctx) => ctx.qn),
  );

  return patched(schema, {
    features: projectEach(schema.features, (feature) =>
      projectFeature(
        feature,
        roles,
        { featureName: feature.featureName, indices, keptScreenQns },
        droppedNavQns,
        survivingNavQns,
      ),
    ),
    // An empty result behaves like `undefined` on the client (WorkspaceShell requires
    // `.length > 0` either way).
    workspaces: projectWorkspaces(schema.workspaces, roles, survivingNavQns),
  });
}

// --- indices over the ORIGINAL (unprojected) schema ---

function buildKeptScreenQns(schema: AppSchema, roles: readonly string[]): ReadonlySet<string> {
  const kept = new Set<string>();
  for (const feature of schema.features) {
    for (const screen of feature.screens) {
      if (isUiAccessGranted(screen.access, roles)) {
        kept.add(qualifyEntityName(feature.featureName, "screen", screen.id));
      }
    }
  }
  return kept;
}

function buildScreenIndices(schema: AppSchema): IndexedSchema {
  const screensByShortId = new Map<string, ScreenLocation>();
  const detailForScreens = new Map<string, ScreenLocation>();
  const screenAccessByQn = new Map<string, AccessRule | undefined>();
  for (const { featureName, screens } of schema.features) {
    for (const screen of screens) {
      screenAccessByQn.set(qualifyEntityName(featureName, "screen", screen.id), screen.access);
      if (!screensByShortId.has(screen.id)) {
        screensByShortId.set(screen.id, { featureName, screen });
      }
      if (screen.detailFor !== undefined && !detailForScreens.has(screen.detailFor)) {
        detailForScreens.set(screen.detailFor, { featureName, screen });
      }
    }
  }
  return { screensByShortId, detailForScreens, screenAccessByQn };
}

// Settings-hub-generated navs share the short-id-relative-to-owning-feature
// convention with author-registered ones (they're merged verbatim into the
// synthetic "config" feature's own `navs`) — the isValidQn guard makes this
// resolution correct for both without needing to know which regime a given
// nav came from.
function resolveNavTargetQn(featureName: string, ref: string): string {
  return isValidQn(ref) ? ref : qualifyEntityName(featureName, "nav", ref);
}

function buildNavContexts(schema: AppSchema): readonly NavContext[] {
  const contexts: NavContext[] = [];
  for (const feature of schema.features) {
    for (const nav of feature.navs ?? []) {
      contexts.push({
        qn: qualifyEntityName(feature.featureName, "nav", nav.id),
        featureName: feature.featureName,
        nav,
        resolvedScreenQn:
          nav.screen !== undefined
            ? resolveScreenTargetQn(feature.featureName, nav.screen)
            : undefined,
        resolvedParentQn:
          nav.parent !== undefined
            ? resolveNavTargetQn(feature.featureName, nav.parent)
            : undefined,
      });
    }
  }
  return contexts;
}

// Initial per-nav drop decision (access + dead screen target) followed by a
// fixed-point propagation: a dropped parent drops its children, and a
// screenless grouping node that loses every child (and isn't a runtime
// `provider: true` node, whose children never come from other navs'
// `.parent`) drops itself too — an empty section is not worth keeping.
function buildDroppedNavQns(
  navContexts: readonly NavContext[],
  screenAccessByQn: ReadonlyMap<string, AccessRule | undefined>,
  keptScreenQns: ReadonlySet<string>,
  roles: readonly string[],
): ReadonlySet<string> {
  const childrenByParent = groupNavChildrenByParent(navContexts);
  const dropped = new Set<string>(
    navContexts
      .filter((ctx) => isNavDeniedOrDead(ctx, screenAccessByQn, keptScreenQns, roles))
      .map((ctx) => ctx.qn),
  );

  let changed = true;
  while (changed) {
    changed = false;
    for (const ctx of navContexts) {
      if (dropped.has(ctx.qn)) continue;
      if (isDroppedByPropagation(ctx, dropped, childrenByParent)) {
        dropped.add(ctx.qn);
        changed = true;
      }
    }
  }
  return dropped;
}

function groupNavChildrenByParent(
  navContexts: readonly NavContext[],
): ReadonlyMap<string, readonly NavContext[]> {
  const childrenByParent = new Map<string, NavContext[]>();
  for (const ctx of navContexts) {
    if (ctx.resolvedParentQn === undefined) continue;
    const siblings = childrenByParent.get(ctx.resolvedParentQn) ?? [];
    siblings.push(ctx);
    childrenByParent.set(ctx.resolvedParentQn, siblings);
  }
  return childrenByParent;
}

function isNavDeniedOrDead(
  ctx: NavContext,
  screenAccessByQn: ReadonlyMap<string, AccessRule | undefined>,
  keptScreenQns: ReadonlySet<string>,
  roles: readonly string[],
): boolean {
  // `nav.access` already carries `nav.access ?? collection.access` for a
  // content-collection's synthesized nav entry (feature-ui-extensions.ts
  // sets it at registration time) — no separate collection-access lookup
  // needed here.
  if (ctx.resolvedScreenQn === undefined) return !isUiAccessGranted(ctx.nav.access, roles);
  if (!keptScreenQns.has(ctx.resolvedScreenQn)) return true;
  const effectiveAccess = ctx.nav.access ?? screenAccessByQn.get(ctx.resolvedScreenQn);
  return !isUiAccessGranted(effectiveAccess, roles);
}

export function isPureGroupingNav(
  nav: Pick<NavDefinition, "screen" | "target" | "provider">,
): boolean {
  return nav.screen === undefined && nav.target === undefined && nav.provider !== true;
}

function isDroppedByPropagation(
  ctx: NavContext,
  dropped: ReadonlySet<string>,
  childrenByParent: ReadonlyMap<string, readonly NavContext[]>,
): boolean {
  if (ctx.resolvedParentQn !== undefined && dropped.has(ctx.resolvedParentQn)) return true;
  if (!isPureGroupingNav(ctx.nav)) return false;
  const children = childrenByParent.get(ctx.qn) ?? [];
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
  return view.keptScreenQns.has(qualifyEntityName(target.featureName, "screen", target.screen.id));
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
    return view.keptScreenQns.has(qualifyEntityName(view.featureName, "screen", action.screen));
  }
  if (action.kind === "navigate") return isNavigateTargetKept(action, view);
  return true; // no screen target
}

function projectActionArray<TAction extends ScreenTargetAction>(
  actions: readonly TAction[] | undefined,
  view: FeatureView,
): readonly TAction[] | undefined {
  return projectOrOmit(actions, (a) => (keepScreenTargetAction(a, view) ? a : undefined));
}

function projectBulkActions(
  actions: readonly ListBulkAction[] | undefined,
  view: FeatureView,
): readonly ListBulkAction[] | undefined {
  return projectOrOmit(actions, (a) =>
    "screen" in a && !isScreenTargetKept(a.screen, view) ? undefined : a,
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

function projectRelatedListSection(s: EntityListExpandableRow, view: FeatureView): typeof s;
function projectRelatedListSection(s: EditRelatedListSection, view: FeatureView): typeof s;
function projectRelatedListSection(
  section: EditRelatedListSection | EntityListExpandableRow,
  view: FeatureView,
): EditRelatedListSection | EntityListExpandableRow {
  const { rowClick } = section;
  return patched(section, {
    actions: projectActionArray(section.actions, view),
    rowActions: projectActionArray(section.rowActions, view),
    toolbarActions: projectActionArray(section.toolbarActions, view),
    rowClick:
      rowClick === undefined ||
      isTargetKept(view.indices.detailForScreens.get(rowClick.entity), view)
        ? rowClick
        : undefined,
    emptyState: projectEmptyState(section.emptyState, view),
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
  if (listScreenId === undefined) return undefined;
  return isScreenRefKept(listScreenId, view) ? listScreenId : undefined;
}

// guard:dup-ok sibling of projectListScreenId for a different reference kind with its own keep check
function projectRedirect<Redirect extends string | ActionFormRedirect>(
  redirect: Redirect | undefined,
  view: FeatureView,
): Redirect | undefined {
  if (redirect === undefined) return undefined;
  return isRedirectTargetKept(redirect, view) ? redirect : undefined;
}

function projectCancelTarget(
  cancelTarget: string | false | undefined,
  view: FeatureView,
): string | false | undefined {
  if (cancelTarget === undefined || cancelTarget === false) return cancelTarget;
  return isScreenTargetKept(cancelTarget, view) ? cancelTarget : undefined;
}

function dropUnreachableCreateScreen(
  screen: EntityListScreenDefinition | ProjectionListScreenDefinition,
  view: FeatureView,
): EntityListScreenDefinition | ProjectionListScreenDefinition {
  if (screen.type !== "entityList" || screen.createScreen === undefined) return screen;
  if (isScreenTargetKept(screen.createScreen, view)) return screen;
  const { createScreen: _unreachable, ...rest } = screen;
  // Marker, not a bare delete: the renderer treats a missing createScreen as
  // "not set" and would fall back to the entity's edit form.
  return { ...rest, createUnavailable: true };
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
  return patched(screen, {
    redirect: projectRedirect(screen.redirect, view),
    actions: projectActionArray(screen.actions, view),
    layout: projectEditLayout(screen.layout, view),
    listScreenId: projectListScreenId(screen.listScreenId, view),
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
    successLinks: projectOrOmit(screen.successLinks, (link) =>
      isRedirectTargetKept(link, view) ? link : undefined,
    ),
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
  keptScreenQns: ReadonlySet<string>,
): Pick<NavDefinition, "actions" | "createAction"> {
  const keep = (action: TreeAction) => (keepTreeAction(action, keptScreenQns) ? action : undefined);
  return {
    actions: projectOrOmit(nav.actions, keep),
    createAction: nav.createAction && keep(nav.createAction),
  };
}

function projectContentCollections(
  collections: readonly QualifiedContentCollection[] | undefined,
  roles: readonly string[],
  survivingNavQns: ReadonlySet<string>,
  keptScreenQns: ReadonlySet<string>,
): readonly QualifiedContentCollection[] | undefined {
  return projectOrOmit(collections, (collection) => {
    if (!isUiAccessGranted(collection.access, roles) || !survivingNavQns.has(collection.navQn)) {
      return undefined;
    }
    return patched(collection, {
      nav: patched(collection.nav, projectTreeActions(collection.nav, keptScreenQns)),
    });
  });
}

function projectWorkspaceMembership(
  ws: WorkspaceSchema,
  survivingNavQns: ReadonlySet<string>,
): WorkspaceSchema | undefined {
  const nextNavMembers = ws.navMembers.filter((qn) => survivingNavQns.has(qn));
  // Only a workspace the projection emptied is dropped; one declared without
  // members stays exactly as buildAppSchema produced it.
  if (nextNavMembers.length === 0 && ws.navMembers.length > 0) return undefined;
  const definitionNav: WorkspaceDefinition["nav"] = ws.definition.nav;
  const nextDefinitionNav = definitionNav?.filter((qn) => survivingNavQns.has(qn));
  const navMembersUnchanged = nextNavMembers.length === ws.navMembers.length;
  const definitionNavUnchanged =
    definitionNav === undefined || nextDefinitionNav?.length === definitionNav.length;
  if (navMembersUnchanged && definitionNavUnchanged) return ws;
  return {
    ...ws,
    navMembers: nextNavMembers,
    definition: patched(ws.definition, {
      nav: nextDefinitionNav?.length ? nextDefinitionNav : undefined,
    }),
  };
}

function projectWorkspaces(
  workspaces: readonly WorkspaceSchema[] | undefined,
  roles: readonly string[],
  survivingNavQns: ReadonlySet<string>,
): readonly WorkspaceSchema[] | undefined {
  return projectOrOmit(workspaces, (ws) =>
    isUiAccessGranted(ws.definition.access, roles)
      ? projectWorkspaceMembership(ws, survivingNavQns)
      : undefined,
  );
}

function projectFeature(
  feature: FeatureSchema,
  roles: readonly string[],
  view: FeatureView,
  droppedNavQns: ReadonlySet<string>,
  survivingNavQns: ReadonlySet<string>,
): FeatureSchema {
  const { featureName, keptScreenQns } = view;
  const screens = projectEach(feature.screens, (s) =>
    keptScreenQns.has(qualifyEntityName(featureName, "screen", s.id))
      ? projectScreen(s, view)
      : undefined,
  );
  const originalNavs = feature.navs ?? [];
  const navs = projectEach(originalNavs, (nav) =>
    droppedNavQns.has(qualifyEntityName(featureName, "nav", nav.id))
      ? undefined
      : patched(nav, projectTreeActions(nav, keptScreenQns)),
  );
  const contentCollections = projectContentCollections(
    feature.contentCollections,
    roles,
    survivingNavQns,
    keptScreenQns,
  );
  const workspaces = projectWorkspaces(feature.workspaces, roles, survivingNavQns);

  // Checked before patching: an untouched feature keeps a declared `navs: []`.
  if (
    screens === feature.screens &&
    navs === originalNavs &&
    contentCollections === feature.contentCollections &&
    workspaces === feature.workspaces
  ) {
    return feature;
  }
  return patched(feature, {
    screens,
    navs: navs.length > 0 ? navs : undefined,
    contentCollections,
    workspaces,
  });
}
