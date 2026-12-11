import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { type ReactNode, useContext, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useTranslation } from "../i18n.tsx";
import type { InputProps } from "../primitives.tsx";
import { ChoiceField } from "./choice-field.tsx";
import { ChoiceList, type ChoiceOption } from "./choice-list.tsx";
import { fieldLocaleOf } from "./device-locale.ts";
import { FIELD_FONT_SIZE, fieldBoxStyles } from "./field-box-styles.ts";
import { FieldLabelContext } from "./field-context.ts";
import { FieldRow, useFieldChrome } from "./field-row.tsx";
import { fontFamilyStyle } from "./palette.ts";
import { NativeSheet } from "./sheet.tsx";
import { createThemedStyles, useThemedStyles } from "./theme.tsx";

const MONTH_VALUE = /^(\d{4})-(0[1-9]|1[0-2])$/;
const MONTHS_PER_YEAR = 12;

type MonthProps = Extract<InputProps, { kind: "month" }>;
type RangeProps = Extract<InputProps, { kind: "range" }>;

type YearMonth = { readonly year: number; readonly month: number };

function parseMonthValue(value: string): YearMonth | undefined {
  const match = MONTH_VALUE.exec(value);
  if (match === null) return undefined;
  return { year: Number(match[1]), month: Number(match[2]) };
}

function monthValueOf(year: number, month: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
}

function monthName(locale: string, month: number): string {
  return Temporal.PlainDate.from({ year: 2000, month, day: 1 }).toLocaleString(locale, {
    month: "long",
  });
}

export function monthAndYearText(locale: string, { year, month }: YearMonth): string {
  return Temporal.PlainDate.from({ year, month, day: 1 }).toLocaleString(locale, {
    month: "long",
    year: "numeric",
  });
}

function monthOptions(locale: string, year: number): readonly ChoiceOption[] {
  return Array.from({ length: MONTHS_PER_YEAR }, (_, index) => ({
    value: monthValueOf(year, index + 1),
    label: monthName(locale, index + 1),
  }));
}

const monthStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    switcher: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    year: { fontSize: 17, fontWeight: "600", color: colors.foreground, ...font },
    step: { minHeight: 44, minWidth: 44, alignItems: "center", justifyContent: "center" },
    stepGlyph: { fontSize: 24, color: colors.primary, ...font },
    page: { gap: 12, padding: 16 },
  });
});

function YearSwitcher({
  year,
  onChange,
}: {
  readonly year: number;
  readonly onChange: (year: number) => void;
}): ReactNode {
  const styles = useThemedStyles(monthStyles);
  const t = useTranslation();
  return (
    <View style={styles.switcher}>
      <Pressable
        role="button"
        accessibilityLabel={t("kumiko.field.month.previousYear")}
        onPress={() => onChange(year - 1)}
        style={styles.step}
      >
        <Text style={styles.stepGlyph}>‹</Text>
      </Pressable>
      <Text role="heading" style={styles.year}>
        {year}
      </Text>
      <Pressable
        role="button"
        accessibilityLabel={t("kumiko.field.month.nextYear")}
        onPress={() => onChange(year + 1)}
        style={styles.step}
      >
        <Text style={styles.stepGlyph}>›</Text>
      </Pressable>
    </View>
  );
}

export function NativeMonthInput(props: MonthProps): ReactNode {
  const t = useTranslation();
  const styles = useThemedStyles(monthStyles);
  const fieldLabel = useContext(FieldLabelContext);
  const locale = fieldLocaleOf(undefined);
  const current = parseMonthValue(props.value);
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(current?.year ?? new Date().getFullYear());
  const openSheet = (): void => {
    setYear(current?.year ?? new Date().getFullYear());
    setOpen(true);
  };
  return (
    <>
      <ChoiceField
        id={props.id}
        text={current === undefined ? t("kumiko.field.none") : monthAndYearText(locale, current)}
        showsPlaceholder={current === undefined}
        disabled={props.disabled}
        hasError={props.hasError}
        open={open}
        onPress={openSheet}
      />
      <NativeSheet visible={open} title={fieldLabel ?? ""} onClose={() => setOpen(false)}>
        <View style={styles.page}>
          <YearSwitcher year={year} onChange={setYear} />
          <ChoiceList
            options={monthOptions(locale, year)}
            isSelected={(option) => option.value === props.value}
            onPick={(option) => {
              props.onChange(option.value);
              setOpen(false);
            }}
          />
        </View>
      </NativeSheet>
    </>
  );
}

const rangeStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    box: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", padding: 12 },
    stepper: { flexDirection: "row", alignItems: "center", gap: 4 },
    button: { minHeight: 44, minWidth: 44, alignItems: "center", justifyContent: "center" },
    buttonDim: { opacity: 0.35 },
    glyph: { fontSize: 24, color: colors.primary, ...font },
    value: {
      minWidth: 48,
      textAlign: "center",
      fontSize: FIELD_FONT_SIZE,
      color: colors.foreground,
      fontVariant: ["tabular-nums"],
      ...font,
    },
  });
});

function decimalsOf(step: number): number {
  // String(1e-7) is "1e-7" with no ".", so count from the exponent form.
  const [mantissa = "", exponent = "0"] = step.toExponential().split("e");
  const mantissaDecimals = mantissa.split(".")[1]?.length ?? 0;
  return Math.max(0, mantissaDecimals - Number(exponent));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function steppedValue(props: RangeProps, direction: 1 | -1): number {
  const step = props.step ?? 1;
  const next = clamp(props.value + direction * step, props.min, props.max);
  return Number(next.toFixed(decimalsOf(step)));
}

function StepButton({
  glyph,
  label,
  disabled,
  onPress,
}: {
  readonly glyph: string;
  readonly label: string;
  readonly disabled: boolean;
  readonly onPress: () => void;
}): ReactNode {
  const styles = useThemedStyles(rangeStyles);
  return (
    <Pressable
      role="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.button, disabled ? styles.buttonDim : undefined]}
    >
      <Text style={styles.glyph}>{glyph}</Text>
    </Pressable>
  );
}

export function NativeRangeInput(props: RangeProps): ReactNode {
  const styles = useThemedStyles(rangeStyles);
  const t = useTranslation();
  const boxStyles = useThemedStyles(fieldBoxStyles);
  const chrome = useFieldChrome();
  const locked = props.disabled === true;
  const stepper = (
    <View style={styles.stepper}>
      <StepButton
        glyph="−"
        label={t("kumiko.field.range.decrease")}
        disabled={locked || props.value <= props.min}
        onPress={() => props.onChange(steppedValue(props, -1))}
      />
      <Text testID={`${props.id}-value`} style={styles.value}>
        {props.value}
      </Text>
      <StepButton
        glyph="+"
        label={t("kumiko.field.range.increase")}
        disabled={locked || props.value >= props.max}
        onPress={() => props.onChange(steppedValue(props, 1))}
      />
    </View>
  );
  if (chrome?.shape === "line") return <FieldRow chrome={chrome}>{stepper}</FieldRow>;
  return (
    <View
      style={[
        boxStyles.box,
        styles.box,
        props.hasError === true ? boxStyles.boxError : undefined,
        locked ? boxStyles.boxDim : undefined,
      ]}
    >
      {stepper}
    </View>
  );
}
