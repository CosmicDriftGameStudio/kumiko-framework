// Login challenge step, rendered when LoginScreen's onMfaChallenge fires
// (/auth/login returned mfaRequired). It follows login-screen.tsx:
// useState plus a direct fetch call, without a dispatcher because no JWT
// exists yet. After success, it calls session.refresh() instead of a hard
// reload so the caller (typically wizard state in the app root) can render
// immediately when status:"authenticated" arrives.

import {
  useOnKeyChange,
  usePrimitives,
  useSubmit,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { type FormEvent, type ReactNode, useState } from "react";
import {
  ADDRESS_MARKER,
  AuthCard,
  AuthNotice,
  textWithAddress,
  useIncompleteCodeFeedback,
  useSession,
} from "../../auth-email-password/web/index.ts";
import { MFA_CODE_LENGTH } from "./constants.ts";
import { MfaCancelAction } from "./mfa-cancel-action.tsx";
import { verifyMfaChallenge } from "./mfa-client.ts";
import { MfaCodeOrRecoveryField } from "./mfa-code-or-recovery-field.tsx";
import {
  fetchMfaChallengeInfo,
  type MfaChallengeInfo,
  resendMfaEmailCode,
} from "./mfa-email-client.ts";

export type MfaVerifyScreenProps = {
  readonly challengeToken: string;
  readonly title?: string;
  readonly subtitle?: ReactNode;
  readonly submitLabel?: string;
  /** Called after the server confirms the code and the session state has
   *  refreshed. Optional — apps that swap this screen back out purely on
   *  session.status changing to "authenticated" don't need it. */
  readonly onSuccess?: (landingPath?: string) => void;
  // Some failures (challenge_expired, too_many_attempts) have no retry path —
  // the challengeToken is dead. Without this, the host has no way back to
  // login short of a full page reload. Optional: apps that always mount
  // this screen fresh per challenge can omit it.
  readonly onCancel?: () => void;
  /** Where onCancel leads when it is not the sign-in. */
  readonly cancelLabel?: string;
};

const ERROR_TEXT: Readonly<Record<string, string>> = {
  invalid_totp_code: "auth.mfa.errors.invalidCode",
  invalid_recovery_code: "auth.mfa.errors.invalidCode",
  invalid_code: "auth.mfa.errors.invalidCode",
  invalid_email_code: "auth.mfa.errors.invalidEmailCode",
  email_code_expired: "auth.mfa.errors.emailCodeExpired",
  resend_too_soon: "auth.mfa.errors.resendTooSoon",
  challenge_expired: "auth.mfa.errors.challengeExpired",
  invalid_challenge_token: "auth.mfa.errors.challengeExpired",
  too_many_attempts: "auth.mfa.errors.tooManyAttempts",
  rate_limited: "auth.errors.rateLimited",
};

export function MfaVerifyScreen({
  challengeToken: initialChallengeToken,
  title,
  subtitle,
  submitLabel,
  onSuccess,
  onCancel,
  cancelLabel,
}: MfaVerifyScreenProps): ReactNode {
  const t = useTranslation();
  const { Form, Button } = usePrimitives();
  const session = useSession();
  // Every resend replaces the challenge token.
  const [challengeToken, setChallengeToken] = useState(initialChallengeToken);
  const [info, setInfo] = useState<MfaChallengeInfo | null>(null);
  const [resent, setResent] = useState(false);
  const [isRecovery, setIsRecovery] = useState(false);
  const [code, setCode] = useState("");
  const [attempt, setAttempt] = useState(0);
  const verification = useSubmit<string>("mfa_verify_failed");
  const resendRequest = useSubmit<string>("mfa_verify_failed");
  const { submitting } = verification;
  const resending = resendRequest.submitting;
  const error = verification.error ?? resendRequest.error;
  const clearError = (): void => {
    verification.setError(null);
    resendRequest.setError(null);
  };
  const incompleteCode = useIncompleteCodeFeedback("auth.mfa.errors.codeIncomplete");

  useOnKeyChange(initialChallengeToken, (token) => {
    void fetchMfaChallengeInfo(token).then((res) => {
      setInfo(res.kind === "success" ? res.data : { method: "totp" });
    });
  });

  const resend = (): Promise<void> => {
    clearError();
    return resendRequest.submit(async () => {
      const res = await resendMfaEmailCode(challengeToken);
      setResent(res.kind === "success");
      if (res.kind === "failure") return res.error.reason;
      setChallengeToken(res.data.challengeToken);
      setInfo({ method: "email", maskedEmail: res.data.maskedEmail });
      setCode("");
      return null;
    });
  };

  const doSubmit = async (submittedCode: string): Promise<void> => {
    if (submitting) return;
    clearError();
    let verified = false;
    await verification.submit(async () => {
      const res = await verifyMfaChallenge(challengeToken, submittedCode);
      if (res.kind === "success") {
        await session.refresh();
        verified = true;
        onSuccess?.(res.data.landingPath);
        return null;
      }
      if (!isRecovery) setCode("");
      return res.error.reason;
    });
    // Remount: the input was disabled during submit and lost focus.
    if (!verified) setAttempt((n) => n + 1);
  };

  const switchRecovery = (useRecovery: boolean): void => {
    setIsRecovery(useRecovery);
    setCode("");
    clearError();
    incompleteCode.clear();
  };

  const onSubmit = (e?: FormEvent): void => {
    e?.preventDefault();
    if (!isRecovery && code.length !== MFA_CODE_LENGTH) {
      incompleteCode.report();
      return;
    }
    void doSubmit(code);
  };

  const cardTitle = title ?? t("auth.mfa.verify.title");
  if (info === null) {
    return (
      <AuthCard title={cardTitle} subtitle={subtitle}>
        {null}
      </AuthCard>
    );
  }

  const isEmail = info.method === "email";
  const defaultSubtitle = isEmail
    ? textWithAddress(
        t("auth.mfa.verify.emailSubtitle", { email: ADDRESS_MARKER }),
        info.maskedEmail,
      )
    : t(isRecovery ? "auth.mfa.verify.recoverySubtitle" : "auth.mfa.verify.subtitle");
  const fieldId = isRecovery ? "mfa-verify-recovery-code" : "mfa-verify-code";
  return (
    <AuthCard title={cardTitle} subtitle={subtitle ?? defaultSubtitle}>
      <Form onSubmit={onSubmit} focusFirstErrorKey={incompleteCode.focusKey}>
        <MfaCodeOrRecoveryField
          id={fieldId}
          codeLabel={t(isEmail ? "auth.mfa.verify.emailCode" : "auth.mfa.verify.code")}
          code={code}
          onCodeChange={(next) => {
            incompleteCode.clear();
            setCode(next);
          }}
          issues={incompleteCode.issues}
          useRecovery={isRecovery}
          onUseRecoveryChange={switchRecovery}
          hideRecoveryToggle
          disabled={submitting}
          required
          hasError={error !== null || incompleteCode.issues !== undefined}
          inputKey={`${fieldId}-${attempt}`}
          onComplete={(next) => void doSubmit(next)}
        />
        {error !== null && (
          <AuthNotice tone="error">
            {t(ERROR_TEXT[error] ?? "auth.mfa.errors.verifyFailed")}
          </AuthNotice>
        )}
        {isEmail && resent && error === null && (
          <AuthNotice tone="success">{t("auth.mfa.verify.resent")}</AuthNotice>
        )}
        <Button type="submit" loading={submitting} disabled={submitting}>
          {submitting
            ? t("auth.mfa.verify.submitting")
            : (submitLabel ?? t("auth.mfa.verify.submit"))}
        </Button>
        {!isEmail && (
          <Button
            type="button"
            variant="link"
            disabled={submitting}
            onClick={() => switchRecovery(!isRecovery)}
          >
            {t(
              isRecovery
                ? "auth.mfa.verify.useAuthenticatorCode"
                : "auth.mfa.verify.useRecoveryCode",
            )}
          </Button>
        )}
        {isEmail && (
          <Button
            type="button"
            variant="secondary"
            onClick={() => void resend()}
            loading={resending}
            disabled={submitting || resending}
          >
            {t("auth.mfa.verify.resend")}
          </Button>
        )}
        <MfaCancelAction onCancel={onCancel} label={cancelLabel} disabled={submitting} />
      </Form>
    </AuthCard>
  );
}
