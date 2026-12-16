import type { FieldIconKey } from "@cosmicdrift/kumiko-framework/ui-types";
import {
  type ComponentRef,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  type TextInput,
  type TextInputProps,
  View,
} from "react-native";
import { ToggleInsideListContext } from "../components/multi-select-checkboxes.tsx";
import { formatLocaleNumber, localeSeparators } from "../headless/format/locale-number.ts";
import { resolveSafeLocale } from "../headless/format/safe-locale.ts";
import { useTranslation } from "../i18n.tsx";
import type { InputFillAction, InputProps } from "../primitives.tsx";
import { OutlineAwareTextInput } from "./android-outlined-field.tsx";
import { SelectionMarker } from "./choice-list.tsx";
import { NativeComboboxInput } from "./combobox-input.tsx";
import {
  NativeDateInput,
  NativeLocatedTimestampInput,
  NativeTimestampInput,
  NativeTzInput,
} from "./date-time-input.tsx";
import { FIELD_FONT_SIZE, FIELD_MIN_HEIGHT } from "./field-box-styles.ts";
import { FieldBlurContext, FieldFocusRefContext, FieldLabelContext } from "./field-context.ts";
import { Frame } from "./field-frame.tsx";
import { FieldRow, LockedFieldRow, useFieldChrome, useInputPlaceholder } from "./field-row.tsx";
import { NativeFileKindInput } from "./file-input.tsx";
import { FormSubmitContext } from "./form-submit-context.ts";
import { NativeMoneyField } from "./money-input.tsx";
import { NativeMonthInput, NativeRangeInput } from "./month-range-input.tsx";
import {
  draftMatchesValue,
  isBlankDraft,
  type NumberDraftRules,
  parseNumberDraft,
} from "./number-draft.ts";
import { fontFamilyStyle } from "./palette.ts";
import { ReportGap } from "./placeholders.tsx";
import { NativeSelectInput } from "./select-input.tsx";
import { useSystemControls } from "./system-controls.ts";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

const MIN_TAP_SIZE = FIELD_MIN_HEIGHT;
const MIN_FONT_SIZE = FIELD_FONT_SIZE;
const TEXTAREA_LINE_HEIGHT = 22;
const DEFAULT_TEXTAREA_ROWS = 4;

const inputStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    field: {
      flex: 1,
      minHeight: MIN_TAP_SIZE,
      paddingVertical: 10,
      fontSize: MIN_FONT_SIZE,
      color: colors.foreground,
      ...fontFamilyStyle(colors.fontFamily),
    },
    fieldTop: { textAlignVertical: "top" },
    fieldLine: { textAlign: "right", minHeight: 24, paddingVertical: 0 },
    // Android pads a TextInput sideways itself; the box already insets the text by 16.
    fieldOutlined: { textAlign: "left", minHeight: 24, paddingVertical: 0, paddingHorizontal: 0 },
    fieldArea: { paddingHorizontal: 16, paddingVertical: 14, textAlignVertical: "top" },
    action: {
      minHeight: MIN_TAP_SIZE,
      minWidth: MIN_TAP_SIZE,
      alignItems: "center",
      justifyContent: "center",
    },
    actionLabel: {
      fontSize: MIN_FONT_SIZE,
      fontWeight: "500",
      color: colors.primary,
      ...fontFamilyStyle(colors.fontFamily),
    },
    fill: {
      alignSelf: "flex-start",
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      minHeight: MIN_TAP_SIZE,
      justifyContent: "center",
    },
    switchBox: { minHeight: MIN_TAP_SIZE, alignItems: "flex-start", justifyContent: "center" },
    stack: { gap: 4 },
    draftError: { fontSize: 13, color: colors.destructive, ...fontFamilyStyle(colors.fontFamily) },
  }),
);

type AutoComplete = NonNullable<TextInputProps["autoComplete"]>;
type TextContentType = NonNullable<TextInputProps["textContentType"]>;
type ContentHint = {
  readonly autoComplete: AutoComplete;
  readonly textContentType?: TextContentType;
};

const CONTENT_HINTS: Readonly<Record<string, ContentHint>> = {
  email: { autoComplete: "email", textContentType: "emailAddress" },
  username: { autoComplete: "username", textContentType: "username" },
  "current-password": { autoComplete: "current-password", textContentType: "password" },
  "new-password": { autoComplete: "new-password", textContentType: "newPassword" },
  "one-time-code": { autoComplete: "one-time-code", textContentType: "oneTimeCode" },
  tel: { autoComplete: "tel", textContentType: "telephoneNumber" },
  off: { autoComplete: "off" },
};

