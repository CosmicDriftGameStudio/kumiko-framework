import type {
  ConfigCascade,
  ConfigCascadeLevel,
  ConfigScope,
} from "@cosmicdrift/kumiko-framework/engine";
import type {
  ConfigEditAction,
  ConfigEditScreenDefinition,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { evalFieldCondition } from "@cosmicdrift/kumiko-framework/ui-types";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { type ComponentProps, type ReactNode, useCallback, useMemo, useRef } from "react";
import {
  QueryOptionLabel,
  resolveOptionsQueryPayload,
} from "../components/query-options-select.tsx";
import { RenderEdit } from "../components/render-edit.tsx";
import type { RenderEditControls } from "../components/render-edit-types.ts";
import { useDispatcher } from "../context/dispatcher-context.tsx";
import type {
  Command,
  DispatcherError,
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
import { configEditWithoutSecretFields } from "./config-edit-without-secret-fields.ts";
import { buildInitialValues, literalCurrencyOverrides } from "./entity-edit-prefill.ts";
import type { FeatureSchema } from "./feature-schema.ts";
import { layoutEditFields } from "./layout-fields.ts";
import { qualifyScreenId } from "./qualify-screen-id.ts";
import { QueryErrorBanner, QueryLoadingBanner } from "./query-state-banners.tsx";
import { ScreenStateFrame } from "./screen-state-frame.tsx";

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
//
// Since config-seeding the response also contains `source` (e.g.
// "system-row") for the ConfigSourceBadge. The type is kept local because
// it is only relevant here, no separate export needed.
type ConfigValueResponse = Readonly<
  Record<string, { value: string | number | boolean | undefined; scope: string; source: string }>
>;

// A money-typed config-edit field renders through RenderField's entityEdit
// `{amount, currency}` payload shape (render-field.tsx), but
// `ConfigKeyType` (write-helpers.ts validateType) only ever knows
// number/boolean/text/select — a config value is always a bare scalar.
// Unwrap back to the amount before it hits config:write:set.
function unwrapMoneyValue(value: unknown): unknown {
  if (typeof value === "object" && value !== null && "amount" in value) {
    const amount = value.amount;
    if (typeof amount === "number") return amount;
  }
  return value;
}

const CONFIG_SCOPE_SOURCE = {
  user: "user-row",
  tenant: "tenant-row",
  system: "system-row",
} as const satisfies Record<ConfigScope, ConfigCascadeLevel["source"]>;

function isWriteOnlyTextField(
  fieldDef: ConfigEditScreenDefinition["fields"][string] | undefined,
): boolean {
  return fieldDef?.type === "text" && fieldDef.writeOnly === true;
}

function hasStoredValue(stored: unknown): boolean {
  return stored !== undefined && stored !== null && stored !== "";
}

const CONFIG_WRITE_ISSUE_PATH = "value";

// write-helpers report every issue at `value`; in a batch that path is
// meaningless to the form, so point it at the field whose command failed.
function mapFailedConfigCommandIssuesToField(
  error: DispatcherError,
  failedIndex: number,
  commandFieldNames: readonly string[],
): DispatcherError {
  const fieldName = commandFieldNames[failedIndex];
  const fields = error.details?.fields;
  if (fieldName === undefined || fields === undefined) return error;
  return {
    ...error,
    details: {
      ...error.details,
      fields: fields.map((issue) => {
        if (issue.path === CONFIG_WRITE_ISSUE_PATH) return { ...issue, path: fieldName };
        if (issue.path.startsWith(`${CONFIG_WRITE_ISSUE_PATH}.`)) {
          return {
            ...issue,
            path: `${fieldName}${issue.path.slice(CONFIG_WRITE_ISSUE_PATH.length)}`,
          };
        }
        return issue;
      }),
    },
  };
}

// A money field without a declared default starts empty too (buildInitialValues
// maps it to 0, which a save would persist as a deliberate "0" override); numbers
// are handled there, except a required one, which config fields never are.
function buildConfigEditDefaults(
  fields: ConfigEditScreenDefinition["fields"],
): Record<string, unknown> {
  const defaults = buildInitialValues(fields) as Record<string, unknown>; // @cast-boundary render-helper
  for (const [shortName, fieldDef] of Object.entries(fields)) {
    const { type, default: fieldDefault } = fieldDef as { type?: string; default?: unknown }; // @cast-boundary schema-walk
    if ((type === "number" || type === "money") && fieldDefault === undefined) {
      defaults[shortName] = undefined;
    }
  }
  return defaults;
}

type StoredSecretRow = { readonly key: string };

// Stable identities: the payload is a useQuery key.
const SYSTEM_SECRET_SCOPE = { scope: "system" } as const;
const NO_SECRET_SCOPE = {} as const;

function secretScopePayloadFor(scope: string): typeof SYSTEM_SECRET_SCOPE | typeof NO_SECRET_SCOPE {
  return scope === "system" ? SYSTEM_SECRET_SCOPE : NO_SECRET_SCOPE;
}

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

function isEmptyNumericFormValue(value: unknown): boolean {
  if (value === undefined || value === null || value === "") return true;
  return typeof value === "number" && !Number.isFinite(value);
}

// Config values are string|number|boolean; the form state expects the field's native type.
function configFormValue(fieldDef: unknown, stored: string | number | boolean): unknown {
  const ftype = propertyOf(fieldDef, "type");
  if (ftype === "number" || ftype === "money") {
    return typeof stored === "number" ? stored : Number(stored);
  }
  if (ftype === "boolean") return typeof stored === "boolean" ? stored : stored === "true";
  return typeof stored === "string" ? stored : String(stored);
}

// Same wire shape as a writeOnly config field: null removes, a string replaces.
function secretChangeCommand(
  secretKey: string,
  value: unknown,
  secretScopePayload: ReturnType<typeof secretScopePayloadFor>,
): Command | undefined {
  if (value === null) {
    return { type: "secrets:write:delete", payload: { key: secretKey, ...secretScopePayload } };
  }
  if (typeof value === "string" && value.trim() !== "") {
    return { type: "secrets:write:set", payload: { key: secretKey, value, ...secretScopePayload } };
  }
  return undefined;
}

// One changed form value to its write command; undefined when nothing has to be sent.
function configChangeCommand({
  shortName,
  value,
  screen,
  secretKey,
  secretScopePayload,
}: {
  shortName: string;
  value: unknown;
  screen: ConfigEditScreenDefinition;
  secretKey: string | undefined;
  secretScopePayload: ReturnType<typeof secretScopePayloadFor>;
}): Command | undefined {
  if (secretKey !== undefined) return secretChangeCommand(secretKey, value, secretScopePayload);
  const qualified = screen.configKeys[shortName];
  if (qualified === undefined) return undefined;
  const fieldDef = screen.fields[shortName] as { type?: string; optionsQuery?: string } | undefined; // @cast-boundary schema-walk
  const ftype = fieldDef?.type;
  const reset: Command = {
    type: "config:write:reset",
    payload: { key: qualified, scope: screen.scope },
  };
  if (isWriteOnlyTextField(screen.fields[shortName])) {
    // true (untouched/undone) and "" mean keep the stored secret; null removes it.
    if (value === null) return reset;
    if (typeof value === "string" && value !== "") {
      return {
        type: "config:write:set",
        payload: { key: qualified, value, scope: screen.scope },
      };
    }
    return undefined;
  }
  // A query-backed select is cleared to "" when its dependent value became
  // invalid. config:write:set would store that as an empty override (the
  // badge shows "Mandant" with no value); reset falls back to the inherited
  // value. set can't do it: deleting the row is irreversible, reset is
  // the high-risk handler.
  if (ftype === "select" && fieldDef?.optionsQuery !== undefined && value === "") return reset;
  // Cleared number/money: drop this scope's override instead of storing an empty value.
  const storedValue = ftype === "money" ? unwrapMoneyValue(value) : value;
  if ((ftype === "number" || ftype === "money") && isEmptyNumericFormValue(storedValue)) {
    return reset;
  }
  return {
    type: "config:write:set",
    payload: { key: qualified, value: storedValue, scope: screen.scope },
  };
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

  // Initial values: per field name, fetch the value from `values[qualifiedKey]`.
  // If the key is missing on the server (= never set), we use the field
  // default (createTextField/createNumberField/...).
  // String-coerce only for text fields; other types should already be the
  // native type in the response.
  const initial = useMemo<FormValues | null>(() => {
    if (valuesQuery.data === null) return null;
    if (secretKeys !== undefined && secretsQuery.data === null) return null;
    const storedSecretKeys = new Set((secretsQuery.data ?? []).map((row) => row.key));
    const out: Record<string, unknown> = {};
    const defaults = buildConfigEditDefaults(screen.fields);
    for (const [shortName, fieldDef] of Object.entries(screen.fields)) {
      const secretKey = secretKeys?.[shortName];
      if (secretKey !== undefined) {
        out[shortName] = storedSecretKeys.has(secretKey) ? true : null;
        continue;
      }
      const qualified = screen.configKeys[shortName];
      if (qualified === undefined) {
        // The author declared a field without a mapping: take the default.
        // The boot validator pins this, it should never hit at runtime.
        out[shortName] = defaults[shortName];
        continue;
      }
      const stored = valuesQuery.data[qualified]?.value;
      // The read carries a mask (or nothing); only whether a value exists is
      // meaningful, so the field gets the writeOnly wire shape true / null.
      // The read is the effective value: an inherited one is not "set" on this
      // scope, and a reset here would remove nothing.
      if (isWriteOnlyTextField(fieldDef)) {
        const ownedByThisScope =
          valuesQuery.data[qualified]?.source === CONFIG_SCOPE_SOURCE[screen.scope];
        out[shortName] = ownedByThisScope && hasStoredValue(stored) ? true : null;
        continue;
      }
      out[shortName] =
        stored === undefined ? defaults[shortName] : configFormValue(fieldDef, stored);
    }
    return out;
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
    const activeIndex = levels.findIndex((level) => level.isActive);
    const inheritedValue = levels.slice(activeIndex + 1).find((level) => level.hasValue)?.value;
    const fieldDef = screen.fields[fieldName];
    const formValue = isWriteOnlyTextField(fieldDef)
      ? null
      : inheritedValue === undefined
        ? buildConfigEditDefaults(screen.fields)[fieldName]
        : configFormValue(fieldDef, inheritedValue);
    formControlsRef.current?.patch({ [fieldName]: formValue });
    const qualified = screen.configKeys[fieldName];
    // An override equal to the inherited value leaves the form unchanged, so Save would never
    // send a staged reset; nothing visible changes either, so writing it now hides no edit.
    if (qualified !== undefined && Object.is(initial?.[fieldName], formValue)) {
      void dispatcher
        .write("config:write:reset", { key: qualified, scope: screen.scope })
        .then((result) => {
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

  const customSubmit = useCallback(
    async (snapshot: FormSnapshot<FormValues>): Promise<SubmitResult<unknown>> => {
      const commands: Command[] = [];
      const commandFieldNames: string[] = [];
      const hiddenFieldNames = hiddenLayoutFieldNames(synthScreen, snapshot.values);
      const pendingResets = pendingResetsRef.current;
      for (const [shortName, value] of Object.entries(snapshot.changes)) {
        if (hiddenFieldNames.has(shortName)) continue;
        const qualified = screen.configKeys[shortName];
        if (
          qualified !== undefined &&
          pendingResets.has(shortName) &&
          Object.is(pendingResets.get(shortName), value)
        ) {
          commandFieldNames.push(shortName);
          commands.push({
            type: "config:write:reset",
            payload: { key: qualified, scope: screen.scope },
          });
          continue;
        }
        const command = configChangeCommand({
          shortName,
          value,
          screen,
          secretKey: secretKeys?.[shortName],
          secretScopePayload,
        });
        if (command === undefined) continue;
        commandFieldNames.push(shortName);
        commands.push(command);
      }
      if (commands.length === 0) {
        return { validationBlocked: false, isSuccess: true, data: undefined };
      }
      const result = await dispatcher.batch(commands);
      if (result.isSuccess) pendingResets.clear();
      if (!result.isSuccess) {
        return {
          validationBlocked: false,
          isSuccess: false,
          error: mapFailedConfigCommandIssuesToField(
            result.error,
            result.failedIndex,
            commandFieldNames,
          ),
        };
      }
      // Refresh the cascade disclosure + mask values after the write, otherwise
      // the display stays stale until reload; same refetch calls as onReset.
      // allSettled: the write is already committed, a failed refetch (stale
      // display) must not turn the success result into an error.
      await Promise.allSettled([
        valuesQuery.refetch?.(),
        cascadeQuery.refetch?.(),
        ...(secretKeys !== undefined ? [secretsQuery.refetch?.()] : []),
      ]);
      notify?.({ tone: "success", text: effectiveTranslate("kumiko.form.saved") });
      return { validationBlocked: false, isSuccess: true, data: undefined };
    },
    [
      notify,
      effectiveTranslate,
      dispatcher,
      synthScreen,
      secretKeys,
      screen,
      valuesQuery.refetch,
      cascadeQuery.refetch,
      secretsQuery.refetch,
      secretScopePayload,
    ],
  );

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
    // Same text the field shows for its own value; money is a bare minor amount in the field's declared literal
    // currency. A tenant-sourced currency has no resolved value here, so it keeps the generic note.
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
      }}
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
      {...(!compact && {
        fieldAccent: (fieldName: string) =>
          cascades[fieldName]?.levels.find((level) => level.isActive)?.source ===
          CONFIG_SCOPE_SOURCE[screen.scope],
        markChangedFields: true,
      })}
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
