import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { type ReactNode, useContext, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { TZ_OPTIONS } from "../headless/format/tz-options.ts";
import { useTranslation } from "../i18n.tsx";
import type { InputProps } from "../primitives.tsx";
import { AndroidOutlinedField, OutlineAwareTextInput } from "./android-outlined-field.tsx";
import { NativeComboboxInput } from "./combobox-input.tsx";
import {
  formatTypedDateTime,
  isoDateOf,
  localDateFromIso,
  localDateFromTimestamp,
  nextFullHour,
  parseTypedDateTime,
  startOfDay,
  timestampOfDate,
  withDateOf,
  withTimeOf,
} from "./date-time-value.ts";
import { fieldLocaleOf } from "./device-locale.ts";
import { FIELD_FONT_SIZE, fieldBoxStyles } from "./field-box-styles.ts";
import { type FieldChrome, FieldChromeContext, FieldLabelContext } from "./field-context.ts";
import { FieldRow, useFieldChrome, useInputPlaceholder } from "./field-row.tsx";
import { fontFamilyStyle, type NativeTheme } from "./palette.ts";
import { useSystemControls } from "./system-controls.ts";
import { isSystemLook } from "./system-look.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

const dateTimeStyles = createThemedStyles((colors) => {
  const font = fontFamilyStyle(colors.fontFamily);
  return StyleSheet.create({
    box: { flexDirection: "row", alignItems: "center", paddingHorizontal: 12, minHeight: 44 },
    pickers: { flexDirection: "row", alignItems: "center", gap: 8 },
    // Like the system's compact date control: a grey pill with the text in the foreground colour.
    start: {
      paddingHorizontal: 11,
      paddingVertical: 6,
      borderRadius: 8,
      backgroundColor: colors.borderRow,
      justifyContent: "center",
    },
    // The system look's empty date is the tinted word on the row, not a button.
    startTint: { minHeight: 36, paddingVertical: 6, justifyContent: "center" },
    // In an outlined field the resting label is the invitation, so the whole field is the tap target.
    outlinedControls: { flex: 1 },
    outlinedPair: { gap: 16 },
    startOutlined: { flex: 1, minHeight: 24 },
    typedOutlined: { textAlign: "left" },
    clear: { minHeight: 44, minWidth: 32, alignItems: "center", justifyContent: "center" },
    // The outlined box sets the height; a 44 high button would stretch it past the other fields.
    clearOutlined: { minHeight: 24 },
    calendar: { minHeight: 24, minWidth: 24, alignItems: "center", justifyContent: "center" },
    startText: { fontSize: FIELD_FONT_SIZE, color: colors.foreground, ...font },
    startInvite: { color: colors.primary },
    typed: {
      flex: 1,
      minHeight: 24,
      textAlign: "right",
      fontSize: FIELD_FONT_SIZE,
      color: colors.foreground,
      ...font,
    },
    typedInvalid: { color: colors.destructive },
  });
});

type PlainDateTime = Temporal.PlainDateTime;

type DateTimeFieldProps = {
  readonly id: string;
  readonly value: PlainDateTime | undefined;
  readonly withTime: boolean;
  readonly locale: string;
  readonly minimumDate: PlainDateTime | undefined;
  readonly maximumDate: PlainDateTime | undefined;
  readonly disabled: boolean | undefined;
  readonly required: boolean | undefined;
  readonly hasError: boolean | undefined;
  readonly onPick: (next: PlainDateTime) => void;
  readonly onClear: () => void;
};

function startValueOf({
  withTime,
  minimumDate,
  maximumDate,
}: Pick<DateTimeFieldProps, "withTime" | "minimumDate" | "maximumDate">): PlainDateTime {
  const now = Temporal.Now.plainDateTimeISO();
  const start = withTime ? nextFullHour(now) : startOfDay(now);
  return clampTo(start, minimumDate, maximumDate);
}

function StartButton(props: DateTimeFieldProps): ReactNode {
  const { disabled, onPick } = props;
  const styles = useThemedStyles(dateTimeStyles);
  const t = useTranslation();
  const outlined = useFieldChrome()?.outlined === true;
  // A required field names itself through the placeholder ("Pflichtfeld"), except on the iPhone system look, where the tinted "Choose" invites; others invite a choice.
  const placeholder = useInputPlaceholder(undefined);
  const text = placeholder ?? t("kumiko.field.choose");
  const colors = useNativeTheme();
  const invites = placeholder === undefined && isSystemLook(colors);
  return (
    <Pressable
      role="button"
      accessibilityLabel={text}
      disabled={disabled === true}
      accessibilityState={{ disabled: disabled === true }}
      onPress={() => onPick(startValueOf(props))}
      style={outlined ? styles.startOutlined : invites ? styles.startTint : styles.start}
    >
      {outlined ? null : (
        <Text style={[styles.startText, invites && styles.startInvite]}>{text}</Text>
      )}
    </Pressable>
  );
}

function isSameDay(a: PlainDateTime, b: PlainDateTime): boolean {
  return a.toPlainDate().equals(b.toPlainDate());
}

function clampTo(
  value: PlainDateTime,
  min: PlainDateTime | undefined,
  max: PlainDateTime | undefined,
): PlainDateTime {
  if (min !== undefined && Temporal.PlainDateTime.compare(value, min) < 0) return min;
  if (max !== undefined && Temporal.PlainDateTime.compare(value, max) > 0) return max;
  return value;
}

type OpenRef = { current: (() => void) | undefined };

function ClearButton({ onClear }: { readonly onClear: () => void }): ReactNode {
  const styles = useThemedStyles(dateTimeStyles);
  const t = useTranslation();
  const outlined = useFieldChrome()?.outlined === true;
  return (
    <Pressable
      role="button"
      accessibilityLabel={t("kumiko.field.clear")}
      onPress={onClear}
      hitSlop={outlined ? 10 : undefined}
      style={[styles.clear, outlined ? styles.clearOutlined : undefined]}
    >
      <ControlSymbol name="x" size={FIELD_FONT_SIZE - 3} />
    </Pressable>
  );
}

/** The app's tint on the picker only where the look is the app's own (brand) or the system's (iPhone); Android keeps its dialogs. */
function pickerAccentOf(theme: NativeTheme): { readonly accentColor?: string } {
  return theme.brandLook === true || isSystemLook(theme) ? { accentColor: theme.primary } : {};
}

function PickerPair({
  value,
  withTime,
  locale,
  minimumDate,
  maximumDate,
  disabled,
  required,
  onPick,
  onClear,
  dateOpenRef,
}: DateTimeFieldProps & {
  readonly value: PlainDateTime;
  readonly dateOpenRef: OpenRef;
}): ReactNode {
  const styles = useThemedStyles(dateTimeStyles);
  const theme = useNativeTheme();
  const t = useTranslation();
  const timeOpenRef = useRef<(() => void) | undefined>(undefined);
  // The time dialog opens in the same tick as the date lands, before this render sees it.
  const latestValue = useRef(value);
  latestValue.current = value;
  const label = useContext(FieldLabelContext) ?? "";
  const { DateTimePicker } = useSystemControls();
  if (DateTimePicker === undefined) return null;
  // A stored instant may carry seconds the picker never shows; re-emitting the shown value would mark the field as changed.
  const pick = (picked: PlainDateTime): void => {
    const next = clampTo(picked, minimumDate, maximumDate);
    if (value.equals(next)) return;
    onPick(next);
  };
  // The time picker only knows the bounds on the day they fall on.
  const timeBounds = {
    ...(minimumDate !== undefined && isSameDay(value, minimumDate) && { minimumDate }),
    ...(maximumDate !== undefined && isSameDay(value, maximumDate) && { maximumDate }),
  };
  const shared = {
    value,
    locale,
    ...(disabled !== undefined && { disabled }),
    ...pickerAccentOf(theme),
  };
  return (
    <View style={styles.pickers}>
      <DateTimePicker
        {...shared}
        mode="date"
        openRef={dateOpenRef}
        accessibilityLabel={label}
        {...(minimumDate !== undefined && { minimumDate })}
        {...(maximumDate !== undefined && { maximumDate })}
        onChange={(next) => {
          const withDate = withDateOf(value, next);
          latestValue.current = withDate;
          pick(withDate);
          if (withTime) timeOpenRef.current?.();
        }}
      />
      {withTime ? (
        <DateTimePicker
          {...shared}
          mode="time"
          openRef={timeOpenRef}
          {...timeBounds}
          accessibilityLabel={`${label} ${t("kumiko.field.time")}`.trim()}
          onChange={(next) => pick(withTimeOf(latestValue.current, next))}
        />
      ) : null}
      {disabled === true || required === true ? null : <ClearButton onClear={onClear} />}
    </View>
  );
}

// Without a system picker the person types `date` or `date hh:mm`; the value is reported as empty until it reads as one.
function TypedDateTime({
  id,
  value,
  withTime,
  locale,
  disabled,
  hasError,
  onPick,
  onClear,
}: DateTimeFieldProps): ReactNode {
  const styles = useThemedStyles(dateTimeStyles);
  const colors = useNativeTheme();
  const label = useContext(FieldLabelContext);
  const placeholder = useInputPlaceholder(undefined);
  const outlined = useFieldChrome()?.outlined === true;
  const [draft, setDraft] = useState<string | undefined>(undefined);
  const resting = value === undefined ? "" : formatTypedDateTime(value, locale, withTime);
  const unreadable =
    draft !== undefined &&
    draft.trim() !== "" &&
    parseTypedDateTime(draft, locale, withTime) === undefined;
  const changeText = (raw: string): void => {
    setDraft(raw);
    const parsed = parseTypedDateTime(raw, locale, withTime);
    // Unreadable text must not leave the previous valid value behind to be saved.
    if (parsed === undefined) onClear();
    else onPick(parsed);
  };
  return (
    <OutlineAwareTextInput
      nativeID={id}
      value={draft ?? resting}
      onChangeText={changeText}
      onBlur={() => setDraft(unreadable ? draft : undefined)}
      editable={disabled !== true}
      aria-invalid={unreadable || hasError === true ? true : undefined}
      aria-disabled={disabled}
      accessibilityLabel={label}
      placeholder={placeholder}
      placeholderTextColor={colors.mutedForeground}
      autoComplete="off"
      selectionColor={colors.primary}
      keyboardAppearance={colors.dark ? "dark" : "light"}
      style={[
        styles.typed,
        outlined ? styles.typedOutlined : undefined,
        unreadable || hasError === true ? styles.typedInvalid : undefined,
      ]}
    />
  );
}

function DateTimeControls(
  props: DateTimeFieldProps & { readonly dateOpenRef: OpenRef },
): ReactNode {
  const { DateTimePicker } = useSystemControls();
  if (DateTimePicker === undefined) return <TypedDateTime {...props} />;
  if (props.value === undefined) {
    return <StartButton {...props} />;
  }
  return <PickerPair {...props} value={props.value} />;
}

// The symbol is a second way into the picker: it opens the date dialog like a tap on the date, or picks the start value of an empty field.
function CalendarButton({
  disabled,
  opens,
}: {
  readonly disabled: boolean | undefined;
  readonly opens: () => void;
}): ReactNode {
  const styles = useThemedStyles(dateTimeStyles);
  const t = useTranslation();
  return (
    <Pressable
      role="button"
      accessibilityLabel={t("kumiko.field.choose")}
      testID="date-time-calendar"
      disabled={disabled === true}
      accessibilityState={{ disabled: disabled === true }}
      onPress={opens}
      hitSlop={10}
      style={styles.calendar}
    >
      <ControlSymbol name="calendar" size={FIELD_FONT_SIZE + 4} />
    </Pressable>
  );
}

function DateTimeField(props: DateTimeFieldProps): ReactNode {
  const chrome = useFieldChrome();
  const styles = useThemedStyles(dateTimeStyles);
  const box = useThemedStyles(fieldBoxStyles);
  const dateOpenRef = useRef<(() => void) | undefined>(undefined);
  const controls = <DateTimeControls {...props} dateOpenRef={dateOpenRef} />;
  const openDate = (): void => {
    if (props.value === undefined) props.onPick(startValueOf(props));
    else dateOpenRef.current?.();
  };
  if (chrome?.outlined === true) {
    return (
      <AndroidOutlinedField
        chrome={chrome}
        filled={props.value !== undefined}
        hasError={props.hasError}
        disabled={props.disabled}
      >
        <View style={styles.outlinedControls}>{controls}</View>
        {props.disabled === true ? null : <CalendarButton disabled={false} opens={openDate} />}
      </AndroidOutlinedField>
    );
  }
  if (chrome?.shape === "line") {
    return (
      <FieldRow chrome={chrome} wrapsWhenNarrow>
        {controls}
      </FieldRow>
    );
  }
  return (
    <View
      style={[
        box.box,
        styles.box,
        props.hasError === true ? box.boxError : undefined,
        props.disabled === true ? box.boxDim : undefined,
      ]}
    >
      {controls}
    </View>
  );
}

function boundOf(
  iso: string | undefined,
  parse: (iso: string) => PlainDateTime | undefined,
): PlainDateTime | undefined {
  return iso === undefined ? undefined : parse(iso);
}

type DateProps = Extract<InputProps, { kind: "date" }>;

export function NativeDateInput(props: DateProps): ReactNode {
  return (
    <DateTimeField
      id={props.id}
      value={localDateFromIso(props.value)}
      withTime={false}
      locale={fieldLocaleOf(props.locale)}
      minimumDate={boundOf(props.min, localDateFromIso)}
      maximumDate={boundOf(props.max, localDateFromIso)}
      disabled={props.disabled}
      required={props.required}
      hasError={props.hasError}
      onPick={(next) => props.onChange(isoDateOf(next))}
      onClear={() => props.onChange(undefined)}
    />
  );
}

type TimestampProps = Extract<InputProps, { kind: "timestamp" }>;

export function NativeTimestampInput(props: TimestampProps): ReactNode {
  const wallClock = props.wallClock === true;
  return (
    <DateTimeField
      id={props.id}
      value={localDateFromTimestamp(props.value)}
      withTime
      locale={fieldLocaleOf(props.locale)}
      minimumDate={boundOf(props.min, localDateFromTimestamp)}
      maximumDate={boundOf(props.max, localDateFromTimestamp)}
      disabled={props.disabled}
      required={props.required}
      hasError={props.hasError}
      onPick={(next) => props.onChange(timestampOfDate(next, wallClock))}
      onClear={() => props.onChange(undefined)}
    />
  );
}

type TzProps = Extract<InputProps, { kind: "tz" }>;

export function NativeTzInput(props: TzProps): ReactNode {
  const t = useTranslation();
  return (
    <NativeComboboxInput
      kind="combobox"
      id={props.id}
      name={props.name}
      options={TZ_OPTIONS}
      value={props.value}
      onChange={(next) => props.onChange(next === "" ? undefined : next)}
      placeholder={t("kumiko.field.timezone")}
      disabled={props.disabled}
      required={props.required}
      hasError={props.hasError}
    />
  );
}

type LocatedProps = Extract<InputProps, { kind: "locatedTimestamp" }>;

// The zone is its own row under the time, named by the zone, not by the field.
function ZoneRow(props: TzProps): ReactNode {
  const chrome = useFieldChrome();
  const t = useTranslation();
  if (chrome === undefined) return <NativeTzInput {...props} />;
  // Not spread: the "changed" marker belongs to the field's first row only.
  const zoneChrome: FieldChrome = {
    shape: "choice",
    label: t("kumiko.field.timezone"),
    labelId: `${props.id}-label`,
    required: chrome.required,
    hasError: chrome.hasError,
    ...(chrome.outlined === true && { outlined: true }),
  };
  return (
    <FieldChromeContext.Provider value={zoneChrome}>
      <NativeTzInput {...props} />
    </FieldChromeContext.Provider>
  );
}

export function NativeLocatedTimestampInput(props: LocatedProps): ReactNode {
  const at = props.value === "" ? "" : props.value.at;
  const tz = props.value === "" ? "" : props.value.tz;
  // Like the web field: once either half is set the pair is emitted, validation asks for the rest.
  const emit = (nextAt: string, nextTz: string): void => {
    props.onChange(nextAt === "" && nextTz === "" ? undefined : { at: nextAt, tz: nextTz });
  };
  const styles = useThemedStyles(dateTimeStyles);
  const outlined = useFieldChrome()?.outlined === true;
  return (
    <View style={outlined ? styles.outlinedPair : undefined}>
      <DateTimeField
        id={props.id}
        value={localDateFromTimestamp(at)}
        withTime
        locale={fieldLocaleOf(props.locale)}
        minimumDate={boundOf(props.min, localDateFromTimestamp)}
        maximumDate={boundOf(props.max, localDateFromTimestamp)}
        disabled={props.disabled}
        required={props.required}
        hasError={props.hasError}
        onPick={(next) => emit(timestampOfDate(next, true) ?? "", tz)}
        onClear={() => emit("", tz)}
      />
      <ZoneRow
        kind="tz"
        id={`${props.id}-tz`}
        name={`${props.name}-tz`}
        value={tz}
        onChange={(next) => emit(at, next ?? "")}
        disabled={props.disabled}
        required={props.required}
        hasError={props.hasError}
      />
    </View>
  );
}
