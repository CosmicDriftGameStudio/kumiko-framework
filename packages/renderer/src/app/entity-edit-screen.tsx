import type { EntityEditScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useCallback, useMemo, useRef } from "react";
import { extractCreatedId } from "../components/reference-create-dialog.tsx";
import { RenderEdit, type RenderEditControls } from "../components/render-edit.tsx";
import { useOptionalCurrentUser } from "../current-user.tsx";
import type { FormValues, SubmitResult, Translate } from "../headless/index.ts";
import { useQuery } from "../hooks/use-query.ts";
import { useOptionalTimeZone, useTranslation } from "../i18n.tsx";
import { usePrimitives } from "../primitives.tsx";
import { screenFillsHeight } from "../screen-fills-height.ts";
import { serverNowMs } from "../server-clock.ts";
import { useAppFeatures } from "./app-features-context.tsx";
import { applyEditPrefill } from "./edit-prefill.ts";
import { mergeSearchParamsIntoInitial } from "./entity-edit-prefill.ts";
import {
  type EntityEditBodyProps,
  EntityEditUpdateBody,
  useEntityReturnTarget,
} from "./entity-edit-update.tsx";
import type { FeatureSchema } from "./feature-schema.ts";
import { layoutEditFields, layoutFieldNames } from "./layout-fields.ts";
import { tenantCurrencyMoneyFieldNames, useMoneyCurrencyOverrides } from "./money-currency.ts";
import { useInitialValuesHandoff, useNav } from "./nav.tsx";
import { lastSegment } from "./qn.ts";
import { QueryErrorBanner, QueryLoadingBanner } from "./query-state-banners.tsx";
import {
  navigateToRedirectTarget,
  resolveRedirectTarget,
  returnToWinsOverRedirect,
} from "./redirect-navigation.ts";
import { navigateToReturn, navigateToReturnOr } from "./return-to.tsx";
import {
  entityQueryCommand,
  entityWriteCommand,
  type PagedRows,
  useNavigateToListAfter,
} from "./screen-shared.tsx";
import { ScreenStateFrame } from "./screen-state-frame.tsx";

export function EntityEditScreen({
  schema,
  screen,
  translate,
  entityId,
  onCopyLink,
}: {
  readonly schema: FeatureSchema;
  readonly screen: EntityEditScreenDefinition;
  readonly translate?: Translate;
  readonly entityId?: string;
  readonly onCopyLink?: () => Promise<void> | void;
}): ReactNode {
  const { Banner, Text } = usePrimitives();
  const entity = schema.entities[screen.entity];
  if (!entity) {
    return (
      <Banner padded variant="error" testId="kumiko-screen-entity-missing">
        Entity <Text variant="code">{screen.entity}</Text> referenced by screen{" "}
        <Text variant="code">{screen.id}</Text> not registered in the schema.
      </Banner>
    );
  }
  const bodyProps = { schema, screen, entity, ...(translate !== undefined && { translate }) };
  const copyProps = { ...(onCopyLink !== undefined && { onCopyLink }) };
  // Split into create-body / update-body so the update-only hooks
  // (useQuery(detail)) don't fire in create mode, and vice versa.
  // Same shape as EntityListScreen.
  if (entityId !== undefined) {
    return (
      <EntityEditUpdateBody key={entityId} {...bodyProps} {...copyProps} entityId={entityId} />
    );
  }
  if (screen.singleton === true) return <EntityEditSingletonBody {...bodyProps} {...copyProps} />;
  return <EntityEditCreateOrDisabled {...bodyProps} />;
}

