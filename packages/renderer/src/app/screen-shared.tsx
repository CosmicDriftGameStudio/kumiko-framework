import type { ScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useCallback, useEffect, useMemo } from "react";
import { rendererWarn } from "../dev-console.ts";
import type { Translate } from "../headless/index.ts";
import { type ListSort, PAGE_SIZE_OPTIONS } from "../hooks/use-list-url-state.ts";
import { useTranslation } from "../i18n.tsx";
import { type EmptyStateIcon, usePrimitives } from "../primitives.tsx";
import type { FeatureSchema } from "./feature-schema.ts";
import { useHomeScreenId } from "./home-screen-context.tsx";
import { useNav } from "./nav.tsx";
import { lastSegment, toKebab } from "./qn.ts";
import { navigateWithReturnTo, useReturnHost } from "./return-to.tsx";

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

// Default "+ New" navigation for the list toolbar: finds the first
// entityEdit screen without an entityId attachment and navigates there.
// Returns undefined when no edit screen is registered, so RenderList
// renders no "+ New" button.
//
// Schema screens come from the registry with qualified ids
// ("publicstatus:screen:component-edit"); lastSegment strips the prefix
// for nav.navigate (see ./qn.ts).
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
