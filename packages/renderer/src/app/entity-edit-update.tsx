import type {
  EntityDefinition,
  EntityEditScreenDefinition,
  RowAction,
  RowActionWriteHandler,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { evalFieldCondition, isRecordLocked } from "@cosmicdrift/kumiko-framework/ui-types";
import { isPlainObject } from "@cosmicdrift/kumiko-types/type-guards";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { RenderEdit, type RenderEditAction } from "../components/render-edit.tsx";
import { useDispatcher } from "../context/dispatcher-context.tsx";
import type { QueryLoadOutcome } from "../context/query-hub.ts";
import { useUserRoles } from "../context/user-roles-context.tsx";
import type { SubmitResult, Translate } from "../headless/index.ts";
import { subscribeToEntities, useLiveEntitiesForQuery } from "../hooks/live-query-entities.ts";
import { createLiveRefetchScheduler } from "../hooks/live-refetch-scheduler.ts";
import { useQuery } from "../hooks/use-query.ts";
import { useRefetchEvents } from "../hooks/use-refetch-events.ts";
import { useTranslation } from "../i18n.tsx";
import { usePrimitives } from "../primitives.tsx";
import { screenFillsHeight } from "../screen-fills-height.ts";
import { DrawerHost, useDrawerAction } from "./action-form-body.tsx";
import { useAppFeatures } from "./app-features-context.tsx";
import { useClientActionRuntime } from "./client-actions.tsx";
import { buildInitialValues, versionOf } from "./entity-edit-prefill.ts";
import type { FeatureSchema } from "./feature-schema.ts";
import { tenantCurrencyMoneyFieldNames, useMoneyCurrencyOverrides } from "./money-currency.ts";
import { useNav } from "./nav.tsx";
import { toKebab } from "./qn.ts";
import { QueryErrorBanner, QueryLoadingBanner } from "./query-state-banners.tsx";
import { buildRecordActions } from "./record-actions.ts";
import { navigateAfterRedirect, overlayUpdatedProjection } from "./redirect-navigation.ts";
import { navigateToReturnOr, useReturnHost, useReturnTarget } from "./return-to.tsx";
import {
  entityWriteCommand,
  findEntityListScreen,
  isEntityEditScreenOfOtherEntity,
  RecordNotFoundState,
  useNavigateToListAfter,
} from "./screen-shared.tsx";
import { ScreenStateFrame } from "./screen-state-frame.tsx";

// Shared by the update payload shape and the server-error path prefix so both can't drift.
const UPDATE_CHANGES_KEY = "changes";

export type EntityEditBodyProps = {
  readonly schema: FeatureSchema;
  readonly screen: EntityEditScreenDefinition;
  readonly entity: EntityDefinition;
  readonly translate?: Translate;
};

// A singleton stays on its own screen after saving (onSaved/refetch), returnTo would fight that.
export function useEntityReturnTarget(screen: EntityEditScreenDefinition) {
  const returnTarget = useReturnTarget(screen.id);
  return screen.singleton === true ? undefined : returnTarget;
}

// Update body: loads the existing record via `<feature>:query:<entity>:detail`,
// then mounts a form pre-filled with the server values and dispatches
// `<feature>:write:<entity>:update` on submit. `buildPayload` shapes the
// snapshot into Kumiko's update-event envelope `{ id, version, changes }`.
export function EntityEditUpdateBody({
  schema,
  screen,
  entity,
  entityId,
  translate,
  onCopyLink,
  autoReloadOnSave,
  onDeleted,
}: EntityEditBodyProps & {
  readonly entityId: string;
  readonly onCopyLink?: () => Promise<void> | void;
  // Singleton screens: `navigateToList` below is a
  // no-op there (no wrapping entityList screen), so a successful update
  // left the form holding the now-stale `recordVersion` it captured at
  // mount — the next submit hit a version conflict. Set by
  // EntityEditSingletonBody to re-fetch this body's own detail query after
  // a successful save; the open form adopts the fresh record and version.
  readonly autoReloadOnSave?: boolean;
  // Wired by EntityEditSingletonBody to re-run its list(limit:1) query
  // after a successful delete, so the branch flips back to the create form
  // instead of the update form continuing to display the deleted record.
  readonly onDeleted?: () => void;
}): ReactNode {
  const t = useTranslation();
  const effectiveTranslate = translate ?? t;
  const detailQn = `${toKebab(schema.featureName)}:query:${toKebab(screen.entity)}:detail`;
  const detailQuery = useQuery<Readonly<Record<string, unknown>>>(detailQn, { id: entityId });
  const nav = useNav();
  const navigateToList = useNavigateToListAfter(schema, screen.entity);
  const returnTarget = useEntityReturnTarget(screen);
  // The key no longer follows the version: a newer version is merged into the open form, only an
  // explicit discard (a confirmed header action) remounts it.
  const [formEpoch, setFormEpoch] = useState(0);
  const [formDirty, setFormDirty] = useState(false);
  const lastRecordRef = useRef<Readonly<Record<string, unknown>> | null>(null);
  if (detailQuery.data) lastRecordRef.current = detailQuery.data;
  const refetchRef = useRef(detailQuery.refetch);
  refetchRef.current = detailQuery.refetch;
  const subscribeLive = useRefetchEvents();
  const liveEntities = useLiveEntitiesForQuery(detailQn);
  useEffect(() => {
    // skip: the detail query projects no live entity
    if (liveEntities.length === 0) return;
    const scheduler = createLiveRefetchScheduler(() => refetchRef.current());
    // A resync after a reconnect carries no id and refetches, like any live query.
    const unsubscribe = subscribeToEntities(subscribeLive, liveEntities, (event) => {
      if (event.data.id === undefined || event.data.id === entityId) scheduler.trigger();
    });
    return () => {
      unsubscribe();
      scheduler.dispose();
    };
  }, [liveEntities, subscribeLive, entityId]);
  const reloadDiscardingInput = useCallback(async (): Promise<void> => {
    await refetchRef.current();
    setFormEpoch((epoch) => epoch + 1);
  }, []);

  const errorBanner = detailQuery.error ? (
    <QueryErrorBanner
      error={detailQuery.error}
      translate={effectiveTranslate}
      onRetry={detailQuery.refetch}
    />
  ) : null;
  if (detailQuery.loading && detailQuery.data === null) return <QueryLoadingBanner />;
  if (errorBanner !== null && detailQuery.data === null) {
    return <ScreenStateFrame>{errorBanner}</ScreenStateFrame>;
  }
  // Gone while the user holds input: the form and its values stay, saving is off.
  const recordGone = !detailQuery.data && formDirty && lastRecordRef.current !== null;
  const record = detailQuery.data ?? (recordGone ? lastRecordRef.current : null);
  if (!record) {
    const onBack =
      returnTarget !== undefined || findEntityListScreen(schema, screen.entity) !== undefined
        ? () => navigateToReturnOr(nav, returnTarget, navigateToList)
        : undefined;
    return (
      <RecordNotFoundState
        translate={effectiveTranslate}
        {...(onBack !== undefined && { onBack })}
      />
    );
  }
  return (
    <>
      {/* A failed refetch keeps the last good data on screen. */}
      {errorBanner}
      <EntityEditUpdateForm
        key={`${entityId}:${formEpoch}`}
        schema={schema}
        screen={screen}
        entity={entity}
        entityId={entityId}
        record={record}
        onReload={reloadDiscardingInput}
        onRefetch={detailQuery.refetchWithOutcome}
        onDirtyChange={setFormDirty}
        recordGone={recordGone}
        {...(translate !== undefined && { translate })}
        {...(onCopyLink !== undefined && { onCopyLink })}
        {...(autoReloadOnSave === true && { onSaved: () => void detailQuery.refetch() })}
        {...(onDeleted !== undefined && { onDeleted })}
      />
    </>
  );
}

function EntityEditUpdateForm({
  schema,
  screen,
  entity,
  entityId,
  record,
  onReload,
  onRefetch,
  onDirtyChange,
  recordGone,
  translate,
  onCopyLink,
  onSaved,
  onDeleted,
}: EntityEditBodyProps & {
  readonly entityId: string;
  readonly record: Readonly<Record<string, unknown>>;
  /** Refetches and remounts the form: for a header action the user confirmed to discard input for. */
  readonly onReload: () => Promise<void> | void;
  /** Refetches only; the form merges the newer record into what the user typed. */
  readonly onRefetch: () => Promise<QueryLoadOutcome>;
  readonly onDirtyChange: (dirty: boolean) => void;
  readonly recordGone: boolean;
  readonly onCopyLink?: () => Promise<void> | void;
  // See EntityEditUpdateBody's autoReloadOnSave/onDeleted docs — both are
  // no-ops unless the caller (singleton screens) wires them.
  readonly onSaved?: () => void;
  readonly onDeleted?: () => void;
}): ReactNode {
  // Seed the form with the server values for the entity's declared
  // fields; anything else (id, tenant_id, created_at…) stays out of
  // the form and lives in the closure. The record's `version` is
  // stamped into every update payload — if a concurrent writer bumps it,
  // the server returns a version-conflict and the form merges their record.
  const recordVersion = versionOf(record);
  // The controller freezes `buildPayload` at mount, so the version it stamps must come from a ref.
  const versionRef = useRef(recordVersion);
  const entityDefaultCurrency = entity.defaultCurrency ?? "EUR";
  // A money field declaring `currency: { kind: "tenant" }` resolves
  // its empty-value currency from the tenant-settings config key instead of
  // entityDefaultCurrency — `enabled` keeps the query a no-op for entities
  // without any such field. A record's own stored value (below) always wins
  // over this, regardless of the declaration.
  //
  // Only fields the record itself has no value for need the fetch at all —
  // an already-set tenant-declared field keeps its own stored currency and
  // must never block the form on this query.
  const tenantCurrencyFieldNames = useMemo(
    () =>
      tenantCurrencyMoneyFieldNames(entity.fields).filter(
        (name) => record[name] === null || record[name] === undefined,
      ),
    [entity.fields, record],
  );
  const { overrides: moneyCurrencyOverrides, loading: currencyLoading } = useMoneyCurrencyOverrides(
    entity.fields,
    tenantCurrencyFieldNames,
    entityDefaultCurrency,
  );
  const initial = useMemo(() => {
    const empty = buildInitialValues(entity.fields, entityDefaultCurrency, moneyCurrencyOverrides);
    return Object.fromEntries(
      Object.keys(entity.fields).map((name) => [name, record[name] ?? empty[name]]),
    );
  }, [entity.fields, entityDefaultCurrency, moneyCurrencyOverrides, record]);
  const shownInitialRef = useRef<typeof initial | null>(null);

  // Hand extension values (e.g. customFields jsonb) to the extension sections
  // so they show the existing data on edit instead of being write-only.
  const customFields = record["customFields"];
  const extensionInitialValues = isPlainObject(customFields) ? customFields : undefined;

  const writeCommand = entityWriteCommand(schema.featureName, screen.entity, "update");
  const deleteCommand = entityWriteCommand(schema.featureName, screen.entity, "delete");
  const buildPayload = useCallback(
    (snap: { readonly changes: Readonly<Record<string, unknown>> }): unknown => ({
      id: entityId,
      version: versionRef.current,
      [UPDATE_CHANGES_KEY]: snap.changes,
    }),
    [entityId],
  );

  const [formDirty, setFormDirty] = useState(false);
  const reportDirty = useCallback(
    (dirty: boolean) => {
      setFormDirty(dirty);
      onDirtyChange(dirty);
    },
    [onDirtyChange],
  );
  const wasEditableRef = useRef(false);
  const nav = useNav();
  const appFeatures = useAppFeatures();
  const dispatcher = useDispatcher();
  const clientActions = useClientActionRuntime();
  const t = useTranslation();
  const effectiveTranslate = translate ?? t;
  const navigateToList = useNavigateToListAfter(schema, screen.entity);
  const userRoles = useUserRoles();
  const { Banner } = usePrimitives();
  const host = useReturnHost();
  const returnTarget = useEntityReturnTarget(screen);
  const {
    drawerAction,
    drawerScreen,
    drawerInitialValues,
    drawerRecordId,
    drawerHeadingValues,
    openDrawer,
    closeDrawer,
  } = useDrawerAction(schema, screen.id);
  // Header action buttons (fw entityEdit-actions) — same shape/dispatch
  // pattern as ProjectionDetailBody.headerActions (the edited record
  // stands in for the "row"), minus the cross-feature defaultEditAction
  // lookup that doesn't apply here (this screen already IS the edit form).
  const handleRecordLeft = useCallback(
    (action: RowActionWriteHandler, resultData: unknown, deletedShownRecord: boolean) => {
      // Never return onto the just-deleted record.
      const target =
        deletedShownRecord && returnTarget?.entityId === entityId ? undefined : returnTarget;
      if (deletedShownRecord) onDeleted?.();
      if (action.redirect !== undefined) {
        navigateAfterRedirect({
          nav,
          schema,
          appFeatures,
          returnTarget: target,
          redirect: action.redirect,
          resultData,
          record,
        });
        return;
      }
      navigateToReturnOr(nav, target, () => {
        if (findEntityListScreen(schema, screen.entity) !== undefined) navigateToList();
        else if (onDeleted === undefined) void onReload();
      });
    },
    [
      nav,
      schema,
      appFeatures,
      returnTarget,
      record,
      entityId,
      navigateToList,
      onDeleted,
      onReload,
      screen.entity,
    ],
  );
  const sameEntityScreenId = useCallback(
    (targetScreen: string): string | undefined =>
      isEntityEditScreenOfOtherEntity(screen.entity, targetScreen, schema, appFeatures)
        ? undefined
        : entityId,
    [screen.entity, schema, appFeatures, entityId],
  );
  const buildSectionActions = useCallback(
    (
      actions: readonly RowAction[],
      iconOptions?: { readonly declaredIconsOnly?: boolean },
    ): readonly RenderEditAction[] | undefined =>
      buildRecordActions({
        ...iconOptions,
        actions,
        record,
        translate: effectiveTranslate,
        nav,
        host,
        dispatcher,
        openDrawer,
        onWriteSuccess: onReload,
        onRecordLeft: handleRecordLeft,
        sameEntityScreenId,
        clientActions,
        defaultWritePayloadId: entityId,
        ...(formDirty && {
          discardChanges: {
            confirm: effectiveTranslate("kumiko.form.unsavedChangesActionConfirm"),
            confirmLabel: effectiveTranslate("kumiko.form.unsavedChangesActionConfirmLabel"),
          },
        }),
      }),
    [
      formDirty,
      record,
      effectiveTranslate,
      nav,
      host,
      dispatcher,
      openDrawer,
      onReload,
      handleRecordLeft,
      sameEntityScreenId,
      clientActions,
      entityId,
    ],
  );
  const [headerActions, headerMenuActions] = useMemo(() => {
    const build = (inMenu: boolean): readonly RenderEditAction[] | undefined =>
      buildSectionActions(
        (screen.actions ?? []).filter((a) => (a.placement === "menu") === inMenu),
      );
    return [build(false), build(true)];
  }, [buildSectionActions, screen.actions]);
  const handleSubmitted = useCallback(
    (result: SubmitResult<unknown>) => {
      if (!result.isSuccess) return;
      // A second save before the refetch lands must carry the version this one produced.
      versionRef.current = Math.max(
        versionRef.current,
        versionOf(overlayUpdatedProjection(record, result.data)),
      );
      const redirect = screen.redirect;
      if (redirect !== undefined) {
        // The update handler's success payload usually reports only this
        // record's own id (event-store-executor-write.ts), so a parent FK
        // named by `idFrom` falls back to the already-loaded `record`.
        navigateAfterRedirect({
          nav,
          schema,
          appFeatures,
          returnTarget,
          redirect,
          resultData: result.data,
          record: overlayUpdatedProjection(record, result.data),
        });
      } else {
        navigateToReturnOr(nav, returnTarget, navigateToList);
        onSaved?.();
      }
    },
    [nav, screen.redirect, schema, appFeatures, record, navigateToList, onSaved, returnTarget],
  );
  const handleCancel = useCallback(
    () => navigateToReturnOr(nav, returnTarget, navigateToList),
    [nav, returnTarget, navigateToList],
  );
  const handleDelete = useCallback(async () => {
    const res = await dispatcher.write(deleteCommand, { id: entityId });
    if (!res.isSuccess) return res.error;
    // Never return onto the just-deleted record.
    const target = returnTarget?.entityId !== entityId ? returnTarget : undefined;
    navigateToReturnOr(nav, target, navigateToList);
    onDeleted?.();
    return undefined;
  }, [dispatcher, deleteCommand, entityId, navigateToList, onDeleted, returnTarget, nav]);

  // Never seed a tenant-declared money field with entityDefaultCurrency while
  // its real tenant currency is still in flight — wait instead. A
  // stored (non-empty) value is unaffected — it never reaches this branch's
  // fallback because `initial` above already prefers `record[name]`.
  // A colleague emptying such a field starts the fetch under an open form: it keeps its values and
  // the version they belong to until the currency is known, instead of unmounting with the input.
  if (!currencyLoading) {
    versionRef.current = Math.max(versionRef.current, recordVersion);
    shownInitialRef.current = initial;
  }
  if (shownInitialRef.current === null) {
    return <QueryLoadingBanner />;
  }

  // Evaluated against the stored record only, so typing in a form can never
  // flip the screen between editable and view.
  // Either condition shows the view: the server rejects saves of a locked record
  // whatever the screen says, so a screen condition can only add read-only, never lift it.
  // A record without the lock field counts as locked (isRecordLocked), matching the server.
  const viewMode =
    (screen.readOnly !== undefined && evalFieldCondition(screen.readOnly, record)) ||
    isRecordLocked(entity.lockedWhen, record);

  if (!viewMode) wasEditableRef.current = true;
  const lockedMeanwhile = viewMode && formDirty && wasEditableRef.current;

  return (
    <>
      {recordGone && (
        <Banner variant="warning" live="polite" testId="entity-edit-record-deleted">
          {effectiveTranslate("kumiko.form.live.deleted")}
        </Banner>
      )}
      {lockedMeanwhile && !recordGone && (
        <Banner variant="warning" live="polite" testId="entity-edit-record-locked">
          {effectiveTranslate("kumiko.form.live.locked")}
        </Banner>
      )}
      <RenderEdit
        screen={screen}
        entity={entity}
        featureName={schema.featureName}
        initial={shownInitialRef.current}
        {...(viewMode && { viewMode: true })}
        adoptServerChanges
        {...(recordGone && { submitBlocked: true })}
        // Real route id for the extension section (set-value UI): the update
        // form deliberately keeps `id` out of the form values, so the section
        // needs it explicitly — otherwise it renders in create mode.
        entityId={entityId}
        // Stored customFields for the extension section, so editing shows the
        // persisted values instead of behaving write-only.
        extensionInitialValues={extensionInitialValues}
        writeCommand={writeCommand}
        payloadMode="changes"
        buildPayload={buildPayload}
        serverFieldPathPrefix={`${UPDATE_CHANGES_KEY}.`}
        onSubmit={handleSubmitted}
        onDirtyChange={reportDirty}
        // allowDelete:false marks an entity without a CRUD delete (history is
        // kept) — without this gate the button dispatched against an
        // unregistered `<entity>:delete` handler.
        {...(screen.allowDelete !== false && !viewMode && { onDelete: handleDelete })}
        onCancel={handleCancel}
        onReload={onRefetch}
        {...(screenFillsHeight(screen) && { fillScreenHeight: true })}
        {...(screen.submitLabel !== undefined && { submitLabel: screen.submitLabel })}
        {...(translate !== undefined && { translate })}
        {...(onCopyLink !== undefined && { onCopyLink })}
        {...(headerActions !== undefined && { actions: headerActions })}
        {...(headerMenuActions !== undefined && { menuActions: headerMenuActions })}
        buildSectionActions={buildSectionActions}
      />
      <DrawerHost
        schema={schema}
        drawerAction={drawerAction}
        drawerScreen={drawerScreen}
        {...(drawerInitialValues !== undefined && { drawerInitialValues })}
        {...(drawerRecordId !== undefined && { drawerRecordId })}
        {...(drawerHeadingValues !== undefined && { drawerHeadingValues })}
        userRoles={userRoles}
        {...(translate !== undefined && { translate })}
        onClose={closeDrawer}
        onSuccess={() => {
          closeDrawer();
          void onReload();
        }}
      />
    </>
  );
}
