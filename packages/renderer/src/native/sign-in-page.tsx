import { type ReactNode, useRef, useState } from "react";
import { TextInput, View } from "react-native";
import { useLocale, useTranslation } from "../index.ts";
import { HairlineRule } from "./layout-helpers.tsx";
import type { NativeSession } from "./native-session.ts";
import { signIn, signInMessage, withTypedEmail } from "./sign-in.ts";
import { MfaCodePage, MfaSetupRequiredPage } from "./sign-in-mfa-pages.tsx";
import {
  ROW_INSET,
  SignInFrame,
  SubmitButton,
  signInStyles,
  useCardStyle,
} from "./sign-in-parts.tsx";
import { useNativeTheme } from "./theme.tsx";

type Step =
  | { readonly kind: "password" }
  | { readonly kind: "mfa-code"; readonly challengeToken: string }
  | { readonly kind: "mfa-setup" };

const PASSWORD_STEP: Step = { kind: "password" };

// The sign-in sits outside a NativeForm, so it uses the platform text input directly.
export function SignInPage({
  serverUrl,
  webUrl = serverUrl,
  appName,
  sessionExpired = false,
  onSignedIn,
}: {
  readonly serverUrl: string;
  /** Where "set up on the web" leads when the server demands a second factor the account lacks. Default: `serverUrl`. */
  readonly webUrl?: string;
  readonly appName?: string | undefined;
  /** The last session ended because the server refused its token, not because the user left. */
  readonly sessionExpired?: boolean;
  readonly onSignedIn: (session: NativeSession) => void;
}): ReactNode {
  const colors = useNativeTheme();
  const t = useTranslation();
  const locale = useLocale().locale();
  const card = useCardStyle();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [step, setStep] = useState<Step>(PASSWORD_STEP);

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
    submitting.current = false;
    setBusy(false);
    if (outcome.kind === "mfa-required" || outcome.kind === "mfa-setup-required") {
      // The password has done its job; keep it out of memory while the second step is open.
      setPassword("");
    }
    if (outcome.kind === "mfa-required") {
      setStep({ kind: "mfa-code", challengeToken: outcome.challengeToken });
    } else if (outcome.kind === "mfa-setup-required") {
      setStep({ kind: "mfa-setup" });
    } else {
      setError(signInMessage(outcome, t));
    }
  };

  const restart = (): void => {
    setPassword("");
    setStep(PASSWORD_STEP);
  };

  if (step.kind === "mfa-code") {
    return (
      <MfaCodePage
        serverUrl={serverUrl}
        challengeToken={step.challengeToken}
        onSignedIn={(session) => onSignedIn(withTypedEmail(session, email))}
        onRestart={restart}
      />
    );
  }
  if (step.kind === "mfa-setup")
    return <MfaSetupRequiredPage webUrl={webUrl} onRestart={restart} />;

  const inputStyle = [signInStyles.input, { color: colors.foreground }];
  return (
    <SignInFrame
      title={appName ?? t("kumiko.native.signIn.title")}
      notice={
        sessionExpired
          ? { testId: "login-session-expired", text: t("kumiko.native.session-expired") }
          : undefined
      }
      error={error}
    >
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
      <SubmitButton
        testId="login-submit"
        label={t("kumiko.native.signIn.submit")}
        disabled={incomplete}
        busy={busy}
        onPress={() => void submit()}
      />
    </SignInFrame>
  );
}
