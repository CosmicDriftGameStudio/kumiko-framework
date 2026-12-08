import type {
  ActionFormRedirect,
  ActionFormScreenDefinition,
  ActionFormSuccessItems,
  ActionFormSuccessLink,
  ScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { parseRefTarget } from "@cosmicdrift/kumiko-framework/ui-types";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { type ReactNode, useCallback, useEffect, useMemo } from "react";
import { extractIdField } from "../components/reference-create-dialog.tsx";
import { rendererWarn } from "../dev-console.ts";
import type { Dispatcher, Translate } from "../headless/index.ts";
import { applyFormatSpec, formatMoneyValue } from "../headless/index.ts";
import { REFERENCE_LIST_LOOKUP_LIMIT } from "../hooks/reference-limits.ts";
import { type ListSort, PAGE_SIZE_OPTIONS } from "../hooks/use-list-url-state.ts";
import { referenceLookupSource, referenceRowsByIdsPayload } from "../hooks/use-reference-lookup.ts";
import { useTranslation } from "../i18n.tsx";
import { type EmptyStateIcon, usePrimitives } from "../primitives.tsx";
import type { ResolvedSuccessItem, ResolvedSuccessLink } from "./action-form-support.tsx";
import { ISO_DATE_PATTERN, isMoneyValue } from "./entity-edit-prefill.ts";
import type { FeatureSchema } from "./feature-schema.ts";
import { useHomeScreenId } from "./home-screen-context.tsx";
import { type NavApi, type ScreenTarget, useNav } from "./nav.tsx";
import { lastSegment, toKebab } from "./qn.ts";
import { featureNameFromQualifiedScreenId } from "./qualify-screen-id.ts";
import { navigateToReturn, navigateWithReturnTo, useReturnHost } from "./return-to.tsx";

// Own component so useNav only runs when a start page is known: KumikoScreen
// can render this state without a NavProvider.
function ScreenMissingHomeButton({
  homeScreenId,
  testId,
}: {
  readonly homeScreenId: string;
  readonly testId: string;
}): ReactNode {
  const { Button } = usePrimitives();
  const t = useTranslation();
  const nav = useNav();
  return (
    <Button
      variant="primary"
      onClick={() => nav.navigate({ screenId: homeScreenId })}
      testId={testId}
    >
      {t("kumiko.screen-missing.home")}
    </Button>
  );
}

// EmptyState is an optional primitive: a custom registry without it keeps the
// plain card, so no page loses its title and way out.
function NotAvailableState({
  icon,
  title,
  description,
  actions,
  testId,
}: {
  readonly icon: EmptyStateIcon;
  readonly title: string;
  readonly description: ReactNode;
  readonly actions?: ReactNode;
  readonly testId: string;
}): ReactNode {
  const { EmptyState } = usePrimitives();
  return (
    <EmptyState
      icon={icon}
      title={title}
      description={description}
      actions={actions}
      testId={testId}
    />
  );
}

/** Empty state for a screen QN that is not in the schema (feature disabled for
 *  the tenant, stale link, miswired screen). The QN only goes to the console.
 *  The way back is the explicit `homeScreenId` or else the app's start page from
 *  `HomeScreenProvider`. */
export function ScreenMissingState({
  screenQn,
  homeScreenId,
  testId = "kumiko-screen-not-found",
}: {
  readonly screenQn: string;
  readonly homeScreenId?: string;
  readonly testId?: string;
}): ReactNode {
  const { Text } = usePrimitives();
  const t = useTranslation();
  const providedHomeScreenId = useHomeScreenId();
  const homeTarget = homeScreenId ?? providedHomeScreenId;
  useEffect(() => {
    rendererWarn(
      `[kumiko] screen "${screenQn}" is not in the schema (feature disabled, stale link or miswired screen).`,
    );
  }, [screenQn]);
  return (
    <NotAvailableState
      icon="unavailable"
      title={t("kumiko.screen-missing.title")}
      description={
        <>
          <Text variant="muted">{t("kumiko.screen-missing.hint")}</Text>
          <Text variant="muted">{t("kumiko.screen-missing.contact")}</Text>
        </>
      }
      actions={
        homeTarget !== undefined ? (
          <ScreenMissingHomeButton homeScreenId={homeTarget} testId={`${testId}-home`} />
        ) : undefined
      }
      testId={testId}
    />
  );
}

export function ScreenAccessDeniedBanner({
  screenQn,
  testId,
}: {
  readonly screenQn: string;
  readonly testId: string;
}): ReactNode {
  const { Banner } = usePrimitives();
  const t = useTranslation();
  useEffect(() => {
    rendererWarn(`[kumiko] access to screen "${screenQn}" denied for the current roles.`);
  }, [screenQn]);
  return (
    <Banner padded variant="error" testId={testId}>
      {t("kumiko.screen-access-denied.title")}
    </Banner>
  );
}

// ---- entity-edit ----

// Derives `<feature>:write:<entity>:<verb>` from the screen's entity
// and the schema's feature name. Matches qualifyEntityName / toKebab in
// packages/framework/src/engine/qualified-name.ts so camelCase entity
// ids (e.g. driverModel) resolve to server QNs (driver-model:create).
export function entityWriteCommand(
  featureName: string,
  entity: string,
  verb: "create" | "update" | "delete" | "restore",
): string {
  return `${toKebab(featureName)}:write:${toKebab(entity)}:${verb}`;
}

// Default "success -> back to the list" navigation. Finds the first
// entityList screen for the entity and navigates there. Create, update and
// delete all use it: each of them ends with "done editing, leave" as the
// sensible default.
export function findEntityListScreen(
  schema: FeatureSchema,
  entityName: string,
): ScreenDefinition | undefined {
  return schema.screens.find(
    (s: ScreenDefinition) => s.type === "entityList" && s.entity === entityName,
  );
}

// Unknown or deleted record id: a localized empty state with a way back
// instead of a bare error banner. Composed from shared primitives so web and
// native render it alike.
export function RecordNotFoundState({
  translate,
  onBack,
  testId = "kumiko-screen-record-missing",
}: {
  readonly translate: Translate;
  readonly onBack?: () => void;
  readonly testId?: string;
}): ReactNode {
  const { Text, Button } = usePrimitives();
  return (
    <NotAvailableState
      icon="not-found"
      title={translate("kumiko.record.not-found.title")}
      description={<Text variant="muted">{translate("kumiko.record.not-found.hint")}</Text>}
      actions={
        onBack !== undefined ? (
          <Button variant="secondary" onClick={onBack} testId="kumiko-screen-record-missing-back">
            {translate("kumiko.record.not-found.back")}
          </Button>
        ) : undefined
      }
      testId={testId}
    />
  );
}

export function useNavigateToListAfter(schema: FeatureSchema, entityName: string): () => void {
  const nav = useNav();
  return useCallback(() => {
    const list = findEntityListScreen(schema, entityName);
    if (!list) return;
    // schema.screens.id is in QN form (registry-stamped); nav.navigate
    // expects the short form. Otherwise the URL ends up double-qualified.
    nav.navigate({ screenId: lastSegment(list.id) });
  }, [nav, schema, entityName]);
}

// Default "+ New" navigation for the list toolbar: finds the first
// entityEdit screen without an entityId attachment and navigates there.
// Returns undefined when no edit screen is registered, so RenderList
// renders no "+ New" button.
//
// Schema screens come from the registry with qualified ids
// ("publicstatus:screen:component-edit"); lastSegment strips the prefix
// for nav.navigate (see ./qn.ts).
export function pageSizeOptionsFor(currentLimit: number): readonly number[] {
  return PAGE_SIZE_OPTIONS.includes(currentLimit)
    ? PAGE_SIZE_OPTIONS
    : [...PAGE_SIZE_OPTIONS, currentLimit].sort((a, b) => a - b);
}

export function resolveCreateScreenId(
  schema: FeatureSchema,
  entityName: string,
  createScreen?: string,
  createUnavailable?: boolean,
): string | undefined {
  if (createScreen !== undefined) return createScreen;
  // The role may not open the declared create target; falling back to the
  // entity's edit form would bypass the flow the app prescribes (e.g. a wizard).
  if (createUnavailable === true) return undefined;
  // allowCreate:false = update-only edit screen (create runs through a
  // lifecycle write), so it is not a "+ New" target. singleton:true opens
  // the existing record without an entityId (EntityEditSingletonBody)
  // instead of an empty create form, so it does not count for the same reason.
  const edit = schema.screens.find(
    (s: ScreenDefinition) =>
      s.type === "entityEdit" &&
      s.entity === entityName &&
      s.allowCreate !== false &&
      s.singleton !== true,
  );
  return edit !== undefined ? lastSegment(edit.id) : undefined;
}

export function useNavigateToCreateFor(
  schema: FeatureSchema,
  entityName: string,
  createScreen?: string,
  createUnavailable?: boolean,
): (() => void) | undefined {
  const nav = useNav();
  const host = useReturnHost();
  const editScreenId = useMemo(
    () => resolveCreateScreenId(schema, entityName, createScreen, createUnavailable),
    [schema, entityName, createScreen, createUnavailable],
  );
  const navigate = useCallback(() => {
    if (editScreenId !== undefined) navigateWithReturnTo(nav, { screenId: editScreenId }, host);
  }, [nav, editScreenId, host]);
  return editScreenId !== undefined ? navigate : undefined;
}

function formatSummaryValue(value: unknown, locale: string): string {
  if (isMoneyValue(value)) {
    return formatMoneyValue(value, { locale });
  }
  if (typeof value === "number") return applyFormatSpec({ format: "number", locale }, value);
  if (typeof value === "string" && ISO_DATE_PATTERN.test(value)) {
    return applyFormatSpec({ format: "date", locale }, value);
  }
  return value === null || value === undefined ? "" : String(value);
}

export function formatSummaryParams(
  prefill: Readonly<Record<string, unknown>> | undefined,
  locale: string,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(prefill ?? {}).map(([name, value]) => [name, formatSummaryValue(value, locale)]),
  );
}

