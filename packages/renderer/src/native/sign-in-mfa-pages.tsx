import { type ReactNode, useEffect, useRef, useState } from "react";
import { Linking } from "react-native";
import { useLocale, useTranslation } from "../index.ts";
import { deviceUserAgentHeader } from "./device-user-agent.ts";
import {
  type MfaChallengeInfo,
  type MfaVerifyFailure,
  mfaVerifyMessage,
  readMfaChallengeInfo,
  resendMfaEmailCode,
  verifyMfaCode,
} from "./mfa-sign-in.ts";
import type { NativeSession } from "./native-session.ts";
import {
  LinkButton,
  SignInFields,
  SignInFrame,
  SignInTextField,
  SubmitButton,
} from "./sign-in-parts.tsx";

/** Second step of the login: a mailed code, a code from the authenticator app, or a recovery code. */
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
  const t = useTranslation();
  const locale = useLocale().locale();
  const [code, setCode] = useState("");
  const [recoveryChosen, setRecovery] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<MfaVerifyFailure | undefined>(undefined);
  // A ref, because the keyboard's return key can fire twice before `busy` re-renders.
  const submitting = useRef(false);
  const incomplete = code.trim() === "";

  // Every resend replaces the challenge token.
  const [challenge, setChallenge] = useState(challengeToken);
  const [info, setInfo] = useState<MfaChallengeInfo | undefined>(undefined);
  const [resent, setResent] = useState(false);
  const mailed = info?.method === "email";
  // The method can arrive after the switch; an e-mail factor has no recovery codes.
  const recovery = recoveryChosen && !mailed;
  useEffect(() => {
    let current = true;
    void readMfaChallengeInfo({ serverUrl, challengeToken, locale }).then((read) => {
      if (current) setInfo(read);
    });
    return () => {
      current = false;
    };
  }, [serverUrl, challengeToken, locale]);

  const resend = async (): Promise<void> => {
    if (submitting.current) return;
    submitting.current = true;
    setFailure(undefined);
    setResent(false);
    const outcome = await resendMfaEmailCode({ serverUrl, challengeToken: challenge, locale });
    submitting.current = false;
    if (outcome.kind !== "sent") {
      setFailure(outcome);
      return;
    }
    setChallenge(outcome.challengeToken);
    setInfo({ method: "email", maskedEmail: outcome.maskedEmail });
    setCode("");
    setResent(true);
  };

  const hint = (): string => {
    if (recovery) return t("kumiko.native.mfa.recoveryHint");
    if (info?.method === "email") {
      return t("kumiko.native.mfa.emailHint", { email: info.maskedEmail });
    }
    return t(info === undefined ? "kumiko.native.mfa.hint" : "kumiko.native.mfa.totpHint");
  };

  const submit = async (): Promise<void> => {
    if (submitting.current || incomplete) return;
    submitting.current = true;
    setBusy(true);
    setFailure(undefined);
    setResent(false);
    const outcome = await verifyMfaCode({
      serverUrl,
      challengeToken: challenge,
      code,
      locale,
      headers: deviceUserAgentHeader(),
    });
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
        text: resent ? `${hint()} ${t("kumiko.native.mfa.resent")}` : hint(),
      }}
      back={{ testId: "mfa-restart", label: t("kumiko.native.mfa.back"), onPress: onRestart }}
      error={failure === undefined ? undefined : mfaVerifyMessage(failure, t)}
    >
      <SignInFields>
        <SignInTextField
          testID="mfa-code"
          label={t(recovery ? "kumiko.native.mfa.recoveryCode" : "kumiko.native.mfa.code")}
          value={code}
          onChangeText={setCode}
          invalid={failure?.kind === "wrong-code"}
          keyboardType={recovery ? "default" : "number-pad"}
          // iOS offers the code from the authenticator or the messages as a suggestion above the keyboard.
          textContentType="oneTimeCode"
          autoComplete="one-time-code"
          autoCapitalize="none"
          autoCorrect={false}
          onSubmitEditing={() => void submit()}
        />
      </SignInFields>
      <SubmitButton
        testId="mfa-submit"
        label={t("kumiko.native.mfa.submit")}
        disabled={incomplete}
        busy={busy}
        onPress={() => void submit()}
      />
      {mailed ? (
        <LinkButton
          testId="mfa-resend"
          label={t("kumiko.native.mfa.resend")}
          onPress={() => void resend()}
        />
      ) : (
        <LinkButton
          testId="mfa-toggle-recovery"
          label={t(
            recovery ? "kumiko.native.mfa.useAuthenticator" : "kumiko.native.mfa.useRecovery",
          )}
          onPress={() => {
            setRecovery(!recovery);
            setCode("");
            setFailure(undefined);
          }}
        />
      )}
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
      back={{
        testId: "mfa-setup-retry",
        label: t("kumiko.native.mfa.signInAgain"),
        onPress: onRestart,
      }}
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
    </SignInFrame>
  );
}
