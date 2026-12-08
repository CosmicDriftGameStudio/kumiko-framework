import { type ReactNode, useRef, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocale, useTranslation } from "../index.ts";
import { FIELD_FONT_SIZE, FIELD_MIN_HEIGHT } from "./field-box-styles.ts";
import { HairlineRule } from "./layout-helpers.tsx";
import type { NativeSession } from "./native-session.ts";
import { fontFamilyStyle, radiusScale } from "./palette.ts";
import { signIn, signInMessageKey } from "./sign-in.ts";
import { useNativeTheme } from "./theme.tsx";

const ROW_INSET = 16;
const SUBMIT_HEIGHT = 50;

const styles = StyleSheet.create({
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
  error: { fontSize: 14, lineHeight: 20 },
  notice: { fontSize: 14, lineHeight: 20 },
});

// The sign-in sits outside a NativeForm, so it uses the platform text input directly.
export function SignInPage({
  serverUrl,
  appName,
  sessionExpired = false,
  onSignedIn,
}: {
  readonly serverUrl: string;
  readonly appName?: string | undefined;
  /** The last session ended because the server refused its token, not because the user left. */
  readonly sessionExpired?: boolean;
  readonly onSignedIn: (session: NativeSession) => void;
}): ReactNode {
  const colors = useNativeTheme();
  const t = useTranslation();
  const locale = useLocale().locale();
  const insets = useSafeAreaInsets();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  // A ref, because the keyboard's return key can fire twice before `busy` re-renders.
  const submitting = useRef(false);
  const incomplete = email.trim() === "" || password === "";

  const submit = async (): Promise<void> => {
    if (submitting.current || incomplete) return;
    submitting.current = true;
    setBusy(true);
    setError(undefined);
    const outcome = await signIn({ serverUrl, email, password, locale });
    if (outcome.kind === "signed-in") {
      onSignedIn(outcome.session);
      return;
    }
    setError(t(signInMessageKey(outcome)));
    submitting.current = false;
    setBusy(false);
  };

  // The same card as the grouped rows of the native forms.
  const card = [
    styles.card,
    { backgroundColor: colors.card, borderRadius: radiusScale(colors.radius).xl + 6 },
  ];
  const inputStyle = [styles.input, { color: colors.foreground }];
  return (
    <View
      style={[
        styles.page,
        {
          backgroundColor: colors.background,
          paddingTop: insets.top + 48,
          paddingBottom: insets.bottom,
        },
      ]}
    >
      <Text
        style={[
          styles.title,
          { color: colors.foreground },
          fontFamilyStyle(colors.headingFontFamily ?? colors.fontFamily),
        ]}
        accessibilityRole="header"
      >
        {appName ?? t("kumiko.native.signIn.title")}
      </Text>
      {sessionExpired ? (
        <Text
          style={[styles.notice, { color: colors.mutedForeground }]}
          testID="login-session-expired"
        >
          {t("kumiko.native.session-expired")}
        </Text>
      ) : null}
      {error === undefined ? null : (
        <Text
          style={[styles.error, { color: colors.destructive }]}
          testID="login-error"
          accessibilityRole="alert"
        >
          {error}
        </Text>
      )}
      <View style={card}>
        <TextInput
          testID="login-email"
          accessibilityLabel={t("kumiko.native.signIn.email")}
          placeholder={t("kumiko.native.signIn.email")}
          placeholderTextColor={colors.mutedForeground}
          style={inputStyle}
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          textContentType="username"
          autoComplete="email"
        />
        <HairlineRule inset={ROW_INSET} />
        <TextInput
          testID="login-password"
          accessibilityLabel={t("kumiko.native.signIn.password")}
          placeholder={t("kumiko.native.signIn.password")}
          placeholderTextColor={colors.mutedForeground}
          style={inputStyle}
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          textContentType="password"
          autoComplete="current-password"
          autoCapitalize="none"
          autoCorrect={false}
          onSubmitEditing={() => void submit()}
        />
      </View>
      <Pressable
        role="button"
        testID="login-submit"
        disabled={incomplete || busy}
        accessibilityState={{ disabled: incomplete || busy, busy }}
        onPress={() => void submit()}
        style={[
          styles.submit,
          { backgroundColor: colors.primary },
          (incomplete || busy) && styles.submitDim,
        ]}
      >
        {busy ? (
          <ActivityIndicator size="small" color={colors.primaryForeground} />
        ) : (
          <Text style={[styles.submitLabel, { color: colors.primaryForeground }]}>
            {t("kumiko.native.signIn.submit")}
          </Text>
        )}
      </Pressable>
    </View>
  );
}