// Placeholders of `successMessage`: formatted submitted values, with a
// reference field resolved to the chosen record's label. A lookup that fails or
// misses the row falls back to the raw id.
export async function resolveSuccessMessageParams(
  screen: ActionFormScreenDefinition,
  featureName: string,
  values: Readonly<Record<string, unknown>>,
  dispatcher: Dispatcher,
  locale: string,
): Promise<Record<string, string>> {
  const params = formatSummaryParams(values, locale);
  await Promise.all(
    Object.entries(screen.fields).map(async ([name, def]) => {
      const raw = values[name];
      if (def.type !== "reference" || typeof raw !== "string" || raw === "") return;
      const target = parseRefTarget(def.entity, featureName);
      const { queryQn, labelKey } = referenceLookupSource(
        target.featureName,
        target.entityName,
        def.labelField ?? "id",
      );
      const lookup = await dispatcher.query<{ rows: ReadonlyArray<Record<string, unknown>> }>(
        queryQn,
        referenceRowsByIdsPayload([raw], REFERENCE_LIST_LOOKUP_LIMIT),
      );
      if (!lookup.isSuccess) return;
      const row = lookup.data.rows.find((candidate) => candidate["id"] === raw);
      const label = row?.[labelKey];
      if (label !== undefined && label !== null) params[name] = String(label);
    }),
  );
  return params;
}

