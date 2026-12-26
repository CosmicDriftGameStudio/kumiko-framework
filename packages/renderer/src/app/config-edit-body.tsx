import type { ConfigCascade } from "@cosmicdrift/kumiko-framework/engine";
import type {
  ConfigEditAction,
  ConfigEditScreenDefinition,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { evalFieldCondition } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ComponentProps, type ReactNode, useMemo, useRef } from "react";
import {
  QueryOptionLabel,
  resolveOptionsQueryPayload,
} from "../components/query-options-select.tsx";
import { RenderEdit } from "../components/render-edit.tsx";
import type { RenderEditControls } from "../components/render-edit-types.ts";
import { useDispatcher } from "../context/dispatcher-context.tsx";
import type {
  Command,
  FormSnapshot,
  FormValues,
  SubmitResult,
  Translate,
} from "../headless/index.ts";
import {
  applyFormatSpec,
  buildOptionLabels,
  fieldOptionLabelKey,
  formatMoney,
} from "../headless/index.ts";
import { useQuery } from "../hooks/use-query.ts";
import { useLocale, useTranslation } from "../i18n.tsx";
import { usePrimitives } from "../primitives.tsx";
import { screenFillsHeight } from "../screen-fills-height.ts";
import { useRefetchOnOpen } from "./action-form-support.tsx";
import { useClientActionRuntime } from "./client-actions.tsx";
import { ConfigEditActionRow } from "./config-edit-action-row.tsx";
import { ConfigEditPreviewCard } from "./config-edit-preview.tsx";
import {
  buildConfigEditSchema,
  synthesizeConfigEditEntity,
  synthesizeConfigEditScreen,
} from "./config-edit-shim.ts";
import {
  buildConfigEditInitialValues,
  CONFIG_SCOPE_SOURCE,
  type ConfigValueResponse,
  configChangeCommand,
  configResetCommand,
  configResetFormValue,
  mapFailedConfigCommandIssuesToField,
  secretScopePayloadFor,
} from "./config-edit-values.ts";
import { configEditWithoutSecretFields } from "./config-edit-without-secret-fields.ts";
import type { FeatureSchema } from "./feature-schema.ts";
import { layoutEditFields } from "./layout-fields.ts";
import { literalCurrencyOverrides } from "./money-currency.ts";
import { qualifyScreenId } from "./qualify-screen-id.ts";
import { QueryErrorBanner, QueryLoadingBanner } from "./query-state-banners.tsx";
import { ScreenStateFrame } from "./screen-state-frame.tsx";
import { dispatcherErrorText } from "./write-failed-error.ts";

// ---- config-edit ----
//
// Settings form against the bundled config feature. On mount it reads
// `config:query:values` (returns ALL keys the user may read as
// `{ [qualifiedKey]: { value, scope } }`); on save it issues one
// `config:write:set` call per changed field. Singleton-per-tenant comes
// by design from the config feature (key+tenantId unique constraint), no
// bridge hack, no extra aggregate.
//
// Built in parallel to ActionFormBody: synthesized entity + entityEdit
// screen so RenderEdit can be reused; layout/field rendering/banner/submit
// button state are identical to entityEdit. The only difference is the
// customSubmit that orchestrates several config:write:set calls.

type StoredSecretRow = { readonly key: string };

function actionRowsAfterField(
  actions: readonly ConfigEditAction[] | undefined,
  translate: ComponentProps<typeof ConfigEditActionRow>["translate"],
): Pick<ComponentProps<typeof RenderEdit>, "rowAfterField"> {
  if (actions === undefined) return {};
  const rowAfterField = (fieldName: string, { dirty }: { readonly dirty: boolean }): ReactNode => {
    const here = actions.filter((action) => action.afterField === fieldName);
    if (here.length === 0) return undefined;
    return here.map((action) => (
      <ConfigEditActionRow key={action.id} action={action} dirty={dirty} translate={translate} />
    ));
  };
  return { rowAfterField };
}

// A read-only field shows its value; resetting an override from its cascade would change it anyway.
function readOnlyLayoutFieldNames(screen: EntityEditScreenDefinition): ReadonlySet<string> {
  return new Set(
    layoutEditFields(screen)
      .filter((spec) => spec.readOnly === true)
      .map((spec) => spec.field),
  );
}