const IDENTITY_AUTO_COMPLETES: ReadonlySet<string | undefined> = new Set(["username", "email"]);

function contentHintProps(autoComplete: string | undefined): Partial<TextInputProps> {
  if (autoComplete === undefined) return {};
  return CONTENT_HINTS[autoComplete] ?? {};
}

function FillButton({ fill }: { readonly fill: InputFillAction }): ReactNode {
  const styles = useThemedStyles(inputStyles);
  const colors = useNativeTheme();
  const blocked = fill.disabled === true || fill.busy === true;
  return (
    <Pressable
      role="button"
      onPress={fill.onPress}
      disabled={blocked}
      testID={fill.testId}
      accessibilityState={{ disabled: blocked, busy: fill.busy === true }}
      style={styles.fill}
    >
      {fill.busy === true ? <ActivityIndicator size="small" color={colors.primary} /> : null}
      <Text style={styles.actionLabel}>{fill.label}</Text>
    </Pressable>
  );
}

type EndAction = Extract<InputProps, { kind: "text" }>["endAction"];

function EndActionButton({ action }: { readonly action: NonNullable<EndAction> }): ReactNode {
  const styles = useThemedStyles(inputStyles);
  return (
    <Pressable
      role="button"
      onPress={action.onClick}
      accessibilityLabel={action.ariaLabel}
      accessibilityState={{ selected: action.pressed }}
      style={styles.action}
    >
      {action.icon ?? <Text style={styles.actionLabel}>{action.label}</Text>}
    </Pressable>
  );
}

type TextFieldProps = {
  readonly id: string;
  readonly value: string;
  readonly onChange: (next: string) => void;
  readonly disabled?: boolean | undefined;
  readonly readOnly?: boolean | undefined;
  readonly hasError?: boolean | undefined;
  readonly required?: boolean | undefined;
  readonly placeholder?: string | undefined;
  readonly testId?: string | undefined;
  readonly autoFocus?: boolean | undefined;
  readonly autoComplete?: string | undefined;
  readonly prefix?: string | undefined;
  readonly suffix?: string | undefined;
  readonly fill?: InputFillAction | undefined;
  readonly endAction?: EndAction;
  readonly multiline?: boolean;
  readonly rows?: number | undefined;
  readonly secure?: boolean;
  readonly keyboardType?: TextInputProps["keyboardType"];
  readonly autoCapitalize?: TextInputProps["autoCapitalize"];
  readonly submitOnReturn?: boolean;
  readonly icon?: FieldIconKey | undefined;
};

function useShapedInput(explicitPlaceholder: string | undefined): {
  readonly placeholder: string | undefined;
  readonly shapeStyle: object | undefined;
} {
  const styles = useThemedStyles(inputStyles);
  const chrome = useFieldChrome();
  const placeholder = useInputPlaceholder(explicitPlaceholder);
  if (chrome?.outlined === true) return { placeholder, shapeStyle: styles.fieldOutlined };
  if (chrome?.shape === "line") return { placeholder, shapeStyle: styles.fieldLine };
  if (chrome?.shape === "area") return { placeholder, shapeStyle: styles.fieldArea };
  return { placeholder, shapeStyle: undefined };
}

function NativeTextField(props: TextFieldProps): ReactNode {
  const chrome = useFieldChrome();
  const locked = props.disabled === true || props.readOnly === true;
  if (chrome?.shape === "line" && chrome.outlined !== true && locked && props.value !== "") {
    return <LockedFieldRow chrome={chrome} text={props.value} />;
  }
  return <EditableTextField {...props} />;
}

