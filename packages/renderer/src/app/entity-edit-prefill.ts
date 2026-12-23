import { ownPropertyOf, propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { FormValues } from "../headless/index.ts";
import { coercePrefillString, type PrefillFieldShape } from "./prefill-coercion.ts";

export function versionOf(record: Readonly<Record<string, unknown>>): number {
  const version = record["version"];
  return typeof version === "number" ? version : 1;
}

function emptyFieldValue(def: unknown, currency: string | undefined): unknown {
  const type = propertyOf(def, "type");
  // An untouched number must not persist as a deliberate 0; a required one is checked on submit.
  if (type === "number") return undefined;
  if (type === "embedded" && propertyOf(def, "multiple") === true) return [];
  // An untouched amount carries only its currency (the input needs it for display), so a typed 0
  // stays distinguishable from the seed; required-ness is enforced on the typed amount, and the
  // submit drops a currency-only value.
  if (type === "money") return currency === undefined ? 0 : { currency };
  if (type === "boolean") return false;
  return type === "multiSelect" ? [] : "";
}

// `defaultCurrency` is entityEdit-only — it enables the `{amount, currency}`
// write shape; config-edit's plain-number contract needs bare `0`.
// `moneyCurrencyOverrides` replaces `defaultCurrency` per field name
// — used for a `money` field that declares `currency: { kind: "tenant" }`, so
// its empty initial value carries the tenant's own currency instead of the
// entity-wide default.
export function buildInitialValues(
  fields: Readonly<Record<string, unknown>>,
  defaultCurrency?: string,
  moneyCurrencyOverrides?: Readonly<Record<string, string>>,
): FormValues {
  return Object.fromEntries(
    Object.entries(fields).map(([name, def]) => {
      const declared = propertyOf(def, "default");
      if (declared !== undefined) return [name, declared];
      return [name, emptyFieldValue(def, moneyCurrencyOverrides?.[name] ?? defaultCurrency)];
    }),
  );
}

export type InitialValueSources = {
  readonly searchParams: Readonly<Record<string, string>>;
  // Only these URL query keys may prefill — the target screen's
  // `urlPrefillFields` from buildAppSchema. Absent means none: a crafted link
  // must not seed fields no declared navigate `params` names.
  readonly urlPrefillFields: readonly string[] | undefined;
  readonly renderableFields?: ReadonlySet<string>;
  readonly defaultCurrency?: string;
  // Per-field override of `defaultCurrency` for money fields declaring
  // `currency: { kind: "tenant" }` — see buildInitialValues.
  readonly moneyCurrencyOverrides?: Readonly<Record<string, string>>;
  // Drawer-kind row actions prefill from the clicked row's
  // already-typed values; wins over every other source.
  readonly drawerOverrides?: Readonly<Record<string, unknown>>;
  // useNavigateWithInitialValues — in-app only, never in the URL, so it
  // bypasses urlPrefillFields; string values get the URL coercion.
  readonly handoffValues?: Readonly<Record<string, unknown>>;
};

export function mergeSearchParamsIntoInitial(
  fields: Readonly<Record<string, unknown>>,
  sources: InitialValueSources,
): Record<string, unknown> {
  const {
    searchParams,
    renderableFields,
    defaultCurrency,
    moneyCurrencyOverrides,
    drawerOverrides,
    handoffValues,
  } = sources;
  const urlPrefillFields = new Set(sources.urlPrefillFields ?? []);
  const defaults = buildInitialValues(fields, defaultCurrency, moneyCurrencyOverrides);
  // The value a source supplies for one field; undefined keeps the default.
  const prefillValue = (name: string, shape: PrefillFieldShape): unknown => {
    const coerce = (raw: string): unknown =>
      coercePrefillString(raw, {
        name,
        shape,
        fallback: defaults[name],
        currency: moneyCurrencyOverrides?.[name] ?? defaultCurrency,
      });
    // An `undefined` override (row-extractor key whose row lacks the field)
    // must not wipe the field default.
    const override = ownPropertyOf(drawerOverrides, name);
    if (override !== undefined) return override;
    const handedOff = ownPropertyOf(handoffValues, name);
    if (handedOff !== undefined) {
      return typeof handedOff === "string" ? coerce(handedOff) : handedOff;
    }
    if (!urlPrefillFields.has(name)) return undefined;
    const raw = searchParams[name];
    return raw === undefined ? undefined : coerce(raw);
  };
  const merged: Record<string, unknown> = { ...defaults };
  for (const [name, fieldDef] of Object.entries(fields)) {
    if (renderableFields !== undefined && !renderableFields.has(name)) continue;
    const shape = fieldDef as PrefillFieldShape;
    // Neither gate is lifted by an allowlist entry or a handoff.
    if (shape.sensitive === true || shape.format === "password") continue;
    const value = prefillValue(name, shape);
    if (value !== undefined) merged[name] = value;
  }
  return merged;
}
