import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-types/kms-adapter-types";

/** A record text as shown: erased personal data reads as such, never as its raw marker. */
export function shownText(translate: (key: string) => string, value: string): string {
  return value === PII_ERASED_SENTINEL ? translate("kumiko.pii.erased") : value;
}

/** A row's values as shown. Links and actions keep the raw row: they send values back. */
export function shownValues(
  translate: (key: string) => string,
  values: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  if (!Object.values(values).includes(PII_ERASED_SENTINEL)) return values;
  return Object.fromEntries(
    Object.entries(values).map(([field, value]) => [
      field,
      typeof value === "string" ? shownText(translate, value) : value,
    ]),
  );
}
