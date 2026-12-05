import { NativeButton, useNativeTheme } from "@cosmicdrift/kumiko-renderer/native";
import { type ReactNode, useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { signIn } from "./login.ts";
import { loginMessage } from "./login-logic.ts";

const SUBMIT_LABEL = "Anmelden";

const styles = StyleSheet.create({
  page: { flex: 1, paddingHorizontal: 24, gap: 14 },
  title: { fontSize: 24, fontWeight: "700" },
  field: { gap: 4 },
  label: { fontSize: 13, fontWeight: "600" },
  input: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 12,
    paddingVertical: 12,
    fontSize: 16,
  },
  error: { fontSize: 14, lineHeight: 20 },
});

// There is no native Input primitive yet, so the sign-in uses the platform text input directly.
export function LoginPage({ serverUrl }: { readonly serverUrl: string }): ReactNode {
  const colors = useNativeTheme();
  const insets = useSafeAreaInsets();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  const submit = async (): Promise<void> => {
    setBusy(true);
    setError(undefined);
    const outcome = await signIn(serverUrl, email, password);
    if (outcome.kind !== "signed-in") {
      setError(loginMessage(outcome));
      setBusy(false);
    }
  };

  const inputStyle = [
    styles.input,
    { borderColor: colors.borderStrong, backgroundColor: colors.card, color: colors.foreground },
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
      <Text style={[styles.title, { color: colors.foreground }]} accessibilityRole="header">
        {SUBMIT_LABEL}
      </Text>
      <View style={styles.field}>
        <Text style={[styles.label, { color: colors.mutedForeground }]}>E-Mail</Text>
        <TextInput
          testID="login-email"
          accessibilityLabel="E-Mail"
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
        <Text style={[styles.label, { color: colors.mutedForeground }]}>Passwort</Text>
        <TextInput
          testID="login-password"
          accessibilityLabel="Passwort"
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
        disabled={email.trim() === "" || password === ""}
        width="full"
        onClick={() => void submit()}
      >
        {SUBMIT_LABEL}
      </NativeButton>
    </View>
  );
}