function EntityEditCreateBody({
  schema,
  screen,
  entity,
  translate,
  onSaved,
}: EntityEditBodyProps & {
  // Singleton screens run without a wrapping
  // entityList screen, so `navigateToList` below is a silent no-op there —
  // without this callback, a successful create left the form stuck showing
  // the just-submitted values, and a second submit created a duplicate
  // record. Wired by EntityEditSingletonBody to re-run its list(limit:1)
  // query, which flips the branch to EntityEditUpdateBody once it sees the
  // new row.
  readonly onSaved?: () => void;
}): ReactNode {
  const nav = useNav();
  const handoffValues = useInitialValuesHandoff(screen.id);
  const appFeatures = useAppFeatures();
  const returnTarget = useEntityReturnTarget(screen);
  const entityDefaultCurrency = entity.defaultCurrency ?? "EUR";
  // A money field declaring `currency: { kind: "tenant" }` resolves
  // its empty-value currency from the tenant-settings config key instead of
  // entityDefaultCurrency — `enabled` keeps the query a no-op for entities
  // without any such field.
  const tenantCurrencyFieldNames = useMemo(
    () => tenantCurrencyMoneyFieldNames(entity.fields),
    [entity.fields],
  );
  const { overrides: moneyCurrencyOverrides, loading: currencyLoading } = useMoneyCurrencyOverrides(
    entity.fields,
    tenantCurrencyFieldNames,
    entityDefaultCurrency,
  );
  const currentUser = useOptionalCurrentUser();
  const fallbackTimeZone = useOptionalTimeZone();
  const initial = useMemo(
    () =>
      applyEditPrefill(
        mergeSearchParamsIntoInitial(entity.fields, {
          searchParams: nav.searchParams,
          urlPrefillFields: screen.urlPrefillFields,
          renderableFields: layoutFieldNames(screen),
          defaultCurrency: entityDefaultCurrency,
          ...(moneyCurrencyOverrides !== undefined && { moneyCurrencyOverrides }),
          ...(handoffValues !== undefined && { handoffValues }),
        }),
        layoutEditFields(screen),
        { now: serverNowMs(), fallbackTimeZone, user: currentUser },
      ),
    [
      entity.fields,
      nav.searchParams,
      screen,
      entityDefaultCurrency,
      moneyCurrencyOverrides,
      handoffValues,
      currentUser,
      fallbackTimeZone,
    ],
  );
  const writeCommand = entityWriteCommand(schema.featureName, screen.entity, "create");
  const navigateToList = useNavigateToListAfter(schema, screen.entity);
  const handleCancel = useCallback(
    () => navigateToReturnOr(nav, returnTarget, navigateToList),
    [nav, returnTarget, navigateToList],
  );
  // Create's write-handler success payload doesn't flatly expose a parent FK
  // (`{ kind, id, data, … }`), so an object-form redirect's `idFrom` falls
  // back to the values just submitted to the handler.
  const controlsRef = useRef<RenderEditControls<FormValues> | null>(null);
  const handleControlsReady = useCallback((controls: RenderEditControls<FormValues>) => {
    controlsRef.current = controls;
  }, []);
  const handleSubmitted = useCallback(
    (result: SubmitResult<unknown>) => {
      if (!result.isSuccess) return;
      const redirect = screen.redirect;
      if (redirect === undefined) {
        navigateToReturnOr(nav, returnTarget, navigateToList);
        onSaved?.();
      } else if (returnToWinsOverRedirect(returnTarget, redirect, schema, appFeatures)) {
        navigateToReturn(nav, returnTarget);
      } else if (typeof redirect === "string") {
        // String form unchanged: always carries the newly created
        // record's own id, regardless of the target screen's type. The
        // object form resolves like actionForm's — a child record's own id
        // is useless for a parent-detail redirect.
        const entityId = extractCreatedId(result.data);
        nav.navigate({
          screenId: lastSegment(redirect),
          ...(entityId !== undefined && { entityId }),
        });
      } else {
        const submitted = controlsRef.current?.getValues();
        navigateToRedirectTarget(
          nav,
          resolveRedirectTarget(redirect, result.data, schema, appFeatures, submitted),
        );
      }
    },
    [nav, screen.redirect, schema, appFeatures, navigateToList, onSaved, returnTarget],
  );
  // Never seed a tenant-declared money field with entityDefaultCurrency while
  // its real tenant currency is still in flight — wait instead.
  if (currencyLoading) {
    return <QueryLoadingBanner />;
  }
  // Deliberately no `actions` prop here: `screen.actions` targets an
  // EXISTING record (publish/archive/duplicate and friends), which the
  // create branch has none of yet — see EntityEditUpdateForm for the
  // wired-up counterpart.
  return (
    <RenderEdit
      screen={screen}
      entity={entity}
      featureName={schema.featureName}
      initial={initial}
      writeCommand={writeCommand}
      onSubmit={handleSubmitted}
      onControlsReady={handleControlsReady}
      onCancel={handleCancel}
      {...(screenFillsHeight(screen) && { fillScreenHeight: true })}
      {...(screen.submitLabel !== undefined && { submitLabel: screen.submitLabel })}
      {...(translate !== undefined && { translate })}
    />
  );
}

// Singleton entities (`singleton: true`, exactly one record per tenant):
// EntityEditScreen reaches here only without an entityId. Resolve the
// existing record via list(limit:1) before deciding create vs update —
// otherwise every visit without an id would create another record.
function EntityEditSingletonBody({
  onCopyLink,
  ...bodyProps
}: EntityEditBodyProps & { readonly onCopyLink?: () => Promise<void> | void }): ReactNode {
  const { schema, screen, translate } = bodyProps;
  const t = useTranslation();
  const effectiveTranslate = translate ?? t;
  const listQn = entityQueryCommand(schema.featureName, screen.entity, "list");
  const listQuery = useQuery<PagedRows>(listQn, { limit: 1 });

  const errorBanner = listQuery.error ? (
    <QueryErrorBanner
      error={listQuery.error}
      translate={effectiveTranslate}
      onRetry={listQuery.refetch}
    />
  ) : null;
  if (listQuery.loading && listQuery.data === null) return <QueryLoadingBanner />;
  if (errorBanner !== null && listQuery.data === null) {
    return <ScreenStateFrame>{errorBanner}</ScreenStateFrame>;
  }
  const rawExistingId = listQuery.data?.rows[0]?.["id"];
  const existingId = typeof rawExistingId === "string" ? rawExistingId : undefined;
  if (existingId !== undefined) {
    return (
      <>
        {/* A failed refetch keeps the last good data on screen. */}
        {errorBanner}
        <EntityEditUpdateBody
          key={existingId}
          {...bodyProps}
          entityId={existingId}
          {...(onCopyLink !== undefined && { onCopyLink })}
          autoReloadOnSave
          onDeleted={() => void listQuery.refetch()}
        />
      </>
    );
  }
  return (
    <>
      {errorBanner}
      <EntityEditCreateOrDisabled {...bodyProps} onSaved={() => void listQuery.refetch()} />
    </>
  );
}

// Shared no-entityId tail for both the plain create path and the
// singleton path's empty-table fallback: `allowCreate: false` blocks
// both the same way, since a create submit there would hit an
// unregistered `<entity>:create` handler.
function EntityEditCreateOrDisabled(
  props: EntityEditBodyProps & { readonly onSaved?: () => void },
): ReactNode {
  const { screen } = props;
  const { Banner, Text } = usePrimitives();
  if (screen.allowCreate === false) {
    return (
      <Banner padded variant="error" testId="kumiko-screen-create-disabled">
        Screen <Text variant="code">{screen.id}</Text> is update-only (allowCreate: false) — open it
        from a row action with an entity id.
      </Banner>
    );
  }
  return <EntityEditCreateBody {...props} />;
}
