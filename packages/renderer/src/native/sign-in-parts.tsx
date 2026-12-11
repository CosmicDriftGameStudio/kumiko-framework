import {
  Children,
  type ComponentRef,
  Fragment,
  isValidElement,
  type ReactNode,
  useId,
  useRef,
} from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  View,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AndroidOutlinedField, OutlineAwareTextInput } from "./android-outlined-field.tsx";
import { FIELD_FONT_SIZE, FIELD_MIN_HEIGHT } from "./field-box-styles.ts";
import { HairlineRule } from "./layout-helpers.tsx";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { mixHex } from "./surface-container.ts";
import { ControlSymbol } from "./system-symbol.tsx";
import { useNativeTheme } from "./theme.tsx";

export const ROW_INSET = 16;
const SUBMIT_HEIGHT = 50;

export const signInStyles = StyleSheet.create({
  page: { flex: 1, paddingHorizontal: 24, gap: 14 },
  pageAndroid: { paddingHorizontal: 16 },
  title: { fontSize: 28, fontWeight: "700" },
  titleAndroid: { fontWeight: "400" },
  fieldsAndroid: { gap: 16 },
  inputAndroid: {
    flex: 1,
    minHeight: 24,
    padding: 0,
    fontSize: FIELD_FONT_SIZE,
  },
  card: { overflow: "hidden" },
  input: {
    minHeight: FIELD_MIN_HEIGHT,
    paddingHorizontal: ROW_INSET,
    paddingVertical: 12,
    fontSize: FIELD_FONT_SIZE,
  },
  // A capsule like the system's prominent buttons: the radius is half the height.
  submit: {
    height: SUBMIT_HEIGHT,
    borderRadius: SUBMIT_HEIGHT / 2,
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "stretch",
  },
  submitDim: { opacity: 0.5 },
  submitLabel: { fontSize: 17, fontWeight: "600" },
  link: { alignSelf: "center", paddingVertical: 8 },
  linkLabel: { fontSize: 15 },
  back: {
    position: "absolute",
    left: 8,
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  error: { fontSize: 14, lineHeight: 20 },
  notice: { fontSize: 14, lineHeight: 20 },
});

/** Title, optional notice and error, then the page's own content. `back` puts an arrow into the top corner, as on a pushed page. */
export function SignInFrame({
  title,
  notice,
  error,
  back,
  children,
}: {
  readonly title: string;
  readonly notice?: { readonly testId: string; readonly text: string } | undefined;
  readonly error: string | undefined;
  readonly back?:
    | { readonly testId: string; readonly label: string; readonly onPress: () => void }
    | undefined;
  readonly children: ReactNode;
}): ReactNode {
  const colors = useNativeTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        signInStyles.page,
        Platform.OS === "android" && signInStyles.pageAndroid,
        {
          backgroundColor: colors.background,
          paddingTop: insets.top + 48,
          paddingBottom: insets.bottom,
        },
      ]}
    >
      {back === undefined ? null : (
        <Pressable
          role="button"
          testID={back.testId}
          accessibilityLabel={back.label}
          onPress={back.onPress}
          style={[signInStyles.back, { top: insets.top }]}
        >
          <ControlSymbol
            name={Platform.OS === "android" ? "arrow-left" : "chevron-left"}
            size={24}
            color={colors.foreground}
          />
        </Pressable>
      )}
      <Text
        style={[
          signInStyles.title,
          Platform.OS === "android" && signInStyles.titleAndroid,
          { color: colors.foreground },
          fontFamilyStyle(colors.headingFontFamily ?? colors.fontFamily),
        ]}
        accessibilityRole="header"
      >
        {title}
      </Text>
      {notice === undefined ? null : (
        <Text
          style={[signInStyles.notice, { color: colors.mutedForeground }]}
          testID={notice.testId}
        >
          {notice.text}
        </Text>
      )}
      {error === undefined ? null : (
        <Text
          style={[signInStyles.error, { color: colors.destructive }]}
          testID="login-error"
          accessibilityRole="alert"
        >
          {error}
        </Text>
      )}
      {children}
    </View>
  );
}

