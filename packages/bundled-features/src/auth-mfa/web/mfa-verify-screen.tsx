// Login challenge step, rendered when LoginScreen's onMfaChallenge fires
// (/auth/login returned mfaRequired). It follows login-screen.tsx:
// useState plus a direct fetch call, without a dispatcher because no JWT
// exists yet. After success, it calls session.refresh() instead of a hard
// reload so the caller (typically wizard state in the app root) can render
// immediately when status:"authenticated" arrives.

import { useOnKeyChange, usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { type FormEvent, type ReactNode, useState } from "react";
import {
  AuthCard,
  useIncompleteCodeFeedback,
  useSession,
} from "../../auth-email-password/web/index.ts";
import { MFA_CODE_LENGTH } from "./constants.ts";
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
};

type CodeEntryMode = "authenticator" | "recovery";

function reasonToKey(reason: string): string {
  switch (reason) {
    case "invalid_totp_code":
    case "invalid_recovery_code":
    case "invalid_code":
      return "auth.mfa.errors.invalidCode";
    case "invalid_email_code":
      return "auth.mfa.errors.invalidEmailCode";
    case "email_code_expired":
      return "auth.mfa.errors.emailCodeExpired";
    case "resend_too_soon":
      return "auth.mfa.errors.resendTooSoon";
    case "challenge_expired":
    case "invalid_challenge_token":
      return "auth.mfa.errors.challengeExpired";
    case "too_many_attempts":
      return "auth.mfa.errors.tooManyAttempts";
    case "rate_limited":
      return "auth.errors.rateLimited";
    default:
      return "auth.mfa.errors.verifyFailed";
  }
}

type Translate = ReturnType<typeof useTranslation>;

function defaultVerifySubtitle(
  t: Translate,
  maskedEmail: string | null,
  isRecovery: boolean,
): string {
  if (maskedEmail !== null) return t("auth.mfa.verify.emailSubtitle", { email: maskedEmail });
  return isRecovery ? t("auth.mfa.verify.recoverySubtitle") : t("auth.mfa.verify.subtitle");
}

// The challenge token is replaced by every resend, so it lives with the mailed-code state.
function useEmailChallenge(initialChallengeToken: string): {
  readonly challengeToken: string;
  readonly info: MfaChallengeInfo | null;
  readonly resending: boolean;
  readonly resent: boolean;
  readonly resend: () => Promise<{ readonly failureReason: string | null }>;
} {
  const [challengeToken, setChallengeToken] = useState(initialChallengeToken);
  const [info, setInfo] = useState<MfaChallengeInfo | null>(null);
  const [resending, setResending] = useState(false);
  const [resent, setResent] = useState(false);

  useOnKeyChange(initialChallengeToken, (token) => {
    void fetchMfaChallengeInfo(token).then((res) => {
      setInfo(res.kind === "success" ? res.data : { method: "totp" });
    });
  });

  const resend = async (): Promise<{ readonly failureReason: string | null }> => {
    if (resending) return { failureReason: null };
    setResending(true);
    const res = await resendMfaEmailCode(challengeToken);
    setResending(false);
    if (res.kind === "success") {
      setChallengeToken(res.data.challengeToken);
      setInfo({ method: "email", maskedEmail: res.data.maskedEmail });
      setResent(true);
      return { failureReason: null };
    }
    setResent(false);
    return { failureReason: res.error.reason };
  };

  return { challengeToken, info, resending, resent, resend };
}

function EmailResendControls({
  showResent,
  resending,
  disabled,
  onResend,
}: {
  readonly showResent: boolean;
  readonly resending: boolean;
  readonly disabled: boolean;
  readonly onResend: () => void;
}): ReactNode {
  const t = useTranslation();
  const { Button, Banner } = usePrimitives();
  return (
    <>
      {showResent ? <Banner variant="info">{t("auth.mfa.verify.resent")}</Banner> : null}
      <Button
        type="button"
        variant="secondary"
        onClick={onResend}
        loading={resending}
        disabled={disabled || resending}
      >
        {t("auth.mfa.verify.resend")}
      </Button>
    </>
  );
}

