// Pre-auth twin of the declarative auth-mfa-enable secretMint screen: a user
// blocked at login by MFA enforcement and not yet enrolled lands here
// straight out of the login flow — there is no session yet. Identity comes
// entirely from the preauthSetupToken login()'s mfa-setup-required result
// carries (see auth-client.ts's LoginResult). Calls startMfaSetupPreauth/confirmMfa-
// SetupPreauth directly via fetch (mfa-client.ts) — no useSession(), no
// useDispatcher(), both assume a real session that doesn't exist here.
//
// Session contract: a successful confirm mints cookie+JWT server-side, but
// THIS component does not refresh the session itself (unlike MfaVerify-
// Screen, which calls session.refresh() internally). onSuccess fires right
// after confirm — the caller (e.g. auth-gate's LoginRoute, which already
// has useSession() in scope) must call refresh() there, otherwise the app
// stays "unauthenticated" until the next reload.

import { useOnKeyChange, usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { Stack, useToast } from "@cosmicdrift/kumiko-renderer/web";
import { type FormEvent, type ReactNode, useState } from "react";
import {
  ADDRESS_MARKER,
  AuthCard,
  AuthNotice,
  type IncompleteCodeFeedback,
  LOGIN_CODE_RESEND_WAIT_SECONDS,
  ResendCodeControl,
  textWithAddress,
  useIncompleteCodeFeedback,
  useSendWait,
} from "../../auth-email-password/web/index.ts";
import { MFA_CODE_LENGTH, type MfaFactor } from "./constants.ts";
import { MfaCancelAction } from "./mfa-cancel-action.tsx";
import { confirmMfaSetupPreauth, startMfaSetupPreauth } from "./mfa-client.ts";
import {
  fetchMfaOptions,
  type MfaEmailSetupPreauthStart,
  startMfaEmailSetupPreauth,
} from "./mfa-email-client.ts";

type SetupState = {
  readonly setupToken: string;
  readonly secretParam: string;
  readonly recoveryCodes: readonly string[];
  readonly otpauthUri: string;
};

// otpauth:// URIs put the secret in the query string — extract it for the
// manual-entry fallback (authenticator apps without a camera / desktop use).
function extractSecret(otpauthUri: string): string {
  const query = otpauthUri.split("?")[1] ?? "";
  return new URLSearchParams(query).get("secret") ?? "";
}

const TOTP_SETUP_DEAD_REASONS: ReadonlySet<string> = new Set([
  "invalid_setup_token",
  "invalid_challenge_token",
]);
const EMAIL_SETUP_DEAD_REASONS: ReadonlySet<string> = new Set([
  ...TOTP_SETUP_DEAD_REASONS,
  "email_code_expired",
]);

function reasonToKey(reason: string): string {
  switch (reason) {
    case "invalid_totp_code":
      return "auth.mfa.errors.invalidCode";
    case "invalid_email_code":
      return "auth.mfa.errors.invalidEmailCode";
    case "email_code_expired":
      return "auth.mfa.errors.emailCodeExpired";
    case "mfa_no_email_address":
      return "auth.mfa.errors.noEmailAddress";
    case "mfa_already_enabled":
      return "auth.mfa.errors.mfaAlreadyEnabled";
    case "invalid_setup_token":
      return "auth.mfa.errors.invalidSetupToken";
    case "invalid_challenge_token":
      return "auth.mfa.errors.challengeExpired";
    case "too_many_attempts":
      return "auth.mfa.errors.tooManyAttempts";
    case "rate_limited":
      return "auth.errors.rateLimited";
    default:
      return "auth.mfa.errors.setupFailed";
  }
}

export type MfaSetupPreauthScreenProps = {
  readonly preauthSetupToken: string;
  /** Account label for the otpauth:// URI (typically the email typed at
   *  login) — without a session there's no session.user.email to derive it from. */
  readonly accountLabel: string;
  readonly title?: string;
  readonly subtitle?: ReactNode;
  /** Fired once confirm succeeds — the caller owns session refresh, see the
   *  file-level comment above. */
  readonly onSuccess?: (landingPath?: string) => void;
  readonly onCancel?: () => void;
  /** Where onCancel leads when it is not the sign-in. */
  readonly cancelLabel?: string;
};

// The "choose how you get it" line only fits the choice step, not the code steps after it.
function defaultSetupSubtitle(
  t: ReturnType<typeof useTranslation>,
  codeStepStates: readonly unknown[],
): string | undefined {
  return codeStepStates.some((state) => state !== null) ? undefined : t("auth.mfa.setup.subtitle");
}

function FactorChoice({
  offersTotp,
  offersEmail,
  busy,
  onStartTotp,
  onStartEmail,
}: {
  readonly offersTotp: boolean;
  readonly offersEmail: boolean;
  readonly busy: boolean;
  readonly onStartTotp: () => void;
  readonly onStartEmail: () => void;
}): ReactNode {
  const t = useTranslation();
  const { Button, Text } = usePrimitives();
  const bothOffered = offersTotp && offersEmail;
  return (
    <Stack gap="md">
      {bothOffered ? null : (
        <Text variant="muted">
          {offersTotp ? t("auth.mfa.setup.intro") : t("auth.mfa.setup.emailIntro")}
        </Text>
      )}
      <Stack gap="md">
        {offersEmail ? (
          <Stack gap="sm">
            <Button
              variant={bothOffered ? "secondary" : "primary"}
              width="full"
              onClick={onStartEmail}
              loading={busy}
              disabled={busy}
            >
              {t("auth.mfa.setup.chooseEmail")}
            </Button>
            {bothOffered ? (
              <Text variant="muted">{t("auth.mfa.setup.chooseEmailHint")}</Text>
            ) : null}
          </Stack>
        ) : null}
        {offersTotp ? (
          <Stack gap="sm">
            <Button
              variant={bothOffered ? "secondary" : "primary"}
              width="full"
              onClick={onStartTotp}
              loading={busy}
              disabled={busy}
            >
              {offersEmail ? t("auth.mfa.setup.chooseApp") : t("auth.mfa.setup.start")}
            </Button>
            {bothOffered ? <Text variant="muted">{t("auth.mfa.setup.chooseAppHint")}</Text> : null}
          </Stack>
        ) : null}
      </Stack>
    </Stack>
  );
}

function EmailCodeForm({
  maskedEmail,
  code,
  onCode,
  attempt,
  busy,
  hasError,
  onSubmit,
  onComplete,
  incompleteCode,
  secondsLeft,
  onResend,
}: {
  readonly secondsLeft: number;
  readonly onResend: () => void;
  readonly maskedEmail: string;
  readonly code: string;
  readonly onCode: (value: string) => void;
  readonly attempt: number;
  readonly busy: boolean;
  readonly hasError: boolean;
  readonly onSubmit: (e?: FormEvent) => void;
  readonly onComplete: (code: string) => void;
  readonly incompleteCode: IncompleteCodeFeedback;
}): ReactNode {
  const t = useTranslation();
  const { Button, Field, Form, Input } = usePrimitives();
  return (
    <Form onSubmit={onSubmit} focusFirstErrorKey={incompleteCode.focusKey}>
      <Stack gap="md" testId="mfa-setup-preauth-email">
        <span className="text-sm text-muted-foreground break-words">
          {textWithAddress(t("auth.mfa.setup.emailSentTo", { email: ADDRESS_MARKER }), maskedEmail)}
        </span>
        <Field
          id="mfa-setup-preauth-email-code"
          label={t("auth.mfa.verify.emailCode")}
          required
          issues={incompleteCode.issues}
        >
          <Input
            key={attempt}
            kind="code"
            length={MFA_CODE_LENGTH}
            id="mfa-setup-preauth-email-code"
            name="mfa-setup-preauth-email-code"
            value={code}
            onChange={onCode}
            onComplete={onComplete}
            disabled={busy}
            hasError={hasError || incompleteCode.issues !== undefined}
            autoFocus
          />
        </Field>
        <Button type="submit" variant="primary" width="full" loading={busy} disabled={busy}>
          {t("auth.mfa.setup.confirm")}
        </Button>
        <ResendCodeControl
          secondsLeft={secondsLeft}
          disabled={busy || secondsLeft > 0}
          onResend={onResend}
        />
      </Stack>
    </Form>
  );
}

function TotpSetupForm({
  setup,
  acknowledged,
  onAcknowledged,
  code,
  onCode,
  attempt,
  busy,
  hasError,
  onSubmit,
  onComplete,
  incompleteCode,
}: {
  readonly setup: SetupState;
  readonly acknowledged: boolean;
  readonly onAcknowledged: (value: boolean) => void;
  readonly code: string;
  readonly onCode: (value: string) => void;
  readonly attempt: number;
  readonly busy: boolean;
  readonly hasError: boolean;
  readonly onSubmit: (e?: FormEvent) => void;
  readonly onComplete: (code: string) => void;
  readonly incompleteCode: IncompleteCodeFeedback;
}): ReactNode {
  const t = useTranslation();
  const { Button, CopyButton, Field, Form, Input, Section, SecretReveal } = usePrimitives();
  return (
    <Form onSubmit={onSubmit} focusFirstErrorKey={incompleteCode.focusKey}>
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
            {setup.secretParam}
          </code>
          <CopyButton
            text={setup.secretParam}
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
            {setup.recoveryCodes.join("\n")}
          </code>
          <CopyButton
            text={setup.recoveryCodes.join("\n")}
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
              onChange={onAcknowledged}
            />
          </Field>
        </Stack>

        <Field
          id="mfa-setup-preauth-code"
          label={t("auth.mfa.enable.code")}
          required
          issues={incompleteCode.issues}
        >
          <Input
            key={attempt}
            kind="code"
            length={MFA_CODE_LENGTH}
            id="mfa-setup-preauth-code"
            name="mfa-setup-preauth-code"
            value={code}
            onChange={onCode}
            onComplete={onComplete}
            disabled={busy || !acknowledged}
            hasError={hasError || incompleteCode.issues !== undefined}
            autoFocus={acknowledged}
          />
        </Field>

        <div className="flex justify-end">
          <Button type="submit" variant="primary" loading={busy} disabled={busy || !acknowledged}>
            {t("auth.mfa.setup.confirm")}
          </Button>
        </div>
      </Section>
    </Form>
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
  const { toast } = useToast();

  const [setup, setSetup] = useState<SetupState | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const [code, setCode] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retryAfterSeconds, setRetryAfterSeconds] = useState<number | null>(null);
  const incompleteCode = useIncompleteCodeFeedback("auth.mfa.errors.codeIncomplete");
  const onCodeChange = (next: string): void => {
    incompleteCode.clear();
    setCode(next);
  };

  const [emailSetup, setEmailSetup] = useState<MfaEmailSetupPreauthStart | null>(null);
  const sendWait = useSendWait();
  // The server decides which factors it offers; null until its answer arrives.
  const [factors, setFactors] = useState<readonly MfaFactor[] | null>(null);
  useOnKeyChange(preauthSetupToken, () => {
    void fetchMfaOptions().then((res) => {
      setFactors(res.kind === "success" ? res.data.factors : ["totp"]);
    });
  });
  const offersTotp = factors?.includes("totp") ?? false;
  const offersEmail = factors?.includes("email") ?? false;

  const runStep = async (step: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setError(null);
    setRetryAfterSeconds(null);
    try {
      await step();
    } catch {
      setError("setup_failed");
    } finally {
      setBusy(false);
    }
  };

  const showFailure = (failure: {
    readonly reason: string;
    readonly retryAfterSeconds?: number;
  }) => {
    setError(failure.reason);
    setRetryAfterSeconds(failure.retryAfterSeconds ?? null);
  };

  const startEmailSetup = (): Promise<void> =>
    runStep(async () => {
      const res = await startMfaEmailSetupPreauth(preauthSetupToken);
      if (res.kind !== "success") return showFailure(res.error);
      setEmailSetup(res.data);
      sendWait.start(LOGIN_CODE_RESEND_WAIT_SECONDS);
      setCode("");
    });

  const confirmEmailSetup = async (submittedCode: string): Promise<void> => {
    if (!emailSetup || busy) return;
    await runStep(async () => {
      const res = await confirmMfaSetupPreauth(emailSetup.setupToken, submittedCode);
      if (res.kind !== "success") {
        showFailure(res.error);
        if (EMAIL_SETUP_DEAD_REASONS.has(res.error.reason)) setEmailSetup(null);
        setCode("");
        setAttempt((n) => n + 1);
        return;
      }
      toast({ title: t("auth.mfa.setup.emailDone"), variant: "ok" });
      onSuccess?.(res.data.landingPath);
    });
  };

  const startSetup = (): Promise<void> =>
    runStep(async () => {
      const res = await startMfaSetupPreauth(preauthSetupToken, accountLabel);
      if (res.kind !== "success") return showFailure(res.error);
      setSetup({
        setupToken: res.data.setupToken,
        secretParam: extractSecret(res.data.otpauthUri),
        recoveryCodes: res.data.recoveryCodes,
        otpauthUri: res.data.otpauthUri,
      });
      setAcknowledged(false);
      setCode("");
    });

  const confirmSetup = async (submittedCode: string): Promise<void> => {
    if (!setup || busy) return;
    await runStep(async () => {
      const res = await confirmMfaSetupPreauth(setup.setupToken, submittedCode);
      if (res.kind !== "success") {
        showFailure(res.error);
        // An expired or already-burned setupToken can never succeed again —
        // drop back to the intro so the "start setup" button reappears,
        // otherwise the user is stuck on this screen with no way forward
        // short of a full reload (which loses the preauthSetupToken).
        if (TOTP_SETUP_DEAD_REASONS.has(res.error.reason)) {
          setSetup(null);
          setAcknowledged(false);
          setCode("");
          return;
        }
        // Remount: the field was disabled during confirm and lost focus.
        setCode("");
        setAttempt((n) => n + 1);
        return;
      }
      onSuccess?.(res.data.landingPath);
    });
  };

  const submitCodeWith =
    (confirm: (submittedCode: string) => Promise<void>) =>
    (e?: FormEvent): void => {
      e?.preventDefault();
      if (code.length !== MFA_CODE_LENGTH) {
        incompleteCode.report();
        return;
      }
      void confirm(code);
    };
  const onSubmit = submitCodeWith(confirmSetup);
  const onEmailSubmit = submitCodeWith(confirmEmailSetup);

  return (
    <AuthCard
      title={title ?? t("auth.mfa.setup.title")}
      subtitle={subtitle ?? defaultSetupSubtitle(t, [setup, emailSetup])}
    >
      {error !== null ? (
        <AuthNotice tone="error">
          {error === "too_many_attempts" && retryAfterSeconds !== null
            ? t("auth.mfa.errors.tooManyAttemptsWithSeconds", { seconds: retryAfterSeconds })
            : t(reasonToKey(error))}
        </AuthNotice>
      ) : null}

      {factors !== null && !setup && !emailSetup && (
        <FactorChoice
          offersTotp={offersTotp}
          offersEmail={offersEmail}
          busy={busy}
          onStartTotp={() => void startSetup()}
          onStartEmail={() => void startEmailSetup()}
        />
      )}

      {emailSetup && (
        <EmailCodeForm
          maskedEmail={emailSetup.maskedEmail}
          code={code}
          onCode={onCodeChange}
          attempt={attempt}
          busy={busy}
          hasError={error !== null}
          onSubmit={onEmailSubmit}
          onComplete={(next) => void confirmEmailSetup(next)}
          incompleteCode={incompleteCode}
          secondsLeft={sendWait.secondsLeft}
          onResend={() => void startEmailSetup()}
        />
      )}

      {setup && (
        <TotpSetupForm
          setup={setup}
          acknowledged={acknowledged}
          onAcknowledged={setAcknowledged}
          code={code}
          onCode={onCodeChange}
          attempt={attempt}
          busy={busy}
          hasError={error !== null}
          onSubmit={onSubmit}
          onComplete={(next) => void confirmSetup(next)}
          incompleteCode={incompleteCode}
        />
      )}

      <MfaCancelAction onCancel={onCancel} label={cancelLabel} disabled={busy} />
    </AuthCard>
  );
}
