import type { ActionFormScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { parseRefTarget } from "@cosmicdrift/kumiko-framework/ui-types";
import type { Dispatcher, Translate } from "../headless/index.ts";
import { applyFormatSpec, formatMoneyValue } from "../headless/index.ts";
import { REFERENCE_LIST_LOOKUP_LIMIT } from "../hooks/reference-limits.ts";
import { referenceLookupSource, referenceRowsByIdsPayload } from "../hooks/use-reference-lookup.ts";
import { ISO_DATE_PATTERN, isMoneyValue } from "./prefill-coercion.ts";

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
