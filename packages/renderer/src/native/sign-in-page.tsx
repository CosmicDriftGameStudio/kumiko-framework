import { type ReactNode, useRef, useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocale, useTranslation } from "../index.ts";
import { NativeButton } from "./button.tsx";
import type { NativeSession } from "./native-session.ts";
import { fontFamilyStyle } from "./palette.ts";
import { signIn, signInMessageKey } from "./sign-in.ts";
import { useNativeTheme } from "./theme.tsx";

const styles = StyleSheet.create({
  page: { flex: 1, paddingHorizontal: 24, gap: 14 },
  title: { fontSize: 24, fontWeight: "700" },
  field: { gap: 4 },
  label: { fontSize: 13, fontWeight: "600" },
  input: {
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 12,
    fontSize: 16,
  },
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

  const inputStyle = [
    styles.input,
    {
      borderRadius: colors.radius,
      borderColor: colors.borderStrong,
      backgroundColor: colors.card,
      color: colors.foreground,
    },
  ];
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
      {appName === undefined ? null : (
        <Text
          style={[
            styles.title,
            { color: colors.foreground },
            fontFamilyStyle(colors.headingFontFamily ?? colors.fontFamily),
          ]}
          accessibilityRole="header"
        >
          {appName}
        </Text>
      )}
      <Text style={[styles.title, { color: colors.foreground }]} accessibilityRole="header">
        {t("kumiko.native.signIn.title")}
      </Text>
      {sessionExpired ? (
        <Text
          style={[styles.notice, { color: colors.mutedForeground }]}
          testID="login-session-expired"
        >
          {t("kumiko.native.session-expired")}
        </Text>
      ) : null}
      <View style={styles.field}>
        <Text style={[styles.label, { color: colors.mutedForeground }]}>
          {t("kumiko.native.signIn.email")}
        </Text>
        <TextInput
          testID="login-email"
          accessibilityLabel={t("kumiko.native.signIn.email")}
          style={inputStyle}
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          textContentType="username"
          autoComplete="email"
        />
      </View>
      <View style={styles.field}>
        <Text style={[styles.label, { color: colors.mutedForeground }]}>
          {t("kumiko.native.signIn.password")}
        </Text>
        <TextInput
          testID="login-password"
          accessibilityLabel={t("kumiko.native.signIn.password")}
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
      {error === undefined ? null : (
        <Text
          style={[styles.error, { color: colors.destructive }]}
          testID="login-error"
          accessibilityRole="alert"
        >
          {error}
        </Text>
      )}
      <NativeButton
        testId="login-submit"
        loading={busy}
        disabled={incomplete}
        width="full"
        onClick={() => void submit()}
      >
        {t("kumiko.native.signIn.submit")}
      </NativeButton>
    </View>
  );
}
