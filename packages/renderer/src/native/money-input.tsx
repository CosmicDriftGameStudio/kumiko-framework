import { type ReactNode, useContext, useState } from "react";
import { StyleSheet } from "react-native";
import { parseLocaleNumber } from "../headless/format/locale-number.ts";
import {
  currencyDecimals,
  formatMoney,
  majorToMinor,
  minorToMajor,
} from "../headless/format/money.ts";
import type { InputProps } from "../primitives.tsx";
import { OutlineAwareTextInput } from "./android-outlined-field.tsx";
import { fieldLocaleOf } from "./device-locale.ts";
import { FIELD_FONT_SIZE, FIELD_MIN_HEIGHT } from "./field-box-styles.ts";
import { FieldBlurContext, FieldLabelContext } from "./field-context.ts";
import { Frame } from "./field-frame.tsx";
import { useFieldChrome, useInputPlaceholder } from "./field-row.tsx";
import { FormSubmitContext } from "./form-submit-context.ts";
import { isBlankDraft } from "./number-draft.ts";
import { fontFamilyStyle } from "./palette.ts";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

type MoneyProps = Extract<InputProps, { kind: "money" }>;

const DEFAULT_CURRENCY = "EUR";

const moneyStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    field: {
      flex: 1,
      minHeight: FIELD_MIN_HEIGHT,
      paddingVertical: 10,
      fontSize: FIELD_FONT_SIZE,
      color: colors.foreground,
      fontVariant: ["tabular-nums"],
      ...fontFamilyStyle(colors.fontFamily),
    },
    fieldLine: { textAlign: "right", minHeight: 24, paddingVertical: 0 },
    fieldOutlined: { minHeight: 24, paddingVertical: 0 },
  }),
);

type MoneyDraft = {
  readonly shownText: string;
  readonly focused: boolean;
  /** Typed text that reads as no amount: it reports no value until it does. */
  readonly unreadable: boolean;
  readonly onChangeText: (raw: string) => void;
  readonly onFocus: () => void;
  readonly onBlur: () => void;
};

function editableText(value: number | "", currency: string, locale: string): string {
  if (value === "") return "";
  const decimals = currencyDecimals(currency);
  return minorToMajor(value, currency).toLocaleString(locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
    useGrouping: false,
  });
}

function useMoneyDraft(props: MoneyProps, currency: string, locale: string): MoneyDraft {
  const { value, onChange } = props;
  const onFieldBlur = useContext(FieldBlurContext);
  const [focused, setFocused] = useState(false);
  // Edits stay raw while typing, or every keystroke would reformat and move the cursor.
  const [draft, setDraft] = useState<string | undefined>(undefined);
  const unreadable =
    draft !== undefined && !isBlankDraft(draft) && Number.isNaN(parseLocaleNumber(draft, locale));
  const resting = value === "" ? "" : formatMoney(value, currency, { locale });
  const typed = focused || unreadable ? draft : undefined;
  return {
    shownText: typed ?? resting,
    focused,
    unreadable,
    onChangeText: (raw) => {
      setDraft(raw);
      if (isBlankDraft(raw)) {
        onChange(undefined);
        return;
      }
      const parsed = parseLocaleNumber(raw, locale);
      // Unreadable text reports no value, or the form would keep submitting the last readable one.
      onChange(Number.isNaN(parsed) ? undefined : majorToMinor(parsed, currency));
    },
    onFocus: () => {
      setDraft(editableText(value, currency, locale));
      setFocused(true);
    },
    onBlur: () => {
      setFocused(false);
      onFieldBlur?.();
    },
  };
}

export function NativeMoneyField(props: MoneyProps): ReactNode {
  const currency = props.currency ?? DEFAULT_CURRENCY;
  const locale = fieldLocaleOf(props.locale);
  const draft = useMoneyDraft(props, currency, locale);
  const styles = useThemedStyles(moneyStyles);
  const colors = useNativeTheme();
  const chrome = useFieldChrome();
  const placeholder = useInputPlaceholder(undefined);
  const fieldLabel = useContext(FieldLabelContext);
  const submitForm = useContext(FormSubmitContext);
  const submitsOnReturn = submitForm !== undefined && !draft.unreadable;
  return (
    <Frame
      hasError={props.hasError === true || draft.unreadable}
      disabled={props.disabled}
      filled={draft.shownText !== ""}
      suffix={draft.focused ? currency : undefined}
    >
      <OutlineAwareTextInput
        nativeID={props.id}
        value={draft.shownText}
        onChangeText={draft.onChangeText}
        onFocus={draft.onFocus}
        onBlur={draft.onBlur}
        onSubmitEditing={submitsOnReturn ? () => submitForm() : undefined}
        editable={props.disabled !== true}
        aria-invalid={draft.unreadable || props.hasError === true ? true : undefined}
        aria-disabled={props.disabled}
        accessibilityLabel={fieldLabel}
        placeholder={placeholder}
        placeholderTextColor={colors.mutedForeground}
        keyboardType="decimal-pad"
        selectTextOnFocus
        autoComplete="off"
        selectionColor={colors.primary}
        keyboardAppearance={colors.dark ? "dark" : "light"}
        style={[
          styles.field,
          chrome?.outlined === true ? styles.fieldOutlined : undefined,
          chrome?.shape === "line" && chrome.outlined !== true ? styles.fieldLine : undefined,
        ]}
      />
    </Frame>
  );
}