export function resolveActionFormSummary(
  summary: ActionFormScreenDefinition["summary"],
  prefill: Readonly<Record<string, unknown>> | undefined,
  translate: Translate,
  locale: string,
): { readonly title: string; readonly subtitle?: string } | undefined {
  if (summary === undefined) return undefined;
  const params = { ...formatSummaryParams(prefill, locale), ...summary.params };
  return {
    title: translate(summary.title, params),
    ...(summary.subtitle !== undefined && { subtitle: translate(summary.subtitle, params) }),
  };
}

// ---- entity-list ----

export function entityQueryCommand(featureName: string, entity: string, verb: "list"): string {
  return `${toKebab(featureName)}:query:${toKebab(entity)}:${verb}`;
}

// Server-side entity-query-handlers return the paged envelope
// `{ rows, nextCursor, total? }`. Narrow the useQuery generic to that
// shape so RenderList gets plain rows. `total` is optional: the server
// only returns it when the caller sets `totalCount: true`; `retentionDays`
// only on a trash list (`onlyDeleted`).
export type PagedRows = {
  readonly rows: Readonly<Record<string, unknown>>[];
  readonly nextCursor: string | null;
  readonly total?: number;
  readonly retentionDays?: number;
};

// Payload for the server-side list query handler (LIST_PAYLOAD_SCHEMA):
// search/sort/sortDirection/limit + offset/totalCount for pager mode OR
// cursor for infinite scroll. Shared by EntityListBody and
// ProjectionListBody so the two branches can't drift on this shape
// — entity-only additions (screen.filter, faceted filters) are
// layered on top by the caller instead of living in here.
export function buildListQueryPayload(state: {
  readonly limit: number;
  readonly search: string;
  readonly sort: ListSort | null;
  readonly usePager: boolean;
  readonly page: number;
  readonly useInfinite: boolean;
  readonly cursor: string | undefined;
}): Record<string, unknown> {
  const payload: Record<string, unknown> = { limit: state.limit };
  if (state.search !== "") payload["search"] = state.search;
  if (state.sort !== null) {
    payload["sort"] = state.sort.field;
    payload["sortDirection"] = state.sort.dir;
  }
  if (state.usePager) {
    // page=1 → offset=0, page=2 → offset=limit, etc. Server clamps itself
    // when offset >= total.
    const offset = (state.page - 1) * state.limit;
    if (offset > 0) payload["offset"] = offset;
    // totalCount: extra COUNT(*) so the pager can render "Page X of Y".
    payload["totalCount"] = true;
  } else if (state.useInfinite && state.cursor !== undefined) {
    payload["cursor"] = state.cursor;
  }
  return payload;
}

