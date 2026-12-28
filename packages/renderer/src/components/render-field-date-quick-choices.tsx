import type { FieldDateQuickChoice } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import { dayFromToday } from "../app/edit-prefill.ts";
import { parseIso } from "../headless/format/date-parse.ts";
import type { EditFieldViewModel } from "../headless/index.ts";
import { useViewerTimeZone } from "../hooks/use-viewer-time-zone.ts";
import { useTranslation } from "../i18n.tsx";
import { usePrimitives } from "../primitives.tsx";
import { serverNowMs } from "../server-clock.ts";
import { choiceChipClass } from "./choice-chip-class.ts";
import { stringValue } from "./render-field-values.ts";

export function DateQuickChoicesControl({
  field,
  id,
  hasError,
  choices,
  locale,
  onChange,
}: {
  readonly field: EditFieldViewModel;
  readonly id: string;
  readonly hasError: boolean;
  readonly choices: readonly FieldDateQuickChoice[];
  readonly locale: string;
  readonly onChange: (value: unknown) => void;
}): ReactNode {
  const { Button, Grid, Input, Text } = usePrimitives();
  const t = useTranslation();
  const timeZone = useViewerTimeZone();
  const value = stringValue(field.value);
  const now = serverNowMs();
  const chosen = parseIso(value);
  const matched = choices.find((c) => dayFromToday(now, timeZone, c.addDays) === value);
  const inputLocale = field.dateLocale ?? locale;
  const outOfRange = (day: string): boolean =>
    (field.min !== undefined && day < field.min) || (field.max !== undefined && day > field.max);
  const thisYear = parseIso(dayFromToday(now, timeZone, 0))?.year;
  return (
    <>
      <Grid
        columns="auto"
        tight
        ariaLabelledBy={`${id}-label`}
        testId={`field-quick-choices-${field.field}`}
      >
        {choices.map((choice) => {
          const selected = choice === matched;
          return (
            <Button
              key={choice.addDays}
              variant="secondary"
              size="sm"
              className={choiceChipClass(selected)}
              pressed={selected}
              disabled={outOfRange(dayFromToday(now, timeZone, choice.addDays))}
              testId={`field-quick-choice-${field.field}-${choice.addDays}`}
              onClick={() => onChange(dayFromToday(serverNowMs(), timeZone, choice.addDays))}
            >
              {choice.label}
            </Button>
          );
        })}
        <Input
          kind="date"
          id={id}
          name={field.field}
          value={value}
          onChange={onChange}
          locale={inputLocale}
          {...(field.min !== undefined && { min: field.min })}
          {...(field.max !== undefined && { max: field.max })}
          hasError={hasError}
          required={field.required}
          chipTrigger={{
            label: t("kumiko.field.dateField.choose"),
            pressed: chosen !== undefined && matched === undefined,
          }}
        />
      </Grid>
      {chosen !== undefined && (
        <Text variant="muted" testId={`field-quick-choices-date-${field.field}`}>
          {chosen.toLocaleString(inputLocale, {
            weekday: "long",
            day: "numeric",
            month: "long",
            ...(chosen.year !== thisYear && { year: "numeric" }),
          })}
        </Text>
      )}
    </>
  );
}