function EditableTextField(props: TextFieldProps): ReactNode {
  const styles = useThemedStyles(inputStyles);
  const { placeholder, shapeStyle } = useShapedInput(props.placeholder);
  const colors = useNativeTheme();
  const fieldLabel = useContext(FieldLabelContext);
  const submitForm = useContext(FormSubmitContext);
  const onFieldBlur = useContext(FieldBlurContext);
  const editable = props.disabled !== true && props.readOnly !== true;
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const controlFocus = useContext(FieldFocusRefContext);
  useEffect(() => {
    if (controlFocus === undefined) return;
    controlFocus.current = () => input.current?.focus();
    return () => {
      controlFocus.current = null;
    };
  }, [controlFocus]);
  const outlined = useFieldChrome()?.outlined === true;
  const multiline = props.multiline === true;
  const textHeight = (props.rows ?? DEFAULT_TEXTAREA_ROWS) * TEXTAREA_LINE_HEIGHT;
  const minHeight = multiline
    ? Math.max(MIN_TAP_SIZE, outlined ? textHeight : textHeight + 20)
    : undefined;
  return (
    <View style={styles.stack}>
      <Frame
        hasError={props.hasError}
        disabled={props.disabled}
        readOnly={props.readOnly}
        multiline={multiline}
        filled={props.value !== ""}
        icon={props.icon}
        prefix={props.prefix}
        suffix={props.suffix}
        trailing={
          props.endAction === undefined ? undefined : <EndActionButton action={props.endAction} />
        }
        onLabelPress={() => input.current?.focus()}
      >
        <OutlineAwareTextInput
          ref={input}
          nativeID={props.id}
          testID={props.testId}
          value={props.value}
          onChangeText={props.onChange}
          onBlur={onFieldBlur}
          editable={editable}
          aria-disabled={props.disabled}
          accessibilityLabel={fieldLabel}
          onSubmitEditing={
            props.submitOnReturn === true && submitForm !== undefined
              ? () => submitForm()
              : undefined
          }
          autoFocus={props.autoFocus}
          placeholder={placeholder}
          placeholderTextColor={colors.mutedForeground}
          secureTextEntry={props.secure}
          keyboardType={props.keyboardType}
          autoCapitalize={props.autoCapitalize}
          autoCorrect={
            props.secure === true ||
            props.keyboardType === "email-address" ||
            props.keyboardType === "url"
              ? false
              : undefined
          }
          multiline={multiline}
          selectionColor={colors.primary}
          keyboardAppearance={colors.dark ? "dark" : "light"}
          {...contentHintProps(props.autoComplete)}
          style={[styles.field, multiline ? styles.fieldTop : undefined, shapeStyle, { minHeight }]}
        />
      </Frame>
      {props.fill === undefined ? null : <FillButton fill={props.fill} />}
    </View>
  );
}

type NumberFieldProps = Extract<InputProps, { kind: "number" }>;

// The minus sign is only on the punctuation keyboard on iOS.
const NUMBER_KEYBOARD = Platform.OS === "ios" ? "numbers-and-punctuation" : "numeric";

type NumberDraft = {
  readonly shownText: string;
  /** What is typed is no number: nothing is submitted from the keyboard until it is. */
  readonly unreadable: boolean;
  readonly showsError: boolean;
  readonly onChangeText: (raw: string) => void;
  readonly onFocus: () => void;
  readonly onBlur: () => void;
};

function useNumberDraft(props: NumberFieldProps): NumberDraft {
  const { locale, grouping = true, integer = false, value, onChange } = props;
  const resolvedLocale = resolveSafeLocale(locale);
  const onFieldBlur = useContext(FieldBlurContext);
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState<string | undefined>(undefined);
  const rules = useMemo<NumberDraftRules>(
    () => ({ integer, groupSeparator: localeSeparators(resolvedLocale).groupSep }),
    [integer, resolvedLocale],
  );

  const format = (useGrouping: boolean): string =>
    value === "" ? "" : formatLocaleNumber(value, resolvedLocale, { grouping: useGrouping });

  // A draft the host has overwritten since (a fill button) no longer counts.
  const liveDraft =
    draft !== undefined && draftMatchesValue(draft, value, rules) ? draft : undefined;
  const unreadableDraft =
    liveDraft !== undefined && !isBlankDraft(liveDraft) && value === "" ? liveDraft : undefined;
  const restingText = unreadableDraft ?? format(grouping);

  return {
    shownText: focused ? (liveDraft ?? format(false)) : restingText,
    unreadable: unreadableDraft !== undefined,
    showsError: unreadableDraft !== undefined && !focused,
    onChangeText: (raw) => {
      setDraft(raw);
      onChange(isBlankDraft(raw) ? undefined : parseNumberDraft(raw, rules));
    },
    onFocus: () => {
      setDraft(liveDraft ?? format(false));
      setFocused(true);
    },
    onBlur: () => {
      setFocused(false);
      onFieldBlur?.();
    },
  };
}

// Its own component: the translation is only needed once a draft is unreadable.
function UnreadableDraftNote(): ReactNode {
  const styles = useThemedStyles(inputStyles);
  const t = useTranslation();
  return (
    <Text role="alert" style={styles.draftError}>
      {t("kumiko.validation.invalid")}
    </Text>
  );
}

