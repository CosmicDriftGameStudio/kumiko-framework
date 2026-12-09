import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FIELD_FONT_SIZE, FIELD_MIN_HEIGHT } from "./field-box-styles.ts";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { useNativeTheme } from "./theme.tsx";

export const ROW_INSET = 16;
const SUBMIT_HEIGHT = 50;

export const signInStyles = StyleSheet.create({
  page: { flex: 1, paddingHorizontal: 24, gap: 14 },
  title: { fontSize: 28, fontWeight: "700" },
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
  error: { fontSize: 14, lineHeight: 20 },
  notice: { fontSize: 14, lineHeight: 20 },
});

/** Title, optional notice and error, then the page's own content. */
export function SignInFrame({
  title,
  notice,
  error,
  children,
}: {
  readonly title: string;
  readonly notice?: { readonly testId: string; readonly text: string } | undefined;
  readonly error: string | undefined;
  readonly children: ReactNode;
}): ReactNode {
  const colors = useNativeTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        signInStyles.page,
        {
          backgroundColor: colors.background,
          paddingTop: insets.top + 48,
          paddingBottom: insets.bottom,
        },
      ]}
    >
      <Text
        style={[
          signInStyles.title,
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
  return (
    <Pressable
      role="button"
      testID={testId}
      disabled={disabled || busy}
      accessibilityState={{ disabled: disabled || busy, busy }}
      onPress={onPress}
      style={[
        signInStyles.submit,
        { backgroundColor: colors.primary },
        (disabled || busy) && signInStyles.submitDim,
      ]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={colors.primaryForeground} />
      ) : (
        <Text style={[signInStyles.submitLabel, { color: colors.primaryForeground }]}>{label}</Text>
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