// ---- actionForm ----

type RedirectSpec = string | ActionFormRedirect | ActionFormSuccessLink;

export function redirectScreenTarget(redirect: RedirectSpec): string {
  return typeof redirect === "string" ? redirect : redirect.screen;
}

// Same-entity detection for navigate defaults: only an entityEdit screen of the
// SAME entity may receive the current record's id (it opens in UPDATE mode, which
// is what the boot validator assumes). Searched across all features.
export function isEntityEditScreenOfEntity(
  entity: string | undefined,
  targetScreen: string,
  schema: FeatureSchema,
  appFeatures: readonly FeatureSchema[],
): boolean {
  if (entity === undefined) return false;
  return [schema, ...appFeatures].some((feature) =>
    feature.screens.some(
      (s) => s.type === "entityEdit" && s.entity === entity && lastSegment(s.id) === targetScreen,
    ),
  );
}

// Record-scoped targets (actionForm, secretMint) take the shown record's id; an
// entityEdit of ANOTHER entity must not, or it would open that entity's UPDATE
// mode on the wrong id instead of create.
export function isEntityEditScreenOfOtherEntity(
  entity: string,
  targetScreen: string,
  schema: FeatureSchema,
  appFeatures: readonly FeatureSchema[],
): boolean {
  return [schema, ...appFeatures].some((feature) =>
    feature.screens.some(
      (s) => s.type === "entityEdit" && s.entity !== entity && lastSegment(s.id) === targetScreen,
    ),
  );
}

// A qualified redirect names its feature, so the search space is THAT feature
// only — the current schema's own screens must not shadow it with a same
// short-id screen of another type. An unqualified redirect searches this
// schema first (own screen wins), then every mounted feature. A named feature
// that isn't mounted (no provider / isolated test) falls back to this schema.
function findRedirectTargetScreen(
  redirect: RedirectSpec,
  schema: FeatureSchema,
  appFeatures: readonly FeatureSchema[],
): ScreenDefinition | undefined {
  const redirectScreen = redirectScreenTarget(redirect);
  const targetId = lastSegment(redirectScreen);
  const targetFeatureName = featureNameFromQualifiedScreenId(redirectScreen);
  const targetFeature =
    targetFeatureName !== undefined
      ? appFeatures.find((f) => f.featureName === targetFeatureName)
      : undefined;
  const searchSpace =
    targetFeature !== undefined
      ? targetFeature.screens
      : targetFeatureName === undefined
        ? [...schema.screens, ...appFeatures.flatMap((f) => f.screens)]
        : schema.screens;
  return searchSpace.find((s) => lastSegment(s.id) === targetId);
}

// A custom screen reads its record from the route only when the redirect names the id field.
function redirectCarriesId(redirect: RedirectSpec, target: ScreenDefinition | undefined): boolean {
  if (target === undefined) return false;
  if (target.type === "entityEdit" || target.type === "projectionDetail") return true;
  return target.type === "custom" && typeof redirect !== "string" && redirect.idFrom !== undefined;
}

// A redirect to a record screen ("show the result") is a deliberate forward
// navigation and keeps precedence over returnTo.
function redirectTargetsRecord(
  redirect: RedirectSpec,
  schema: FeatureSchema,
  appFeatures: readonly FeatureSchema[],
): boolean {
  return redirectCarriesId(redirect, findRedirectTargetScreen(redirect, schema, appFeatures));
}

// A redirect with `onlyWith` fires only when that payload field is a non-empty
// string; without `onlyWith` it always fires.
export function redirectTargetAvailable(
  redirect: string | ActionFormRedirect,
  resultData: unknown,
): boolean {
  if (typeof redirect === "string" || redirect.onlyWith === undefined) return true;
  const value = propertyOf(resultData, redirect.onlyWith);
  return typeof value === "string" && value !== "";
}