/** The same card as the grouped rows of the native forms. */
export function useCardStyle(): ViewStyle[] {
  const colors = useNativeTheme();
  return [
    signInStyles.card,
    { backgroundColor: colors.card, borderRadius: radiusScale(colors.radius).xl + 6 },
  ];
}

const DISABLED_FILL_SHARE = 0.12;
const DISABLED_LABEL_SHARE = 0.38;

/** One input of the sign-in: a row of the grouped card, or on Android an outlined field with a floating label. */
export function SignInTextField({
  label,
  value,
  style,
  ...input
}: TextInputProps & { readonly label: string; readonly value: string }): ReactNode {
  const colors = useNativeTheme();
  const labelId = useId();
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const textColor = { color: colors.foreground };
  if (Platform.OS !== "android") {
    return (
      <TextInput
        {...input}
        value={value}
        accessibilityLabel={label}
        placeholder={label}
        placeholderTextColor={colors.mutedForeground}
        style={[signInStyles.input, textColor, style]}
      />
    );
  }
  return (
    <AndroidOutlinedField
      chrome={{ shape: "line", label, labelId, required: false, hasError: false, outlined: true }}
      filled={value !== ""}
      onPress={() => inputRef.current?.focus()}
    >
      <OutlineAwareTextInput
        {...input}
        ref={inputRef}
        value={value}
        accessibilityLabel={label}
        selectionColor={colors.primary}
        style={[signInStyles.inputAndroid, textColor, style]}
      />
    </AndroidOutlinedField>
  );
}

/** The inputs of a sign-in page: ruled rows in one card, or on Android separate outlined fields 16 apart. */
export function SignInFields({ children }: { readonly children: ReactNode }): ReactNode {
  const card = useCardStyle();
  if (Platform.OS === "android") return <View style={signInStyles.fieldsAndroid}>{children}</View>;
  return (
    <View style={card}>
      {Children.toArray(children).map((child, index) => (
        <Fragment key={isValidElement(child) ? child.key : String(child)}>
          {index > 0 && <HairlineRule inset={ROW_INSET} />}
          {child}
        </Fragment>
      ))}
    </View>
  );
}

export function SubmitButton({
  testId,
  label,
  disabled,
  busy,
  onPress,
}: {
  readonly testId: string;
  readonly label: string;
  readonly disabled: boolean;
  readonly busy: boolean;
  readonly onPress: () => void;
}): ReactNode {
  const colors = useNativeTheme();
  // Material 3 disabled button: the text colour at 12% on the surface, its label at 38%.
  const m3Disabled = Platform.OS === "android" && disabled && !busy;
  const fill = m3Disabled
    ? (mixHex(colors.background, colors.foreground, DISABLED_FILL_SHARE) ?? colors.secondary)
    : colors.primary;
  const labelColor = m3Disabled
    ? (mixHex(colors.background, colors.foreground, DISABLED_LABEL_SHARE) ?? colors.mutedForeground)
    : colors.primaryForeground;
  return (
    <Pressable
      role="button"
      testID={testId}
      disabled={disabled || busy}
      accessibilityState={{ disabled: disabled || busy, busy }}
      onPress={onPress}
      style={[
        signInStyles.submit,
        { backgroundColor: fill },
        (disabled || busy) && !m3Disabled && signInStyles.submitDim,
      ]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={colors.primaryForeground} />
      ) : (
        <Text style={[signInStyles.submitLabel, { color: labelColor }]}>{label}</Text>
      )}
    </Pressable>
  );
}

export function LinkButton({
  testId,
  label,
  onPress,
}: {
  readonly testId: string;
  readonly label: string;
  readonly onPress: () => void;
}): ReactNode {
  const colors = useNativeTheme();
  return (
    <Pressable role="button" testID={testId} onPress={onPress} style={signInStyles.link}>
      <Text style={[signInStyles.linkLabel, { color: colors.primary }]}>{label}</Text>
    </Pressable>
  );
}
