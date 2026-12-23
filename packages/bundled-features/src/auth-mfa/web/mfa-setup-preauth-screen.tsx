// Pre-auth twin of the declarative auth-mfa-enable screen: a user blocked at login by MFA
// enforcement lands here without a session, so the identity comes from the preauthSetupToken and
// the calls are plain fetches; useSession and useDispatcher both assume a session.
//
// Session contract: confirm mints cookie+JWT, but this component does not refresh the session. The
// caller must do that in onSuccess, otherwise the app stays "unauthenticated" until a reload.

import { useOnKeyChange, usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { Stack, useToast } from "@cosmicdrift/kumiko-renderer/web";
import { type FormEvent, type ReactNode, useState } from "react";
import {
  ADDRESS_MARKER,
  AuthCard,
  AuthNotice,
  type IncompleteCodeFeedback,
  LOGIN_CODE_RESEND_WAIT_SECONDS,
  type LoginFailure,
  ResendCodeControl,
  textWithAddress,
  useIncompleteCodeFeedback,
  useSendWait,
} from "../../auth-email-password/web/index.ts";
import { MFA_CODE_LENGTH, type MfaFactor } from "./constants.ts";
import { MfaCancelAction } from "./mfa-cancel-action.tsx";
import {
  confirmMfaSetupPreauth,
  type MfaSetupPreauthStart,
  startMfaSetupPreauth,
} from "./mfa-client.ts";
import {
  fetchMfaOptions,
  type MfaEmailSetupPreauthStart,
  startMfaEmailSetupPreauth,
} from "./mfa-email-client.ts";

type SetupStep =
  | ({ readonly factor: "totp" } & MfaSetupPreauthStart)
  | ({ readonly factor: "email" } & MfaEmailSetupPreauthStart);

// After these a setup token can never succeed again; only a new start helps.
const SETUP_DEAD_REASONS: ReadonlySet<string> = new Set([
  "invalid_setup_token",
  "invalid_challenge_token",
  "email_code_expired",
]);

const ERROR_TEXT: Readonly<Record<string, string>> = {
  invalid_totp_code: "auth.mfa.errors.invalidCode",
  invalid_email_code: "auth.mfa.errors.invalidEmailCode",
  email_code_expired: "auth.mfa.errors.emailCodeExpired",
  mfa_no_email_address: "auth.mfa.errors.noEmailAddress",
  mfa_already_enabled: "auth.mfa.errors.mfaAlreadyEnabled",
  invalid_setup_token: "auth.mfa.errors.invalidSetupToken",
  invalid_challenge_token: "auth.mfa.errors.challengeExpired",
  too_many_attempts: "auth.mfa.errors.tooManyAttempts",
  rate_limited: "auth.errors.rateLimited",
};

export type MfaSetupPreauthScreenProps = {
  readonly preauthSetupToken: string;
  /** Account label for the otpauth:// URI (typically the email typed at
   *  login) — without a session there's no session.user.email to derive it from. */
  readonly accountLabel: string;
  readonly title?: string;
  readonly subtitle?: ReactNode;
  /** Fired once confirm succeeds; the caller owns the session refresh, see the top of the file. */
  readonly onSuccess?: (landingPath?: string) => void;
  readonly onCancel?: () => void;
  /** Where onCancel leads when it is not the sign-in. */
  readonly cancelLabel?: string;
};

function FactorChoice({
  factors,
  busy,
  onStart,
}: {
  readonly factors: readonly MfaFactor[];
  readonly busy: boolean;
  readonly onStart: (factor: MfaFactor) => void;
}): ReactNode {
  const t = useTranslation();
  const { Button, Text } = usePrimitives();
  const offersTotp = factors.includes("totp");
  const offersEmail = factors.includes("email");
  const bothOffered = offersTotp && offersEmail;
  const option = (factor: MfaFactor, label: string, hint: string) => (
    <Stack gap="sm">
      <Button
        variant={bothOffered ? "secondary" : "primary"}
        width="full"
        onClick={() => onStart(factor)}
        loading={busy}
        disabled={busy}
      >
        {label}
      </Button>
      {bothOffered && <Text variant="muted">{hint}</Text>}
    </Stack>
  );
  return (
    <Stack gap="md">
      {!bothOffered && (
        <Text variant="muted">
          {t(offersTotp ? "auth.mfa.setup.intro" : "auth.mfa.setup.emailIntro")}
        </Text>
      )}
      <Stack gap="md">
        {offersEmail &&
          option("email", t("auth.mfa.setup.chooseEmail"), t("auth.mfa.setup.chooseEmailHint"))}
        {offersTotp &&
          option(
            "totp",
            t(offersEmail ? "auth.mfa.setup.chooseApp" : "auth.mfa.setup.start"),
            t("auth.mfa.setup.chooseAppHint"),
          )}
      </Stack>
    </Stack>
  );
}

type CodeEntry = {
  readonly code: string;
  readonly onCode: (value: string) => void;
  readonly onComplete: (code: string) => void;
  readonly attempt: number;
  readonly busy: boolean;
  readonly hasError: boolean;
  readonly incompleteCode: IncompleteCodeFeedback;
};

function SetupCodeField({
  id,
  label,
  entry,
  locked = false,
}: {
  readonly id: string;
  readonly label: string;
  readonly entry: CodeEntry;
  readonly locked?: boolean;
}): ReactNode {
  const { Field, Input } = usePrimitives();
  const { issues } = entry.incompleteCode;
  return (
    <Field id={id} label={label} required issues={issues}>
      <Input
        // Remount after a failed attempt: the field was disabled during confirm and lost focus.
        key={entry.attempt}
        kind="code"
        length={MFA_CODE_LENGTH}
        id={id}
        name={id}
        value={entry.code}
        onChange={entry.onCode}
        onComplete={entry.onComplete}
        disabled={entry.busy || locked}
        hasError={entry.hasError || issues !== undefined}
        autoFocus={!locked}
      />
    </Field>
  );
}

function EmailCodeStep({
  maskedEmail,
  entry,
  secondsLeft,
  onResend,
}: {
  readonly maskedEmail: string;
  readonly entry: CodeEntry;
  readonly secondsLeft: number;
  readonly onResend: () => void;
}): ReactNode {
  const t = useTranslation();
  const { Button } = usePrimitives();
  const { busy } = entry;
  return (
    <Stack gap="md" testId="mfa-setup-preauth-email">
      <span className="text-sm text-muted-foreground break-words">
        {textWithAddress(t("auth.mfa.setup.emailSentTo", { email: ADDRESS_MARKER }), maskedEmail)}
      </span>
      <SetupCodeField
        id="mfa-setup-preauth-email-code"
        label={t("auth.mfa.verify.emailCode")}
        entry={entry}
      />
      <Button type="submit" variant="primary" width="full" loading={busy} disabled={busy}>
        {t("auth.mfa.setup.confirm")}
      </Button>
      <ResendCodeControl
        secondsLeft={secondsLeft}
        disabled={busy || secondsLeft > 0}
        onResend={onResend}
      />
    </Stack>
  );
}

function TotpSetupStep({
  setup,
  entry,
}: {
  readonly setup: MfaSetupPreauthStart;
  readonly entry: CodeEntry;
}): ReactNode {
  const t = useTranslation();
  const { Button, CopyButton, Field, Input, Section, SecretReveal } = usePrimitives();
  const [acknowledged, setAcknowledged] = useState(false);
  // For typing the key by hand, when the app cannot scan the QR code.
  const secret = new URLSearchParams(setup.otpauthUri.split("?")[1]).get("secret") ?? "";
  const recoveryCodes = setup.recoveryCodes.join("\n");
  return (
    <Section testId="mfa-setup-preauth-setup">
      <div className="flex flex-col items-center gap-2 text-center">
        <SecretReveal
          values={[
            {
              label: t("auth.mfa.enable.scanTitle"),
              value: setup.otpauthUri,
              qr: true,
              copyable: false,
              multiline: false,
            },
          ]}
          copyLabel={t("kumiko.secretMint.copy")}
          copiedLabel={t("kumiko.copy.copied")}
          testId="mfa-setup-preauth-qr"
        />
        <span className="text-xs text-muted-foreground">{t("auth.mfa.enable.manualEntry")}</span>
        <code className="inline-block break-all rounded bg-muted px-3 py-2 font-mono text-sm">
          {secret}
        </code>
        <CopyButton
          text={secret}
          label={t("auth.mfa.enable.copyKey")}
          copiedLabel={t("kumiko.copy.copied")}
          variant="secondary"
          testId="mfa-setup-preauth-copy-key"
        />
      </div>

      <Stack gap="sm">
        <span className="text-sm font-semibold">{t("auth.mfa.enable.recoveryTitle")}</span>
        <span className="text-xs text-muted-foreground">{t("auth.mfa.enable.recoveryHint")}</span>
        <code className="block whitespace-pre-wrap break-all rounded bg-muted px-3 py-2 font-mono text-sm">
          {recoveryCodes}
        </code>
        <CopyButton
          text={recoveryCodes}
          label={t("auth.mfa.enable.copyRecoveryCodes")}
          copiedLabel={t("kumiko.copy.copied")}
          variant="secondary"
          testId="mfa-setup-preauth-copy-recovery"
        />
        <Field id="mfa-setup-preauth-ack" label={t("auth.mfa.enable.acknowledge")}>
          <Input
            kind="boolean"
            id="mfa-setup-preauth-ack"
            name="mfa-setup-preauth-ack"
            value={acknowledged}
            onChange={setAcknowledged}
          />
        </Field>
      </Stack>

      <SetupCodeField
        id="mfa-setup-preauth-code"
        label={t("auth.mfa.enable.code")}
        entry={entry}
        locked={!acknowledged}
      />

      <div className="flex justify-end">
        <Button
          type="submit"
          variant="primary"
          loading={entry.busy}
          disabled={entry.busy || !acknowledged}
        >
          {t("auth.mfa.setup.confirm")}
        </Button>
      </div>
    </Section>
  );
}

export function MfaSetupPreauthScreen({
  preauthSetupToken,
  accountLabel,
  title,
  subtitle,
  onSuccess,
  onCancel,
  cancelLabel,
}: MfaSetupPreauthScreenProps): ReactNode {
  const t = useTranslation();
  const { Form } = usePrimitives();
  const { toast } = useToast();
  // null while the user still chooses the factor.
  const [step, setStep] = useState<SetupStep | null>(null);
  const [code, setCode] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<LoginFailure | null>(null);
  const incompleteCode = useIncompleteCodeFeedback("auth.mfa.errors.codeIncomplete");
  const sendWait = useSendWait();
  // The server decides which factors it offers; null until its answer arrives.
  const [factors, setFactors] = useState<readonly MfaFactor[] | null>(null);
  useOnKeyChange(preauthSetupToken, () => {
    void fetchMfaOptions().then((res) => {
      setFactors(res.kind === "success" ? res.data.factors : ["totp"]);
    });
  });

  const run = async (action: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch {
      setError({ reason: "setup_failed" });
    } finally {
      setBusy(false);
    }
  };

  const startEmail = async (): Promise<void> => {
    const res = await startMfaEmailSetupPreauth(preauthSetupToken);
    if (res.kind === "failure") return setError(res.error);
    setStep({ factor: "email", ...res.data });
    sendWait.start(LOGIN_CODE_RESEND_WAIT_SECONDS);
    setCode("");
  };

  const startTotp = async (): Promise<void> => {
    const res = await startMfaSetupPreauth(preauthSetupToken, accountLabel);
    if (res.kind === "failure") return setError(res.error);
    setStep({ factor: "totp", ...res.data });
    setCode("");
  };

  const start = (factor: MfaFactor): void => void run(factor === "email" ? startEmail : startTotp);

  const confirm = async (submittedCode: string): Promise<void> => {
    if (!step || busy) return;
    await run(async () => {
      const res = await confirmMfaSetupPreauth(step.setupToken, submittedCode);
      if (res.kind === "success") {
        if (step.factor === "email") toast({ title: t("auth.mfa.setup.emailDone"), variant: "ok" });
        onSuccess?.(res.data.landingPath);
        return;
      }
      setError(res.error);
      // Back to the choice: a reload would lose the preauthSetupToken.
      if (SETUP_DEAD_REASONS.has(res.error.reason)) setStep(null);
      setCode("");
      setAttempt((n) => n + 1);
    });
  };

  const onSubmit = (e?: FormEvent): void => {
    e?.preventDefault();
    if (code.length !== MFA_CODE_LENGTH) {
      incompleteCode.report();
      return;
    }
    void confirm(code);
  };

  const entry: CodeEntry = {
    code,
    onCode: (next) => {
      incompleteCode.clear();
      setCode(next);
    },
    onComplete: (next) => void confirm(next),
    attempt,
    busy,
    hasError: error !== null,
    incompleteCode,
  };

  return (
    <AuthCard
      title={title ?? t("auth.mfa.setup.title")}
      // The default line says "choose how you get it", which only fits the choice.
      subtitle={subtitle ?? (step === null ? t("auth.mfa.setup.subtitle") : undefined)}
    >
      {error !== null && (
        <AuthNotice tone="error">
          {error.reason === "too_many_attempts" && error.retryAfterSeconds !== undefined
            ? t("auth.mfa.errors.tooManyAttemptsWithSeconds", { seconds: error.retryAfterSeconds })
            : t(ERROR_TEXT[error.reason] ?? "auth.mfa.errors.setupFailed")}
        </AuthNotice>
      )}

      {factors !== null && step === null && (
        <FactorChoice factors={factors} busy={busy} onStart={start} />
      )}

      {step !== null && (
        <Form onSubmit={onSubmit} focusFirstErrorKey={incompleteCode.focusKey}>
          {step.factor === "email" ? (
            <EmailCodeStep
              maskedEmail={step.maskedEmail}
              entry={entry}
              secondsLeft={sendWait.secondsLeft}
              onResend={() => start("email")}
            />
          ) : (
            <TotpSetupStep setup={step} entry={entry} />
          )}
        </Form>
      )}

      <MfaCancelAction onCancel={onCancel} label={cancelLabel} disabled={busy} />
    </AuthCard>
  );
}