// Type-guard form narrows `returnTarget` for the caller's subsequent
// navigateToReturn(nav, returnTarget) call.
export function returnToWinsOverRedirect(
  returnTarget: ScreenTarget | undefined,
  redirect: string | ActionFormRedirect,
  schema: FeatureSchema,
  appFeatures: readonly FeatureSchema[],
): returnTarget is ScreenTarget {
  // A handOff passes values to the next step (a checked code); returning to the origin would drop them.
  const handsOverParams = typeof redirect === "object" && redirect.handOff === true;
  return (
    returnTarget !== undefined &&
    !handsOverParams &&
    !redirectTargetsRecord(redirect, schema, appFeatures)
  );
}

// Resolves an object-form redirect to a nav target — shared by
// actionForm and entityEdit (create + update) so the id
// carries over identically regardless of which screen type triggered it.
// `carriesId` gates entityId on the TARGET screen type: a redirect to a
// list screen never gets an id attached, matching actionForm's original
// behavior. The id itself prefers the write-handler's success payload
// (`submittedData`) and falls back to `fallbackRecord` — the entityEdit
// update path's already-loaded record, or the create path's just-submitted
// form values — both of which carry fields (e.g. a parent FK) the CRUD
// write executor's success payload doesn't flatly expose.
export function resolveRedirectTarget(
  redirect: RedirectSpec,
  submittedData: unknown,
  schema: FeatureSchema,
  appFeatures: readonly FeatureSchema[],
  fallbackRecord?: Readonly<Record<string, unknown>>,
): ResolvedRedirectTarget {
  const redirectScreen = redirectScreenTarget(redirect);
  const idField = typeof redirect === "string" ? "id" : (redirect.idFrom ?? "id");
  const targetId = lastSegment(redirectScreen);
  const target = findRedirectTargetScreen(redirect, schema, appFeatures);
  const carriesId = redirectCarriesId(redirect, target);
  const searchParams = redirectSearchParams(redirect, submittedData);
  if (!carriesId) return { screenId: targetId, entityId: undefined, tab: undefined, searchParams };
  const entityId =
    extractIdField(submittedData, idField) ??
    (fallbackRecord !== undefined ? extractIdField(fallbackRecord, idField) : undefined);
  return {
    screenId: targetId,
    entityId,
    tab: typeof redirect === "string" ? undefined : redirect.tab,
    searchParams,
  };
}

// Only the object form of an actionForm redirect declares searchParams; success
// links keep their own `params`. Non-string payload values leave the param out.
function redirectSearchParams(
  redirect: RedirectSpec,
  submittedData: unknown,
): Readonly<Record<string, string>> {
  const declared =
    typeof redirect === "string" || !("searchParams" in redirect)
      ? undefined
      : redirect.searchParams;
  const resolved: Record<string, string> = {};
  for (const [param, field] of Object.entries(declared ?? {})) {
    const value = propertyOf(submittedData, field);
    if (typeof value === "string") resolved[param] = value;
  }
  return resolved;
}

type ResolvedRedirectTarget = {
  readonly screenId: string;
  readonly entityId: string | undefined;
  readonly tab: string | undefined;
  readonly searchParams: Readonly<Record<string, string>>;
};

export function navigateToRedirectTarget(nav: NavApi, target: ResolvedRedirectTarget): void {
  const navTarget = {
    screenId: target.screenId,
    ...(target.entityId !== undefined && { entityId: target.entityId }),
  };
  const searchParams = {
    ...target.searchParams,
    ...(target.tab !== undefined && { tab: target.tab }),
  };
  if (Object.keys(searchParams).length === 0) nav.navigate(navTarget);
  else nav.navigate(navTarget, { searchParams });
}

