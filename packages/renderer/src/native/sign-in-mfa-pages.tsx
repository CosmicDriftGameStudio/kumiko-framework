import { type ReactNode, useRef, useState } from "react";
import { Linking, TextInput, View } from "react-native";
import { useLocale, useTranslation } from "../index.ts";
import { type MfaVerifyOutcome, mfaVerifyMessage, verifyMfaCode } from "./mfa-sign-in.ts";
import type { NativeSession } from "./native-session.ts";
import {
  LinkButton,
  SignInFrame,
  SubmitButton,
  signInStyles,
  useCardStyle,
} from "./sign-in-parts.tsx";
import { useNativeTheme } from "./theme.tsx";

/** Second step of the login: a code from the authenticator app, or a recovery code. */
export function MfaCodePage({
  serverUrl,
  challengeToken,
  onSignedIn,
  onRestart,
}: {
  readonly serverUrl: string;
  readonly challengeToken: string;
  readonly onSignedIn: (session: NativeSession) => void;
  /** Back to the password step, e.g. when the challenge ran out. */
  readonly onRestart: () => void;
}): ReactNode {
  const colors = useNativeTheme();
  const t = useTranslation();
  const locale = useLocale().locale();
  const card = useCardStyle();
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<
    Exclude<MfaVerifyOutcome, { kind: "signed-in" }> | undefined
  >(undefined);
  // A ref, because the keyboard's return key can fire twice before `busy` re-renders.
  const submitting = useRef(false);
  const incomplete = code.trim() === "";

  const submit = async (): Promise<void> => {
    if (submitting.current || incomplete) return;
    submitting.current = true;
    setBusy(true);
    setFailure(undefined);
    const outcome = await verifyMfaCode({ serverUrl, challengeToken, code, locale });
    if (outcome.kind === "signed-in") {
      onSignedIn(outcome.session);
      return;
    }
    setFailure(outcome);
    submitting.current = false;
    setBusy(false);
  };

  return (
    <SignInFrame
      title={t(recovery ? "kumiko.native.mfa.recoveryTitle" : "kumiko.native.mfa.title")}
      notice={{
        testId: "mfa-hint",
        text: t(recovery ? "kumiko.native.mfa.recoveryHint" : "kumiko.native.mfa.hint"),
      }}
      error={failure === undefined ? undefined : mfaVerifyMessage(failure, t)}
    >
      <View style={card}>
        <TextInput
          testID="mfa-code"
          accessibilityLabel={t(
            recovery ? "kumiko.native.mfa.recoveryCode" : "kumiko.native.mfa.code",
          )}
          placeholder={t(recovery ? "kumiko.native.mfa.recoveryCode" : "kumiko.native.mfa.code")}
          placeholderTextColor={colors.mutedForeground}
          style={[signInStyles.input, { color: colors.foreground }]}
          value={code}
          onChangeText={setCode}
          keyboardType={recovery ? "default" : "number-pad"}
          // iOS offers the code from the authenticator or the messages as a suggestion above the keyboard.
          textContentType="oneTimeCode"
          autoComplete="one-time-code"
          autoCapitalize="none"
          autoCorrect={false}
          onSubmitEditing={() => void submit()}
        />
      </View>
      <SubmitButton
        testId="mfa-submit"
        label={t("kumiko.native.mfa.submit")}
        disabled={incomplete}
        busy={busy}
        onPress={() => void submit()}
      />
      <LinkButton
        testId="mfa-toggle-recovery"
        label={t(recovery ? "kumiko.native.mfa.useAuthenticator" : "kumiko.native.mfa.useRecovery")}
        onPress={() => {
          setRecovery(!recovery);
          setCode("");
          setFailure(undefined);
        }}
      />
      <LinkButton testId="mfa-restart" label={t("kumiko.native.mfa.back")} onPress={onRestart} />
    </SignInFrame>
  );
}

/** The server demands a second factor the account lacks; setting it up happens on the web, not here. */
export function MfaSetupRequiredPage({
  webUrl,
  onRestart,
}: {
  readonly webUrl: string;
  readonly onRestart: () => void;
}): ReactNode {
  const t = useTranslation();
  return (
    <SignInFrame
      title={t("kumiko.native.mfa.setupTitle")}
      notice={{ testId: "mfa-setup-hint", text: t("kumiko.native.mfa.setupHint") }}
      error={undefined}
    >
      <SubmitButton
        testId="mfa-setup-web"
        label={t("kumiko.native.mfa.setupOnWeb")}
        disabled={false}
        busy={false}
        onPress={() => {
          Linking.openURL(webUrl).catch(() => {});
        }}
      />
      <LinkButton
        testId="mfa-setup-retry"
        label={t("kumiko.native.mfa.signInAgain")}
        onPress={onRestart}
      />
    </SignInFrame>
  );
}
