import { type ComponentType, type ReactNode, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  type TextInputProps,
  View,
} from "react-native";
import { formatLocaleNumber, parseLocaleNumber } from "../headless/format/locale-number.ts";
import { resolveSafeLocale } from "../headless/format/safe-locale.ts";
import type { InputFillAction, InputProps } from "../primitives.tsx";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { createPlaceholder, ReportGap } from "./placeholders.tsx";
import { createThemedStyles, useNativeTheme, useThemedStyles } from "./theme.tsx";

const MIN_TAP_SIZE = 44;
const MIN_FONT_SIZE = 16;
const TEXTAREA_LINE_HEIGHT = 22;
const DEFAULT_TEXTAREA_ROWS = 4;

const inputStyles = createThemedStyles((colors) =>
  StyleSheet.create({
    row: {
      flexDirection: "row",
      alignItems: "center",
      minHeight: MIN_TAP_SIZE,
      borderWidth: 1,
      borderColor: colors.borderStrong,
      borderRadius: radiusScale(colors.radius).md,
      backgroundColor: colors.card,
      paddingHorizontal: 12,
      gap: 8,
    },
    rowTop: { alignItems: "flex-start" },
    rowError: { borderColor: colors.destructive },
    rowReadOnly: { backgroundColor: colors.secondary },
    rowDim: { opacity: 0.5 },
    field: {
      flex: 1,
      minHeight: MIN_TAP_SIZE,
      paddingVertical: 10,
      fontSize: MIN_FONT_SIZE,
      color: colors.foreground,
      ...fontFamilyStyle(colors.fontFamily),
    },
    fieldTop: { textAlignVertical: "top" },
    addon: {
      fontSize: MIN_FONT_SIZE,
      color: colors.mutedForeground,
      ...fontFamilyStyle(colors.fontFamily),
    },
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

function contentHintProps(autoComplete: string | undefined): Partial<TextInputProps> {
  if (autoComplete === undefined) return {};
  return CONTENT_HINTS[autoComplete] ?? {};
}

type FrameProps = {
  readonly hasError?: boolean | undefined;
  readonly disabled?: boolean | undefined;
  readonly readOnly?: boolean | undefined;
  readonly multiline?: boolean;
  readonly prefix?: string | undefined;
  readonly suffix?: string | undefined;
  readonly trailing?: ReactNode;
  readonly children: ReactNode;
};

function Frame({
  hasError,
  disabled,
  readOnly,
  multiline,
  prefix,
  suffix,
  trailing,
  children,
}: FrameProps): ReactNode {
  const styles = useThemedStyles(inputStyles);
  return (
    <View
      style={[
        styles.row,
        multiline === true ? styles.rowTop : undefined,
        readOnly === true ? styles.rowReadOnly : undefined,
        hasError === true ? styles.rowError : undefined,
        disabled === true ? styles.rowDim : undefined,
      ]}
    >
      {prefix === undefined ? null : <Text style={styles.addon}>{prefix}</Text>}
      {children}
      {suffix === undefined ? null : <Text style={styles.addon}>{suffix}</Text>}
      {trailing}
    </View>
  );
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
};

function NativeTextField(props: TextFieldProps): ReactNode {
  const styles = useThemedStyles(inputStyles);
  const colors = useNativeTheme();
  const editable = props.disabled !== true && props.readOnly !== true;
  const multiline = props.multiline === true;
  const minHeight = multiline
    ? Math.max(MIN_TAP_SIZE, (props.rows ?? DEFAULT_TEXTAREA_ROWS) * TEXTAREA_LINE_HEIGHT + 20)
    : undefined;
  return (
    <View style={styles.stack}>
      <Frame
        hasError={props.hasError}
        disabled={props.disabled}
        readOnly={props.readOnly}
        multiline={multiline}
        prefix={props.prefix}
        suffix={props.suffix}
        trailing={
          props.endAction === undefined ? undefined : <EndActionButton action={props.endAction} />
        }
      >
        <TextInput
          nativeID={props.id}
          testID={props.testId}
          value={props.value}
          onChangeText={props.onChange}
          editable={editable}
          aria-disabled={props.disabled}
          autoFocus={props.autoFocus}
          placeholder={props.placeholder}
          placeholderTextColor={colors.mutedForeground}
          secureTextEntry={props.secure}
          keyboardType={props.keyboardType}
          autoCapitalize={props.autoCapitalize}
          autoCorrect={
            props.secure === true || props.keyboardType === "email-address" ? false : undefined
          }
          multiline={multiline}
          selectionColor={colors.primary}
          keyboardAppearance={colors.dark ? "dark" : "light"}
          {...contentHintProps(props.autoComplete)}
          style={[styles.field, multiline ? styles.fieldTop : undefined, { minHeight }]}
        />
      </Frame>
      {props.fill === undefined ? null : <FillButton fill={props.fill} />}
    </View>
  );
}

type NumberFieldProps = Extract<InputProps, { kind: "number" }>;

function NativeNumberField(props: NumberFieldProps): ReactNode {
  const { locale, grouping = true, integer = false, value, onChange } = props;
  const resolvedLocale = resolveSafeLocale(locale);
  const [focused, setFocused] = useState(false);
  const [draft, setDraft] = useState("");
  const styles = useThemedStyles(inputStyles);
  const colors = useNativeTheme();

  const format = (useGrouping: boolean): string =>
    value === "" ? "" : formatLocaleNumber(value, resolvedLocale, { grouping: useGrouping });

  const handleChange = (raw: string): void => {
    setDraft(raw);
    if (raw.trim() === "") {
      onChange(undefined);
      return;
    }
    const parsed = parseLocaleNumber(raw, resolvedLocale);
    if (Number.isNaN(parsed) || (integer && !Number.isInteger(parsed))) {
      onChange(undefined);
      return;
    }
    onChange(parsed);
  };

  const trailingText = [props.unit, props.suffix].filter((part) => part !== undefined).join(" ");
  return (
    <View style={styles.stack}>
      <Frame
        hasError={props.hasError}
        disabled={props.disabled}
        prefix={props.prefix}
        suffix={trailingText === "" ? undefined : trailingText}
      >
        <TextInput
          nativeID={props.id}
          testID={props.testId}
          value={focused ? draft : format(grouping)}
          onChangeText={handleChange}
          onFocus={() => {
            setDraft(format(false));
            setFocused(true);
          }}
          onBlur={() => setFocused(false)}
          editable={props.disabled !== true}
          aria-disabled={props.disabled}
          placeholder={props.placeholder}
          placeholderTextColor={colors.mutedForeground}
          keyboardType={integer ? "number-pad" : "decimal-pad"}
          selectTextOnFocus
          autoComplete="off"
          selectionColor={colors.primary}
          keyboardAppearance={colors.dark ? "dark" : "light"}
          style={[styles.field, { fontVariant: ["tabular-nums"] }]}
        />
      </Frame>
      {props.fill === undefined ? null : <FillButton fill={props.fill} />}
    </View>
  );
}

type CodeFieldProps = Extract<InputProps, { kind: "code" }>;

function NativeCodeField(props: CodeFieldProps): ReactNode {
  const { length, value, onChange, onComplete } = props;
  const wasComplete = useRef(false);
  const handleChange = (raw: string): void => {
    const digits = raw.replace(/\D/g, "").slice(0, length);
    onChange(digits);
    const complete = digits.length === length;
    if (complete && !wasComplete.current) onComplete?.(digits);
    wasComplete.current = complete;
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
  return (
    <View style={styles.switchBox}>
      <Switch
        nativeID={props.id}
        value={props.value}
        onValueChange={props.onChange}
        disabled={props.disabled}
        trackColor={{ false: colors.borderStrong, true: colors.primary }}
        thumbColor={colors.primaryForeground}
      />
    </View>
  );
}

const unbuiltKindPlaceholders = {
  month: createPlaceholder<object>("Input month"),
  range: createPlaceholder<object>("Input range"),
  file: createPlaceholder<object>("Input file"),
  image: createPlaceholder<object>("Input image"),
  "files-dropzone": createPlaceholder<object>("Input files-dropzone"),
  date: createPlaceholder<object>("Input date"),
  select: createPlaceholder<object>("Input select"),
  combobox: createPlaceholder<object>("Input combobox"),
  money: createPlaceholder<object>("Input money"),
  timestamp: createPlaceholder<object>("Input timestamp"),
  locatedTimestamp: createPlaceholder<object>("Input locatedTimestamp"),
  tz: createPlaceholder<object>("Input tz"),
} satisfies Record<string, ComponentType<object>>;

type TextKindProps = Extract<InputProps, { kind: "text" }>;

function TextKindInput(props: TextKindProps): ReactNode {
  return (
    <>
      {props.icon === undefined ? null : <ReportGap name="Input text icon" />}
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
    />
  );
}

function PasswordKindInput(props: Extract<InputProps, { kind: "password" }>): ReactNode {
  return (
    <>
      {props.icon === undefined ? null : <ReportGap name="Input password icon" />}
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
        secure
        autoCapitalize="none"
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
  return (
    <>
      {props.icon === undefined ? null : <ReportGap name="Input number icon" />}
      <NativeNumberField {...props} />
    </>
  );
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
    default: {
      const Placeholder = unbuiltKindPlaceholders[props.kind];
      return <Placeholder />;
    }
  }
}
