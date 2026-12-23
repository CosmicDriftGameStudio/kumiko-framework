import type {
  ActionFormRedirect,
  ActionFormSuccessItems,
  ActionFormSuccessLink,
  ScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { extractIdField } from "../components/reference-create-dialog.tsx";
import type { Translate } from "../headless/index.ts";
import type { ResolvedSuccessItem, ResolvedSuccessLink } from "./action-form-support.tsx";
import type { FeatureSchema } from "./feature-schema.ts";
import type { NavApi, ScreenTarget } from "./nav.tsx";
import { lastSegment } from "./qn.ts";
import { featureNameFromQualifiedScreenId } from "./qualify-screen-id.ts";
import { navigateToReturn } from "./return-to.tsx";

type RedirectSpec = string | ActionFormRedirect | ActionFormSuccessLink;

export function redirectScreenTarget(redirect: RedirectSpec): string {
  return typeof redirect === "string" ? redirect : redirect.screen;
}

// A qualified redirect names its feature, so the search space is THAT feature
// only — the current schema's own screens must not shadow it with a same
// short-id screen of another type. An unqualified redirect searches this
// schema first (own screen wins), then every mounted feature. A named feature
// that isn't mounted (no provider / isolated test) falls back to this schema.
function redirectSearchSpace(
  redirectScreen: string,
  schema: FeatureSchema,
  appFeatures: readonly FeatureSchema[],
): readonly ScreenDefinition[] {
  const featureName = featureNameFromQualifiedScreenId(redirectScreen);
  if (featureName === undefined) {
    return [...schema.screens, ...appFeatures.flatMap((f) => f.screens)];
  }
  return (appFeatures.find((f) => f.featureName === featureName) ?? schema).screens;
}

function findRedirectTargetScreen(
  redirect: RedirectSpec,
  schema: FeatureSchema,
  appFeatures: readonly FeatureSchema[],
): ScreenDefinition | undefined {
  const redirectScreen = redirectScreenTarget(redirect);
  const targetId = lastSegment(redirectScreen);
  const searchSpace = redirectSearchSpace(redirectScreen, schema, appFeatures);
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
  return Object.fromEntries(
    Object.entries(declared ?? {}).flatMap(([param, field]) => {
      const value = propertyOf(submittedData, field);
      return typeof value === "string" ? [[param, value]] : [];
    }),
  );
}

type ResolvedRedirectTarget = {
  readonly screenId: string;
  readonly entityId: string | undefined;
  readonly tab: string | undefined;
  readonly searchParams: Readonly<Record<string, string>>;
};

function navTargetOf(target: ResolvedRedirectTarget): ScreenTarget {
  return {
    screenId: target.screenId,
    ...(target.entityId !== undefined && { entityId: target.entityId }),
  };
}

function withTab(
  params: Readonly<Record<string, string>>,
  tab: string | undefined,
): Readonly<Record<string, string>> {
  return { ...params, ...(tab !== undefined && { tab }) };
}

export function navigateToRedirectTarget(nav: NavApi, target: ResolvedRedirectTarget): void {
  const searchParams = withTab(target.searchParams, target.tab);
  if (Object.keys(searchParams).length === 0) nav.navigate(navTargetOf(target));
  else nav.navigate(navTargetOf(target), { searchParams });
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
  return (links ?? []).flatMap((link, index) => {
    const target = resolveRedirectTarget(link, data, schema, appFeatures);
    if (target.entityId === undefined && redirectTargetsRecord(link, schema, appFeatures)) {
      return [];
    }
    const params: Record<string, string> = {};
    for (const [param, field] of Object.entries(link.params ?? {})) {
      const value = propertyOf(data, field);
      if (typeof value !== "string") return [];
      params[param] = value;
    }
    const navTarget = navTargetOf(target);
    const searchParams = withTab(params, target.tab);
    const options = Object.keys(searchParams).length === 0 ? undefined : { searchParams };
    return [
      {
        key: String(index),
        label: translate(link.label),
        href: nav.hrefFor(navTarget, options),
        onPress: () => nav.navigate(navTarget, options),
      },
    ];
  });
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
  return entries.flatMap((entry: unknown, index) => {
    const label = propertyOf(entry, "label");
    if (typeof label !== "string" || label === "") return [];
    const [link] =
      items.link === undefined
        ? []
        : resolveSuccessLinks([items.link], entry, schema, appFeatures, nav, translate);
    return [{ key: String(index), label, ...(link !== undefined && { link }) }];
  });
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