function VerifyActions({
  submitting,
  submitLabel,
  onCancel,
}: {
  readonly submitting: boolean;
  readonly submitLabel: string | undefined;
  readonly onCancel: (() => void) | undefined;
}): ReactNode {
  const t = useTranslation();
  const { Button } = usePrimitives();
  return (
    <>
      <Button type="submit" loading={submitting} disabled={submitting}>
        {submitting
          ? t("auth.mfa.verify.submitting")
          : (submitLabel ?? t("auth.mfa.verify.submit"))}
      </Button>
      {onCancel ? (
        <Button type="button" variant="secondary" onClick={onCancel} disabled={submitting}>
          {t("auth.mfa.verify.backToLogin")}
        </Button>
      ) : null}
    </>
  );
}

export function MfaVerifyScreen({
  challengeToken: initialChallengeToken,
  title,
  subtitle,
  submitLabel,
  onSuccess,
  onCancel,
}: MfaVerifyScreenProps): ReactNode {
  const t = useTranslation();
  const { Form, Banner } = usePrimitives();
  const session = useSession();
  const { challengeToken, info, resending, resent, resend } =
    useEmailChallenge(initialChallengeToken);
  const [mode, setMode] = useState<CodeEntryMode>("authenticator");
  const [code, setCode] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const incompleteCode = useIncompleteCodeFeedback("auth.mfa.errors.codeIncomplete");

  const maskedEmail = info?.method === "email" ? info.maskedEmail : null;

  const onResend = async (): Promise<void> => {
    setError(null);
    const { failureReason } = await resend();
    if (failureReason === null) {
      setCode("");
      return;
    }
    setError(failureReason);
  };

  const doSubmit = async (submittedCode: string): Promise<void> => {
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    const res = await verifyMfaChallenge(challengeToken, submittedCode);
    if (res.kind === "success") {
      await session.refresh();
      setSubmitting(false);
      onSuccess?.(res.data.landingPath);
      return;
    }
    setSubmitting(false);
    setError(res.error.reason);
    // Remount: the input was disabled during submit and lost focus.
    setAttempt((n) => n + 1);
    if (mode === "authenticator") setCode("");
  };

  const onSubmit = (e?: FormEvent): void => {
    e?.preventDefault();
    if (mode === "authenticator" && code.length !== MFA_CODE_LENGTH) {
      incompleteCode.report();
      return;
    }
    void doSubmit(code);
  };

  const isRecovery = mode === "recovery";
  const isEmail = maskedEmail !== null;
  const fieldId = isRecovery ? "mfa-verify-recovery-code" : "mfa-verify-code";
  const cardTitle = title ?? t("auth.mfa.verify.title");

  if (info === null) {
    return (
      <AuthCard title={cardTitle} subtitle={subtitle}>
        {null}
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title={cardTitle}
      subtitle={subtitle ?? defaultVerifySubtitle(t, maskedEmail, isRecovery)}
    >
      <Form onSubmit={onSubmit} focusFirstErrorKey={incompleteCode.focusKey}>
        <MfaCodeOrRecoveryField
          id={fieldId}
          codeLabel={isEmail ? t("auth.mfa.verify.emailCode") : t("auth.mfa.verify.code")}
          code={code}
          onCodeChange={(next) => {
            incompleteCode.clear();
            setCode(next);
          }}
          issues={incompleteCode.issues}
          useRecovery={isRecovery}
          onUseRecoveryChange={(useRecovery) => {
            setMode(useRecovery ? "recovery" : "authenticator");
            setError(null);
            incompleteCode.clear();
          }}
          hideRecoveryToggle={isEmail}
          disabled={submitting}
          required
          hasError={error !== null || incompleteCode.issues !== undefined}
          inputKey={`${mode}-${attempt}`}
          onComplete={(next) => void doSubmit(next)}
        />
        {error !== null ? <Banner variant="error">{t(reasonToKey(error))}</Banner> : null}
        {isEmail ? (
          <EmailResendControls
            showResent={resent && error === null}
            resending={resending}
            disabled={submitting}
            onResend={() => void onResend()}
          />
        ) : null}
        <VerifyActions submitting={submitting} submitLabel={submitLabel} onCancel={onCancel} />
      </Form>
    </AuthCard>
  );
}