function NativeNumberField(props: NumberFieldProps): ReactNode {
  const draft = useNumberDraft(props);
  const styles = useThemedStyles(inputStyles);
  const { placeholder, shapeStyle } = useShapedInput(props.placeholder);
  const colors = useNativeTheme();
  const fieldLabel = useContext(FieldLabelContext);
  const submitForm = useContext(FormSubmitContext);
  const submitsOnReturn = submitForm !== undefined && !draft.unreadable;
  const trailingText = [props.unit, props.suffix].filter((part) => part !== undefined).join(" ");
  return (
    <View style={styles.stack}>
      <Frame
        hasError={props.hasError === true || draft.showsError}
        disabled={props.disabled}
        filled={draft.shownText !== ""}
        icon={props.icon}
        prefix={props.prefix}
        suffix={trailingText === "" ? undefined : trailingText}
      >
        <OutlineAwareTextInput
          nativeID={props.id}
          testID={props.testId}
          value={draft.shownText}
          onChangeText={draft.onChangeText}
          onFocus={draft.onFocus}
          onBlur={draft.onBlur}
          onSubmitEditing={submitsOnReturn ? () => submitForm() : undefined}
          editable={props.disabled !== true}
          aria-disabled={props.disabled}
          accessibilityLabel={fieldLabel}
          placeholder={placeholder}
          placeholderTextColor={colors.mutedForeground}
          keyboardType={NUMBER_KEYBOARD}
          selectTextOnFocus
          autoComplete="off"
          selectionColor={colors.primary}
          keyboardAppearance={colors.dark ? "dark" : "light"}
          style={[styles.field, shapeStyle, { fontVariant: ["tabular-nums"] }]}
        />
      </Frame>
      {draft.showsError ? <UnreadableDraftNote /> : null}
      {props.fill === undefined ? null : <FillButton fill={props.fill} />}
    </View>
  );
}

type CodeFieldProps = Extract<InputProps, { kind: "code" }>;

function NativeCodeField(props: CodeFieldProps): ReactNode {
  const { length, value, onChange, onComplete } = props;
  const handleChange = (raw: string): void => {
    const digits = raw.replace(/\D/g, "").slice(0, length);
    onChange(digits);
    if (digits.length === length && value.length !== length) onComplete?.(digits);
  };
  return (
    <NativeTextField
      id={props.id}
      value={value}
      onChange={handleChange}
      disabled={props.disabled}
      hasError={props.hasError}
      required={props.required}
      testId={props.testId}
      autoFocus={props.autoFocus}
      autoComplete={props.autoComplete ?? "one-time-code"}
      keyboardType="number-pad"
    />
  );
}

function NativeSwitchField(props: Extract<InputProps, { kind: "boolean" }>): ReactNode {
  const styles = useThemedStyles(inputStyles);
  const colors = useNativeTheme();
  const fieldLabel = useContext(FieldLabelContext);
  const chrome = useFieldChrome();
  const inOptionGroup = useContext(ToggleInsideListContext);
  const { Switch: SystemSwitch } = useSystemControls();
  const asCheckbox = Platform.OS === "android" && inOptionGroup;
  const control = asCheckbox ? (
    <Pressable
      nativeID={props.id}
      role="checkbox"
      aria-checked={props.value}
      accessibilityLabel={fieldLabel}
      accessibilityState={{ checked: props.value, disabled: props.disabled === true }}
      disabled={props.disabled}
      onPress={() => props.onChange(!props.value)}
    >
      <SelectionMarker kind="checkbox" selected={props.value} />
    </Pressable>
  ) : SystemSwitch !== undefined ? (
    <SystemSwitch
      id={props.id}
      accessibilityLabel={fieldLabel}
      value={props.value}
      onChange={props.onChange}
      disabled={props.disabled}
    />
  ) : (
    <Switch
      nativeID={props.id}
      accessibilityLabel={fieldLabel}
      value={props.value}
      onValueChange={props.onChange}
      disabled={props.disabled}
      trackColor={{ false: colors.borderStrong, true: colors.primary }}
      thumbColor={colors.primaryForeground}
    />
  );
  if (chrome?.shape === "switch") {
    const togglesFromLabel = Platform.OS === "android" && props.disabled !== true;
    return (
      <FieldRow
        chrome={chrome}
        onLabelPress={togglesFromLabel ? () => props.onChange(!props.value) : undefined}
      >
        {control}
      </FieldRow>
    );
  }
  return <View style={styles.switchBox}>{control}</View>;
}

