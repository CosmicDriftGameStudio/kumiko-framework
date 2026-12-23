import type {
  ConfigCascade,
  ConfigCascadeLevel,
  ConfigScope,
} from "@cosmicdrift/kumiko-framework/engine";
import type { ConfigEditScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { Command, DispatcherError, FormValues } from "../headless/index.ts";
import { buildInitialValues } from "./entity-edit-prefill.ts";

// Since config-seeding the response also contains `source` (e.g.
// "system-row") for the ConfigSourceBadge. The type is only relevant to
// this screen.
export type ConfigValueResponse = Readonly<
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

export const CONFIG_SCOPE_SOURCE = {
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
export function mapFailedConfigCommandIssuesToField(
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
        const atValue =
          issue.path === CONFIG_WRITE_ISSUE_PATH ||
          issue.path.startsWith(`${CONFIG_WRITE_ISSUE_PATH}.`);
        if (!atValue) return issue;
        const subPath = issue.path.slice(CONFIG_WRITE_ISSUE_PATH.length);
        return { ...issue, path: `${fieldName}${subPath}` };
      }),
    },
  };
}

// Stable identities: the payload is a useQuery key.
const SYSTEM_SECRET_SCOPE = { scope: "system" } as const;
const NO_SECRET_SCOPE = {} as const;

export function secretScopePayloadFor(
  scope: string,
): typeof SYSTEM_SECRET_SCOPE | typeof NO_SECRET_SCOPE {
  return scope === "system" ? SYSTEM_SECRET_SCOPE : NO_SECRET_SCOPE;
}

// A money field without a declared default starts empty too (buildInitialValues
// maps it to 0, which a save would persist as a deliberate "0" override); numbers
// are handled there, except a required one, which config fields never are.
function buildConfigEditDefaults(
  fields: ConfigEditScreenDefinition["fields"],
): Record<string, unknown> {
  const defaults = buildInitialValues(fields);
  return Object.fromEntries(
    Object.entries(fields).map(([shortName, fieldDef]) => {
      const type = propertyOf(fieldDef, "type");
      const startsEmpty =
        (type === "number" || type === "money") && propertyOf(fieldDef, "default") === undefined;
      return [shortName, startsEmpty ? undefined : defaults[shortName]];
    }),
  );
}

// Initial values: per field name, fetch the value from `values[qualifiedKey]`.
// If the key is missing on the server (= never set), we use the field
// default (createTextField/createNumberField/...).
// String-coerce only for text fields; other types should already be the
// native type in the response.
export function buildConfigEditInitialValues({
  fields,
  configKeys,
  scope,
  secretKeys,
  values,
  secretRows,
}: Pick<ConfigEditScreenDefinition, "fields" | "configKeys" | "scope"> & {
  readonly secretKeys: ConfigEditScreenDefinition["secretKeys"];
  readonly values: ConfigValueResponse;
  readonly secretRows: readonly { readonly key: string }[];
}): FormValues {
  const storedSecretKeys = new Set(secretRows.map((row) => row.key));
  const defaults = buildConfigEditDefaults(fields);
  const fieldValue = (shortName: string): unknown => {
    const fieldDef = fields[shortName];
    const secretKey = secretKeys?.[shortName];
    if (secretKey !== undefined) return storedSecretKeys.has(secretKey) ? true : null;
    const qualified = configKeys[shortName];
    // The author declared a field without a mapping: take the default.
    // The boot validator pins this, it should never hit at runtime.
    if (qualified === undefined) return defaults[shortName];
    const stored = values[qualified]?.value;
    // The read carries a mask (or nothing); only whether a value exists is
    // meaningful, so the field gets the writeOnly wire shape true / null.
    // The read is the effective value: an inherited one is not "set" on this
    // scope, and a reset here would remove nothing.
    if (isWriteOnlyTextField(fieldDef)) {
      const ownedByThisScope = values[qualified]?.source === CONFIG_SCOPE_SOURCE[scope];
      return ownedByThisScope && hasStoredValue(stored) ? true : null;
    }
    return stored === undefined ? defaults[shortName] : configFormValue(fieldDef, stored);
  };
  return Object.fromEntries(
    Object.keys(fields).map((shortName) => [shortName, fieldValue(shortName)]),
  );
}

// What a reset puts into the form: the value the cascade would fall back to, else the default.
export function configResetFormValue(
  fields: ConfigEditScreenDefinition["fields"],
  fieldName: string,
  levels: ConfigCascade["levels"],
): unknown {
  const fieldDef = fields[fieldName];
  if (isWriteOnlyTextField(fieldDef)) return null;
  const activeIndex = levels.findIndex((level) => level.isActive);
  const inheritedValue = levels.slice(activeIndex + 1).find((level) => level.hasValue)?.value;
  return inheritedValue === undefined
    ? buildConfigEditDefaults(fields)[fieldName]
    : configFormValue(fieldDef, inheritedValue);
}

export function configResetCommand(key: string, scope: ConfigScope): Command {
  return { type: "config:write:reset", payload: { key, scope } };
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
export function configChangeCommand({
  shortName,
  value,
  screen,
  secretKey,
}: {
  shortName: string;
  value: unknown;
  screen: ConfigEditScreenDefinition;
  secretKey: string | undefined;
}): Command | undefined {
  if (secretKey !== undefined) {
    return secretChangeCommand(secretKey, value, secretScopePayloadFor(screen.scope));
  }
  const qualified = screen.configKeys[shortName];
  if (qualified === undefined) return undefined;
  const fieldDef = screen.fields[shortName];
  const ftype = propertyOf(fieldDef, "type");
  const reset = configResetCommand(qualified, screen.scope);
  if (isWriteOnlyTextField(fieldDef)) {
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
  if (ftype === "select" && propertyOf(fieldDef, "optionsQuery") !== undefined && value === "") {
    return reset;
  }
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