// Links of the success box. Targets resolve like `redirect`; a link whose target
// needs a record id (entityEdit, projectionDetail, or custom with an explicit
// idFrom) but whose payload field holds no string id is dropped instead of
// navigating to an id-less record screen. A link without idFrom to a custom or
// other non-record screen always navigates id-less.
export function resolveSuccessLinks(
  links: readonly ActionFormSuccessLink[] | undefined,
  data: unknown,
  schema: FeatureSchema,
  appFeatures: readonly FeatureSchema[],
  nav: NavApi,
  translate: Translate,
): readonly ResolvedSuccessLink[] {
  const resolved: ResolvedSuccessLink[] = [];
  (links ?? []).forEach((link, index) => {
    const target = resolveRedirectTarget(link, data, schema, appFeatures);
    if (target.entityId === undefined && redirectTargetsRecord(link, schema, appFeatures)) return;
    const params = Object.entries(link.params ?? {}).map(
      ([param, field]) => [param, propertyOf(data, field)] as const,
    );
    if (params.some(([, value]) => typeof value !== "string")) return;
    const navTarget = {
      screenId: target.screenId,
      ...(target.entityId !== undefined && { entityId: target.entityId }),
    };
    const searchParams = {
      ...Object.fromEntries(params),
      ...(target.tab !== undefined && { tab: target.tab }),
    };
    const options = Object.keys(searchParams).length === 0 ? undefined : { searchParams };
    resolved.push({
      key: String(index),
      label: translate(link.label),
      href: nav.hrefFor(navTarget, options),
      onPress: () => nav.navigate(navTarget, options),
    });
  });
  return resolved;
}

// Hints of the success box, one per payload entry with a string label. The link resolves
// against the entry like a success link against the whole payload; an entry whose link does
// not resolve keeps its hint without a link.
export function resolveSuccessItems(
  items: ActionFormSuccessItems | undefined,
  data: unknown,
  schema: FeatureSchema,
  appFeatures: readonly FeatureSchema[],
  nav: NavApi,
  translate: Translate,
): readonly ResolvedSuccessItem[] {
  if (items === undefined) return [];
  const entries = propertyOf(data, items.field);
  if (!Array.isArray(entries)) return [];
  const resolved: ResolvedSuccessItem[] = [];
  entries.forEach((entry: unknown, index) => {
    const label = propertyOf(entry, "label");
    if (typeof label !== "string" || label === "") return;
    const [link] =
      items.link === undefined
        ? []
        : resolveSuccessLinks([items.link], entry, schema, appFeatures, nav, translate);
    resolved.push({ key: String(index), label, ...(link !== undefined && { link }) });
  });
  return resolved;
}

// Success navigation for a configured redirect — shared by entityEdit's
// save and writeHandler record actions. The string form navigates without an
// entityId; the object form resolves like actionForm's, with `record` as the
// fallback id source.
export function navigateAfterRedirect(options: {
  readonly nav: NavApi;
  readonly schema: FeatureSchema;
  readonly appFeatures: readonly FeatureSchema[];
  readonly returnTarget: ScreenTarget | undefined;
  readonly redirect: string | ActionFormRedirect;
  readonly resultData: unknown;
  readonly record: Readonly<Record<string, unknown>>;
}): void {
  const { nav, schema, appFeatures, returnTarget, redirect, resultData, record } = options;
  if (returnToWinsOverRedirect(returnTarget, redirect, schema, appFeatures)) {
    navigateToReturn(nav, returnTarget);
    return;
  }
  if (typeof redirect === "string") {
    nav.navigate({ screenId: lastSegment(redirect) });
    return;
  }
  navigateToRedirectTarget(
    nav,
    resolveRedirectTarget(redirect, resultData, schema, appFeatures, record),
  );
}

// A drawer is no navigation target, so returnTo does not apply. Redirecting onto the host
// screen would only reset its filters/scroll/tab; the drawer's close + refetch already refreshed it.
export function navigateAfterDrawerSubmit(options: {
  readonly nav: NavApi;
  readonly schema: FeatureSchema;
  readonly appFeatures: readonly FeatureSchema[];
  readonly redirect: string | ActionFormRedirect | undefined;
  readonly resultData: unknown;
}): void {
  const { nav, schema, appFeatures, redirect, resultData } = options;
  if (redirect === undefined || !redirectTargetAvailable(redirect, resultData)) return;
  const target = resolveRedirectTarget(redirect, resultData, schema, appFeatures);
  const hostScreenId = nav.route === undefined ? undefined : lastSegment(nav.route.screenId);
  const isHostScreen =
    target.screenId === hostScreenId &&
    (target.entityId === undefined || target.entityId === nav.route?.entityId) &&
    target.tab === undefined;
  if (!isHostScreen) navigateToRedirectTarget(nav, target);
}

// The update payload nests the saved projection under `data`; a changed
// parent FK lives there, not in the pre-edit `record`.
export function overlayUpdatedProjection(
  record: Readonly<Record<string, unknown>>,
  resultData: unknown,
): Readonly<Record<string, unknown>> {
  if (typeof resultData !== "object" || resultData === null) return record;
  const projection = propertyOf(resultData, "data");
  if (typeof projection !== "object" || projection === null) return record;
  return { ...record, ...projection };
}