// A field hidden by its `visible` condition (a provider's settings while another
// provider is picked) is not saved: the form saves what it shows.
function hiddenLayoutFieldNames(
  screen: EntityEditScreenDefinition,
  values: Readonly<Record<string, unknown>>,
): ReadonlySet<string> {
  return new Set(
    layoutEditFields(screen)
      .filter((spec) => spec.visible !== undefined && !evalFieldCondition(spec.visible, values))
      .map((spec) => spec.field),
  );
}

export function ConfigEditBody({
  schema,
  screen: declaredScreen,
  translate,
}: {
  readonly schema: FeatureSchema;
  readonly screen: ConfigEditScreenDefinition;
  readonly translate?: Translate;
}): ReactNode {
  const { ConfigCascadeView, FillContainer } = usePrimitives();
  const t = useTranslation();
  const effectiveTranslate = translate ?? t;
  const locale = useLocale().locale();
  const dispatcher = useDispatcher();
  const { notify } = useClientActionRuntime();

  // Detail load: config:query:values returns ALL keys of the tenant.
  // We map them via screen.configKeys from short to qualified name onto our
  // form field values.
  const valuesQuery = useQuery<ConfigValueResponse>("config:query:values", {
    scope: declaredScreen.scope,
  });

  const cascadeQuery = useQuery<Record<string, ConfigCascade>>("config:query:cascade", {
    scope: declaredScreen.scope,
  });

  // Platform-wide secrets live under the system tenant; the server picks that target from the
  // scope alone and only lets a SystemAdmin through.
  const secretScopePayload = secretScopePayloadFor(declaredScreen.scope);
  const secretsQuery = useQuery<readonly StoredSecretRow[]>(
    "secrets:query:list",
    secretScopePayload,
    { enabled: declaredScreen.secretKeys !== undefined },
  );
  // Retained answers (native) would seed the form with stale values that the later reload never reaches.
  const valuesAwaitingFreshAnswer = useRefetchOnOpen(valuesQuery);
  const secretsAwaitingFreshAnswer = useRefetchOnOpen(secretsQuery);
  // The form screen's access is the union of config and secrets access, so a viewer may write
  // the config keys without being allowed to list secrets: that must not take the form down.
  const secretsDenied = secretsQuery.error?.code === "access_denied";
  const screen = useMemo(
    () => (secretsDenied ? configEditWithoutSecretFields(declaredScreen) : declaredScreen),
    [secretsDenied, declaredScreen],
  );
  const secretKeys = secretsDenied ? undefined : declaredScreen.secretKeys;

  const synthEntity = useMemo(() => synthesizeConfigEditEntity(screen.fields), [screen.fields]);
  const synthScreen = useMemo(() => {
    const synthesized = synthesizeConfigEditScreen(screen);
    return screen.compact === true
      ? { ...synthesized, layout: { ...synthesized.layout, width: "settings" as const } }
      : synthesized;
  }, [screen]);

  const initial = useMemo<FormValues | null>(() => {
    if (valuesQuery.data === null) return null;
    if (secretKeys !== undefined && secretsQuery.data === null) return null;
    return buildConfigEditInitialValues({
      fields: screen.fields,
      configKeys: screen.configKeys,
      scope: screen.scope,
      secretKeys,
      values: valuesQuery.data,
      secretRows: secretsQuery.data ?? [],
    });
  }, [
    valuesQuery.data,
    secretsQuery.data,
    secretKeys,
    screen.fields,
    screen.configKeys,
    screen.scope,
  ]);
  // A stored value that predates a format check stays as it is until the user edits that field.
  const boundsSchema = useMemo(
    () => buildConfigEditSchema(screen.fields, initial ?? {}),
    [screen.fields, initial],
  );

  const readOnlyFields = useMemo(() => readOnlyLayoutFieldNames(synthScreen), [synthScreen]);

  // Cascade lookup: qualifiedKey -> ConfigCascade for the cascade display
  // under each field. Defensive `levels` shape check so foreign query mocks
  // (e.g. configEdit unit tests that only mock `config:query:values`) do not
  // crash through the cascade rendering.
  const cascades = useMemo<Record<string, ConfigCascade>>(() => {
    if (!cascadeQuery.data) return {};
    const out: Record<string, ConfigCascade> = {};
    for (const [shortName, qualified] of Object.entries(screen.configKeys)) {
      const cascade = cascadeQuery.data[qualified];
      if (cascade && Array.isArray(cascade.levels)) out[shortName] = cascade;
    }
    return out;
  }, [cascadeQuery.data, screen.configKeys]);

  // Multi-write submit: a single /api/batch call with N config:write:set
  // commands. Server-side the batch is atomic (transactional: all writes in
  // one DB tx, all-or-nothing) and browser-side it is exactly one HTTP
  // roundtrip, so there is no race between several in-flight fetches that
  // the browser could abort on a mid-submit page.reload. Promise.all over N
  // separate dispatcher.write calls was fragile: the server receives and
  // commits all N, but the browser connection pool sporadically returns
  // "Failed to fetch" for individual responses, customSubmit returns failure
  // although the write went through, and the form stays dirty.
  const formControlsRef = useRef<RenderEditControls<FormValues> | null>(null);
  // Field name -> the inherited value a reset put into the form. Save sends the reset only while
  // the field still holds that value; typing over it saves the typed value instead.
  const pendingResetsRef = useRef(new Map<string, unknown>());
  const markReset = (fieldName: string): void => {
    const levels = cascades[fieldName]?.levels ?? [];
    const formValue = configResetFormValue(screen.fields, fieldName, levels);
    formControlsRef.current?.patch({ [fieldName]: formValue });
    const qualified = screen.configKeys[fieldName];
    // An override equal to the inherited value leaves the form unchanged, so Save would never
    // send a staged reset; nothing visible changes either, so writing it now hides no edit.
    if (qualified !== undefined && Object.is(initial?.[fieldName], formValue)) {
      const reset = configResetCommand(qualified, screen.scope);
      void dispatcher.write(reset.type, reset.payload).then((result) => {
        if (!result.isSuccess) {
          formControlsRef.current?.showSubmitError(
            mapFailedConfigCommandIssuesToField(result.error, 0, [fieldName]),
          );
          return;
        }
        return cascadeQuery.refetch?.();
      });
      return;
    }
    pendingResetsRef.current.set(fieldName, formValue);
  };

  // Switches alone have nothing to collect before saving: each flip is stored at once and the
  // way back is Undo on its message.
  const switchesOnly =
    secretKeys === undefined &&
    Object.values(screen.fields).every((field) => field.type === "boolean");
  const savingRef = useRef(false);
  const autosave = async (): Promise<void> => {
    const controls = formControlsRef.current;
    if (controls === null || savingRef.current) return;
    savingRef.current = true;
    try {
      let sent: string;
      do {
        sent = JSON.stringify(controls.getValues());
        await controls.submit();
        // A switch flipped while the last save was running is still to be stored.
      } while (JSON.stringify(controls.getValues()) !== sent);
    } finally {
      savingRef.current = false;
    }
  };
  const refetchStored = async (): Promise<void> => {
    await Promise.allSettled([valuesQuery.refetch?.(), cascadeQuery.refetch?.()]);
  };
  const undoSave = (commands: readonly Command[]) => ({
    label: effectiveTranslate("kumiko.rowAction.undo"),
    onPress: () => {
      void dispatcher.batch(commands).then((undone) => {
        if (undone.isSuccess) return refetchStored();
        notify?.({ tone: "error", text: dispatcherErrorText(undone.error, effectiveTranslate) });
      });
    },
  });
  // Without an own value before, the way back is a reset, not a copy of the inherited one.
  const commandRestoring = (shortName: string): Command | undefined => {
    const qualified = screen.configKeys[shortName];
    if (qualified === undefined) return undefined;
    return valuesQuery.data?.[qualified]?.source === CONFIG_SCOPE_SOURCE[screen.scope]
      ? configChangeCommand({
          shortName,
          value: initial?.[shortName],
          screen,
          secretKey: undefined,
        })
      : configResetCommand(qualified, screen.scope);
  };

  const customSubmit = async (
    snapshot: FormSnapshot<FormValues>,
  ): Promise<SubmitResult<unknown>> => {
    const pendingResets = pendingResetsRef.current;
    const commands: Command[] = [];
    const fieldNames: string[] = [];
    const restores: Command[] = [];
    const hiddenFieldNames = hiddenLayoutFieldNames(synthScreen, snapshot.values);
    for (const [shortName, value] of Object.entries(snapshot.changes)) {
      if (hiddenFieldNames.has(shortName)) continue;
      const qualified = screen.configKeys[shortName];
      const stagedReset =
        qualified !== undefined &&
        pendingResets.has(shortName) &&
        Object.is(pendingResets.get(shortName), value);
      const command = stagedReset
        ? configResetCommand(qualified, screen.scope)
        : configChangeCommand({ shortName, value, screen, secretKey: secretKeys?.[shortName] });
      if (command === undefined) continue;
      fieldNames.push(shortName);
      commands.push(command);
      const restore = switchesOnly ? commandRestoring(shortName) : undefined;
      if (restore !== undefined) restores.push(restore);
    }
    const saved = { validationBlocked: false, isSuccess: true, data: undefined } as const;
    if (commands.length === 0) return saved;
    const result = await dispatcher.batch(commands);
    if (!result.isSuccess) {
      const { error, failedIndex } = result;
      if (switchesOnly) {
        // There is no Save button to try again with, so the switches go back to what is stored.
        notify?.({ tone: "error", text: dispatcherErrorText(error, effectiveTranslate) });
        formControlsRef.current?.patch(
          Object.fromEntries(fieldNames.map((name) => [name, initial?.[name]])),
        );
      }
      return {
        validationBlocked: false,
        isSuccess: false,
        error: mapFailedConfigCommandIssuesToField(error, failedIndex, fieldNames),
      };
    }
    pendingResets.clear();
    // Refresh the cascade disclosure + mask values after the write, otherwise
    // the display stays stale until reload; same refetch calls as onReset.
    // allSettled: the write is already committed, a failed refetch (stale
    // display) must not turn the success result into an error.
    await Promise.allSettled([
      valuesQuery.refetch?.(),
      cascadeQuery.refetch?.(),
      ...(secretKeys !== undefined ? [secretsQuery.refetch?.()] : []),
    ]);
    notify?.({
      tone: "success",
      text: effectiveTranslate("kumiko.form.saved"),
      ...(restores.length > 0 && { action: undoSave(restores) }),
    });
    return saved;
  };

  if (
    (valuesQuery.loading && valuesQuery.data === null) ||
    valuesAwaitingFreshAnswer ||
    secretsAwaitingFreshAnswer
  ) {
    return <QueryLoadingBanner />;
  }
  const failedQuery = valuesQuery.error
    ? valuesQuery
    : secretsQuery.error && !secretsDenied
      ? secretsQuery
      : null;
  if (failedQuery?.error && failedQuery.data === null) {
    return (
      <ScreenStateFrame>
        <QueryErrorBanner
          error={failedQuery.error}
          translate={effectiveTranslate}
          onRetry={failedQuery.refetch}
        />
      </ScreenStateFrame>
    );
  }
  // A failed refetch keeps the last good values on screen; only a first load without data blocks the form.
  const refetchErrorBanner = failedQuery?.error ? (
    <QueryErrorBanner
      error={failedQuery.error}
      translate={effectiveTranslate}
      onRetry={failedQuery.refetch}
    />
  ) : null;
  if (initial === null) return <QueryLoadingBanner />;
  // Cascade values of a select show the option label the select itself shows,
  // not the stored value (a UUID for optionsQuery selects).
  const cascadeValueRenderer = (
    fieldName: string,
  ): ((value: string | number | boolean) => ReactNode) | undefined => {
    const fieldDef = screen.fields[fieldName];
    // Same text the field shows for its own value; money is a bare minor amount in the field's
    // declared literal currency. A tenant-sourced currency has no resolved value here, so it keeps
    // the generic note.
    if (fieldDef?.type === "money") {
      const currency = literalCurrencyOverrides(screen.fields)[fieldName];
      if (currency === undefined) return undefined;
      return (value) =>
        typeof value === "number" ? formatMoney(value, currency, { locale }) : String(value);
    }
    if (
      fieldDef?.type === "number" ||
      fieldDef?.type === "date" ||
      fieldDef?.type === "timestamp"
    ) {
      const { type } = fieldDef;
      return (value) => applyFormatSpec({ format: type, locale }, value);
    }
    if (fieldDef?.type !== "select") return undefined;
    if (fieldDef.optionsQuery !== undefined) {
      const query = fieldDef.optionsQuery;
      const payload = resolveOptionsQueryPayload(fieldDef.optionsQueryPayload ?? {}, initial);
      return (value) => <QueryOptionLabel query={query} payload={payload} value={value} />;
    }
    if (fieldDef.options.length === 0) return undefined;
    return (value) =>
      buildOptionLabels(
        effectiveTranslate,
        (option) => fieldOptionLabelKey(schema.featureName, synthScreen.entity, fieldName, option),
        [String(value)],
      )[String(value)];
  };
  const compact = screen.compact === true;
  const previewSpec = screen.preview;
  const form = (
    <RenderEdit
      screen={synthScreen}
      entity={synthEntity}
      featureName={schema.featureName}
      actionFormScreenQn={qualifyScreenId(schema.featureName, screen.id)}
      initial={initial}
      schema={boundsSchema}
      customSubmit={customSubmit}
      onControlsReady={(controls) => {
        formControlsRef.current = controls;
      }}
      onDirtyChange={(dirty) => {
        // A discarded or typed-back form drops its reset marks, so a later Save cannot turn a
        // typed inherited value into a reset.
        if (!dirty) pendingResetsRef.current.clear();
        else if (switchesOnly) void autosave();
      }}
      {...(switchesOnly && {
        hideActions: true,
        adoptServerChanges: true,
        summary: { title: effectiveTranslate("kumiko.config.savesImmediately") },
      })}
      dirtyFooter
      validateOnChange
      disableSubmitOnFieldErrors
      {...(screenFillsHeight(screen) && { fillScreenHeight: true })}
      {...(screen.submitLabel !== undefined && { submitLabel: screen.submitLabel })}
      {...(translate !== undefined && { translate })}
      fieldAppendixPlacement="below-control"
      {...(compact && {
        recordSections: { labelTitles: true as const },
        fieldIcons: false as const,
      })}
      {...(!compact && { markChangedFields: true })}
      {...actionRowsAfterField(screen.actions, effectiveTranslate)}
      {...(previewSpec !== undefined && {
        sidebarContent: (values: Readonly<Record<string, unknown>>) => (
          <ConfigEditPreviewCard
            preview={previewSpec}
            values={values}
            translate={effectiveTranslate}
            labelOf={(fieldName) =>
              effectiveTranslate(screen.fieldLabels?.[fieldName] ?? fieldName)
            }
          />
        ),
      })}
      {...(screen.fieldDescriptions !== undefined && {
        fieldDescription: (fieldName: string) => {
          const key = screen.fieldDescriptions?.[fieldName];
          return key === undefined ? undefined : effectiveTranslate(key);
        },
      })}
      fieldAppendix={(fieldName: string) => {
        const cascade = cascades[fieldName];
        if (compact || cascade === undefined) return undefined;
        // Emptying a text field already takes its only value back.
        const filled = cascade.levels.filter((level) => level.hasValue && level.value !== "");
        const isOwnOnlyValue =
          filled.length === 1 && filled[0]?.source === CONFIG_SCOPE_SOURCE[screen.scope];
        if (isOwnOnlyValue && screen.fields[fieldName]?.type === "text") return undefined;
        const renderValue = cascadeValueRenderer(fieldName);
        return (
          <ConfigCascadeView
            cascade={cascade}
            screenScope={screen.scope}
            qualifiedKey={screen.configKeys[fieldName]}
            compact
            required={screen.requiredFields?.includes(fieldName) ?? false}
            {...(renderValue !== undefined && { renderValue })}
            {...(!readOnlyFields.has(fieldName) && {
              onReset: () => markReset(fieldName),
            })}
          />
        );
      }}
    />
  );
  const body = compact ? (
    <FillContainer testId="config-edit-compact" className="h-full min-h-0">
      {form}
    </FillContainer>
  ) : (
    form
  );
  return (
    <>
      {refetchErrorBanner}
      {body}
    </>
  );
}
