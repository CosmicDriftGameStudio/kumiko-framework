import { TENANT_CURRENCY_CONFIG_KEY } from "@cosmicdrift/kumiko-types/fields";
import { propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import { useMemo } from "react";
import { type UseQueryResult, useQuery } from "../hooks/use-query.ts";

// A `money` field opts a currently-empty value into the tenant-settings
// bundle's per-tenant currency via `currency: { kind: "tenant" }`
// on its FieldDefinition. Read structurally — renderer only depends on the
// client-safe FieldDefinition subset, not the concrete MoneyFieldDef/
// MoneyCurrencySource types.
export function tenantCurrencyMoneyFieldNames(
  fields: Readonly<Record<string, unknown>>,
): readonly string[] {
  return Object.entries(fields)
    .filter(
      ([, def]) =>
        propertyOf(def, "type") === "money" &&
        propertyOf(propertyOf(def, "currency"), "kind") === "tenant",
    )
    .map(([name]) => name);
}

type TenantConfigValuesResponse = Readonly<
  Record<string, { readonly value: string | number | boolean | undefined }>
>;

export type TenantCurrencyResolution =
  | { readonly status: "not-needed" }
  | { readonly status: "loading" }
  | { readonly status: "unresolved" }
  | { readonly status: "ready"; readonly currency: string };

// Resolves what a tenant-declared money field's currency should be, from the
// same `config:query:values` query ConfigEditBody already uses. Never falls
// back to "EUR" while the query is genuinely still in flight — a
// screen with no tenant-declared money field, or a query that errored or
// returned no value for the key, resolves immediately instead of blocking.
function resolveTenantCurrency(
  needed: boolean,
  query: UseQueryResult<TenantConfigValuesResponse>,
  fallback: string | undefined,
): TenantCurrencyResolution {
  if (!needed) return { status: "not-needed" };
  if (query.error) {
    return fallback === undefined
      ? { status: "unresolved" }
      : { status: "ready", currency: fallback };
  }
  if (query.data === null) return { status: "loading" };
  const raw = query.data[TENANT_CURRENCY_CONFIG_KEY]?.value;
  if (typeof raw === "string" && raw !== "") return { status: "ready", currency: raw };
  return fallback === undefined
    ? { status: "unresolved" }
    : { status: "ready", currency: fallback };
}

// `needed = false` skips the config query entirely; an errored query or a missing value
// resolves to `fallback` (or `unresolved` without one).
export function useTenantCurrency(
  needed: boolean,
  fallback: string | undefined,
): TenantCurrencyResolution {
  const query = useQuery<TenantConfigValuesResponse>(
    "config:query:values",
    { keys: [TENANT_CURRENCY_CONFIG_KEY] },
    { enabled: needed },
  );
  return resolveTenantCurrency(needed, query, fallback);
}

// A money field naming a fixed ISO code (`currency: { kind: "literal", code }`)
// resolves with no query at all. Read structurally, same idiom as
// tenantCurrencyMoneyFieldNames above.
export function literalCurrencyOverrides(
  fields: Readonly<Record<string, unknown>>,
): Readonly<Record<string, string>> {
  return Object.fromEntries(
    Object.entries(fields).flatMap(([name, def]) => {
      if (propertyOf(def, "type") !== "money") return [];
      const currency = propertyOf(def, "currency");
      const code = propertyOf(currency, "code");
      return propertyOf(currency, "kind") === "literal" && typeof code === "string"
        ? [[name, code]]
        : [];
    }),
  );
}

// Per-field currency for the money fields that declare their own source: a
// literal code resolves synchronously, a `{ kind: "tenant" }` field
// needs the tenant-settings config query and makes the caller hold the form
// until it lands — seeding the fallback meanwhile would render, and
// on a fast click submit, the wrong currency. Callers pass the tenant field
// names themselves because an edit form only needs the fetch for fields the
// record has no stored value for.
export function useMoneyCurrencyOverrides(
  fields: Readonly<Record<string, unknown>>,
  tenantFieldNames: readonly string[],
  // `undefined` = no safe last resort (entity-less forms): an unresolvable
  // tenant currency is reported via `unresolved` instead of guessing a code.
  fallback: string | undefined,
): {
  readonly overrides: Readonly<Record<string, string>> | undefined;
  readonly loading: boolean;
  readonly unresolved: boolean;
} {
  const resolution = useTenantCurrency(tenantFieldNames.length > 0, fallback);
  const resolvedTenantCurrency = resolution.status === "ready" ? resolution.currency : undefined;
  const overrides = useMemo(() => {
    const out: Record<string, string> = { ...literalCurrencyOverrides(fields) };
    if (resolvedTenantCurrency !== undefined) {
      for (const name of tenantFieldNames) out[name] = resolvedTenantCurrency;
    }
    return Object.keys(out).length > 0 ? out : undefined;
  }, [fields, tenantFieldNames, resolvedTenantCurrency]);
  return {
    overrides,
    loading: resolution.status === "loading",
    unresolved: resolution.status === "unresolved",
  };
}
