import type { ReactNode } from "react";
import { cachedNumberFormat } from "../headless/format/number-format-cache.ts";
import {
  currencyDecimals,
  type EditFieldViewModel,
  formatMoney,
  resolveSafeMoneyLocale,
} from "../headless/index.ts";
import { useOptionalLocale } from "../i18n.tsx";
import { usePrimitives } from "../primitives.tsx";
import { choiceChipClass } from "./choice-chip-class.ts";
import { moneyPayload, resolveMoneyCurrency } from "./render-field-values.ts";

function chipValues(row: Readonly<Record<string, unknown>>, from: string): readonly number[] {
  const raw = row[from];
  return Array.isArray(raw) ? raw.filter((v): v is number => typeof v === "number") : [];
}

// Chip values are minor units for money, like the field value; the text shows major.
function chipText(
  field: EditFieldViewModel,
  value: number,
  currency: string,
  locale: string | undefined,
): string {
  if (field.type === "money") {
    const wholeMajor = Number.isInteger(value / 10 ** currencyDecimals(currency));
    return formatMoney(value, currency, {
      locale,
      ...(wholeMajor && { minimumFractionDigits: 0, maximumFractionDigits: 0 }),
    });
  }
  const text = cachedNumberFormat(resolveSafeMoneyLocale(locale), {}).format(value);
  return typeof field.suffix === "string" ? `${text} ${field.suffix}` : text;
}

// The form holds a money value as { amount (minor units), currency }.
function currentMoneyValue(field: EditFieldViewModel): number | undefined {
  const { value } = field;
  if (field.type !== "money") return typeof value === "number" ? value : undefined;
  if (typeof value !== "object" || value === null || !("amount" in value)) return undefined;
  return typeof value.amount === "number" ? value.amount : undefined;
}

// A money field stores {amount, currency}, a number field the bare number.
export function ValueChipsControl({
  field,
  from,
  row,
  onChange,
  input,
}: {
  readonly field: EditFieldViewModel;
  readonly from: string;
  readonly row: Readonly<Record<string, unknown>>;
  readonly onChange: (value: unknown) => void;
  readonly input: ReactNode;
}): ReactNode {
  const { Button, Grid } = usePrimitives();
  const locale = useOptionalLocale();
  const values = chipValues(row, from);
  const currency = resolveMoneyCurrency(field.value, field.currency);
  const current = currentMoneyValue(field);
  const pick = (value: number): void => {
    if (field.type !== "money") {
      onChange(value);
      return;
    }
    onChange(moneyPayload(value, currency));
  };
  return (
    <>
      {input}
      {values.length > 0 && (
        <Grid columns="auto" tight testId={`field-value-chips-${field.field}`}>
          {values.map((value) => {
            const selected = value === current;
            return (
              <Button
                key={value}
                variant="secondary"
                size="sm"
                className={choiceChipClass(selected)}
                pressed={selected}
                {...(selected && { icon: "check" as const })}
                disabled={field.readOnly}
                testId={`field-value-chip-${field.field}-${value}`}
                onClick={() => pick(value)}
              >
                {chipText(field, value, currency, locale)}
              </Button>
            );
          })}
        </Grid>
      )}
    </>
  );
}