type TextKindProps = Extract<InputProps, { kind: "text" }>;

function TextKindInput(props: TextKindProps): ReactNode {
  const isUrl = props.format === "url";
  return (
    <>
      {props.onKeyDown === undefined ? null : <ReportGap name="Input text onKeyDown" />}
      <NativeTextField
        id={props.id}
        value={props.value}
        onChange={props.onChange}
        disabled={props.disabled}
        readOnly={props.readOnly}
        hasError={props.hasError}
        required={props.required}
        placeholder={props.placeholder}
        testId={props.testId}
        autoFocus={props.autoFocus}
        autoComplete={props.autoComplete}
        icon={props.icon}
        autoCapitalize={
          isUrl || IDENTITY_AUTO_COMPLETES.has(props.autoComplete) ? "none" : undefined
        }
        {...(isUrl && { keyboardType: "url" as const })}
        submitOnReturn
        prefix={props.prefix}
        suffix={props.suffix}
        fill={props.fill}
        endAction={props.endAction}
      />
    </>
  );
}

function EmailKindInput(props: Extract<InputProps, { kind: "email" }>): ReactNode {
  return (
    <NativeTextField
      id={props.id}
      value={props.value}
      onChange={props.onChange}
      disabled={props.disabled}
      hasError={props.hasError}
      required={props.required}
      placeholder={props.placeholder}
      testId={props.testId}
      autoComplete={props.autoComplete ?? "email"}
      keyboardType="email-address"
      autoCapitalize="none"
      submitOnReturn
    />
  );
}

function PasswordKindInput(props: Extract<InputProps, { kind: "password" }>): ReactNode {
  return (
    <>
      {props.trailingAction === undefined ? null : (
        <ReportGap name="Input password trailingAction" />
      )}
      <NativeTextField
        id={props.id}
        value={props.value}
        onChange={props.onChange}
        disabled={props.disabled}
        hasError={props.hasError}
        required={props.required}
        placeholder={props.placeholder}
        testId={props.testId}
        autoComplete={props.autoComplete ?? "current-password"}
        autoFocus={props.autoFocus}
        icon={props.icon}
        secure
        autoCapitalize="none"
        submitOnReturn
      />
    </>
  );
}

function TextareaKindInput(props: Extract<InputProps, { kind: "textarea" }>): ReactNode {
  return (
    <>
      {props.onKeyDown === undefined ? null : <ReportGap name="Input textarea onKeyDown" />}
      {props.onSubmitShortcut === undefined ? null : (
        <ReportGap name="Input textarea onSubmitShortcut" />
      )}
      <NativeTextField
        id={props.id}
        value={props.value}
        onChange={props.onChange}
        disabled={props.disabled}
        readOnly={props.readOnly}
        hasError={props.hasError}
        required={props.required}
        placeholder={props.placeholder}
        multiline
        rows={props.rows}
      />
    </>
  );
}

function NumberKindInput(props: NumberFieldProps): ReactNode {
  return <NativeNumberField {...props} />;
}

type TypedKind = "text" | "email" | "password" | "textarea" | "number" | "code" | "boolean";

function ValueKindInput(props: Exclude<InputProps, { kind: TypedKind }>): ReactNode {
  switch (props.kind) {
    case "select":
      return <NativeSelectInput {...props} />;
    case "combobox":
      return <NativeComboboxInput {...props} />;
    case "date":
      return <NativeDateInput {...props} />;
    case "timestamp":
      return <NativeTimestampInput {...props} />;
    case "locatedTimestamp":
      return <NativeLocatedTimestampInput {...props} />;
    case "tz":
      return <NativeTzInput {...props} />;
    case "money":
      return <NativeMoneyField {...props} />;
    case "month":
      return <NativeMonthInput {...props} />;
    case "range":
      return <NativeRangeInput {...props} />;
    default:
      return <NativeFileKindInput {...props} />;
  }
}

export function NativeInput(props: InputProps): ReactNode {
  switch (props.kind) {
    case "text":
      return <TextKindInput {...props} />;
    case "email":
      return <EmailKindInput {...props} />;
    case "password":
      return <PasswordKindInput {...props} />;
    case "textarea":
      return <TextareaKindInput {...props} />;
    case "number":
      return <NumberKindInput {...props} />;
    case "code":
      return <NativeCodeField {...props} />;
    case "boolean":
      return <NativeSwitchField {...props} />;
    default:
      return <ValueKindInput {...props} />;
  }
}
