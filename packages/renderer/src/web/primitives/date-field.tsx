// DateField — the shared typable date input: a text input (locale-aware
// parse, tolerant of partial input) plus a CalendarPopover with year/
// decade dropdown. Underlying value is ISO `yyyy-mm-dd`.
//
// One source for both date primitives: DateInput (kind:"date") is a thin
// re-export of this, TimestampInput (kind:"timestamp") uses it as the
// date part next to the time input. So `date` and `timestamp` share the
// same typing/navigation UX instead of two diverging primitives.

import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { type ReactNode, useState } from "react";
import {
  formatDateForInput,
  formatDatePlaceholder,
  formatWeekdayShort,
  parseIso,
  parseTypedDate,
  toIso,
} from "../../headless/format/date-parse.ts";
import { useTranslation } from "../../index.ts";
import { cn } from "../lib/cn.ts";
import { CalendarPopover } from "./calendar-popover.tsx";

function guessLocale(): string {
  if (typeof navigator !== "undefined" && navigator.language) return navigator.language;
  return "en-US";
}

// CalendarPopover wraps react-day-picker, which only accepts native Date
// objects — the PlainDate↔Date boundary conversion stays confined to
// these two functions instead of spreading through the rest of the field.
function toNativeDate(pd: Temporal.PlainDate): Date {
  return new Date(pd.year, pd.month - 1, pd.day);
}

function fromNativeDate(d: Date): Temporal.PlainDate {
  return Temporal.PlainDate.from({
    year: d.getFullYear(),
    month: d.getMonth() + 1,
    day: d.getDate(),
  });
}

export type DateFieldProps = {
  readonly id: string;
  readonly name: string;
  readonly value: string;
  readonly onChange: (v: string | undefined) => void;
  readonly disabled?: boolean;
  readonly required?: boolean;
  readonly hasError?: boolean;
  readonly ariaLabel?: string;
  readonly locale?: string;
  /** Lower/upper bound as ISO `yyyy-mm-dd`. Limits the calendar
   *  (year-dropdown range + greyed-out days). Server-side validation runs
   *  separately via the Zod schemas. */
  readonly min?: string;
  readonly max?: string;
  readonly chipTrigger?: { readonly label: string; readonly pressed: boolean };
};

const inputClass =
  "flex h-9 w-full items-center rounded-md border border-input bg-transparent " +
  "px-3 py-1 text-sm shadow-sm transition-colors " +
  "placeholder:text-muted-foreground " +
  "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring " +
  "disabled:cursor-not-allowed disabled:opacity-50";

export function DateField({
  id,
  name,
  value,
  onChange,
  disabled,
  required,
  hasError,
  ariaLabel,
  locale,
  min,
  max,
  chipTrigger,
}: DateFieldProps): ReactNode {
  const t = useTranslation();
  const resolvedLocale = locale ?? guessLocale();
  const selected = parseIso(value);

  // draft === null → show the canonically formatted value. Once the user
  // types, draft holds the raw text so input isn't reformatted on every
  // keystroke. onBlur resets it back to null.
  const [draft, setDraft] = useState<string | null>(null);
  const display =
    draft ?? (selected !== undefined ? formatDateForInput(selected, resolvedLocale) : "");

  function commitTyped(raw: string): void {
    if (raw.trim() === "") {
      onChange(undefined);
      return;
    }
    const parsed = parseTypedDate(raw, resolvedLocale);
    if (parsed !== undefined) onChange(toIso(parsed));
  }

  const minDate = min !== undefined ? parseIso(min) : undefined;
  const maxDate = max !== undefined ? parseIso(max) : undefined;

  const picker = (
    <CalendarPopover
      {...(chipTrigger !== undefined && { chip: chipTrigger })}
      selected={selected !== undefined ? toNativeDate(selected) : undefined}
      onSelect={(d) => {
        onChange(d !== undefined ? toIso(fromNativeDate(d)) : undefined);
        setDraft(null);
      }}
      {...(minDate !== undefined && { min: toNativeDate(minDate) })}
      {...(maxDate !== undefined && { max: toNativeDate(maxDate) })}
      {...(disabled !== undefined && { disabled })}
      {...(hasError !== undefined && { hasError })}
      triggerLabel={t("kumiko.field.open-calendar")}
    />
  );
  if (chipTrigger !== undefined) return picker;
  const weekday = selected !== undefined ? formatWeekdayShort(selected, resolvedLocale) : undefined;
  const weekdayId = `${id}-weekday`;

  return (
    <div className="relative w-full">
      <input
        type="text"
        inputMode="numeric"
        id={id}
        name={name}
        value={display}
        disabled={disabled}
        required={required}
        aria-invalid={hasError === true ? true : undefined}
        aria-label={ariaLabel}
        aria-describedby={weekday !== undefined ? weekdayId : undefined}
        // Deliberate: slot order/separator follow resolvedLocale (the
        // `locale` prop, or the browser locale), but the letters follow
        // the app's UI locale via t() — a caller rendering a date in a
        // locale that differs from the UI locale gets a mixed-locale
        // placeholder (e.g. German UI + locale="en-US" → "MM/TT/JJJJ").
        // Accepted for now: a static per-locale letter lookup
        // would need its own locale-root resolution and tests for a
        // placeholder-only, Low-severity mismatch.
        placeholder={formatDatePlaceholder(resolvedLocale, {
          year: t("kumiko.field.dateField.placeholderYear"),
          month: t("kumiko.field.dateField.placeholderMonth"),
          day: t("kumiko.field.dateField.placeholderDay"),
        })}
        onChange={(e) => {
          setDraft(e.target.value);
          commitTyped(e.target.value);
        }}
        onBlur={() => setDraft(null)}
        className={cn(
          inputClass,
          "pr-9",
          hasError === true && "border-destructive focus-visible:ring-destructive",
        )}
      />
      {weekday !== undefined && (
        // The overlay measures the field without sizing it: below 11rem the weekday would
        // collide with a typed date, so only screen readers get it there.
        <span className="@container pointer-events-none absolute inset-0">
          <span
            id={weekdayId}
            className="absolute inset-y-0 right-9 hidden items-center text-muted-foreground text-xs @[11rem]:flex"
          >
            {weekday}
          </span>
        </span>
      )}
      {picker}
    </div>
  );
}
