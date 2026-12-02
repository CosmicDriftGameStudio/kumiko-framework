// "Code per Mail" sign-in: address -> request -> 6-digit code -> session, MFA challenge
// or MFA setup, the same outcomes as the password form. A mail link carrying
// requestId + code only pre-fills the form: submitting on page load would let any page or link
// scanner that opens the URL sign the visitor in to somebody else's account.

import {
  useNow,
  useOnKeyChange,
  usePrimitives,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { type FormEvent, type ReactNode, useState } from "react";
import { type LoginFailure, loginWithCode, requestLoginCode } from "./auth-client.ts";
import {
  formatWaitTime,
  hashWithoutLoginCode,
  isPlausibleEmail,
  LOGIN_CODE_LENGTH,
  LOGIN_CODE_RESEND_WAIT_SECONDS,
  readLoginCodeLink,
  searchWithoutLoginCodeLink,
} from "./auth-form-logic.ts";
import { followAfterLogin, readNextFromWindow } from "./auth-redirect.ts";
import {
  isRememberedLoginCodeRequest,
  rememberLoginCodeRequest,
} from "./login-code-request-memory.ts";
import { reasonToKey } from "./login-reason-key.ts";
import { useSession } from "./session.tsx";
import { useIncompleteCodeFeedback } from "./use-incomplete-code-feedback.ts";

export type LoginCodeFormProps = {
  readonly initialEmail?: string;
  /** Autocomplete tokens of the address field; the login screen adds `webauthn` for passkey autofill. */
  readonly emailAutoComplete?: string;
  /** Set when the password form is available too; shows the way back to it. */
  readonly onUsePassword?: () => void;
  /** Shown under the address form only; the code step has no use for it. */
  readonly emailStageExtra?: ReactNode;
  readonly onMfaChallenge?: (challengeToken: string) => void;
  readonly onMfaSetupRequired?: (preauthSetupToken: string, accountLabel: string) => void;
  readonly keepCurrentPageAfterLogin?: boolean;
  /** Requests the code for `initialEmail` as soon as the form mounts (the address was already typed). */
  readonly sendOnMount?: boolean;
};

type CodeHint = "auth.login.codeSent" | "auth.login.codeFromLink" | "auth.login.codeEnter";

// A link opened on a device that did not request the code must not claim that a mail was sent.
function initialCodeHint(
  link: ReturnType<typeof readLinkFromWindow>,
  prefilledCode: string,
): CodeHint {
  if (prefilledCode !== "") return "auth.login.codeFromLink";
  return link === null ? "auth.login.codeSent" : "auth.login.codeEnter";
}

const MUTED_LINK_BUTTON_CLASS =
  "self-center text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline";

type Stage = { readonly kind: "email" } | { readonly kind: "code"; readonly requestId: string };

function readLinkFromWindow() {
  return typeof window === "undefined"
    ? null
    : readLoginCodeLink(window.location.search, window.location.hash);
}

function dropLinkFromAddressBar(): void {
  if (typeof window === "undefined") return;
  const search = searchWithoutLoginCodeLink(window.location.search);
  window.history.replaceState(
    window.history.state,
    "",
    `${window.location.pathname}${search}${hashWithoutLoginCode(window.location.hash)}`,
  );
}

// Counts down a pause in which no new code may be requested; `start` restarts it.
function useSendWait(): {
  readonly active: boolean;
  readonly secondsLeft: number;
  readonly start: (seconds: number) => void;
} {
  const [untilMs, setUntilMs] = useState<number | null>(null);
  useNow(untilMs === null ? null : 1000);
  const secondsLeft = untilMs === null ? 0 : Math.max(0, Math.ceil((untilMs - Date.now()) / 1000));
  return {
    active: secondsLeft > 0,
    secondsLeft,
    start: (seconds) => setUntilMs(Date.now() + seconds * 1000),
  };
}

function FailureBanner({ failure }: { readonly failure: LoginFailure }): ReactNode {
  const t = useTranslation();
  const { Banner } = usePrimitives();
  const { key, params } = reasonToKey(failure);
  return <Banner variant="error">{t(key, params)}</Banner>;
}

function ResendCodeControl({
  secondsLeft,
  disabled,
  onResend,
}: {
  readonly secondsLeft: number;
  readonly disabled: boolean;
  readonly onResend: () => void;
}): ReactNode {
  const t = useTranslation();
  const { Button } = usePrimitives();
  return (
    <Button variant="secondary" onClick={onResend} disabled={disabled}>
      {secondsLeft > 0
        ? t("auth.login.codeResendIn", { seconds: secondsLeft })
        : t("auth.login.codeResend")}
    </Button>
  );
}

export function LoginCodeForm({
  initialEmail = "",
  emailAutoComplete = "email",
  onUsePassword,
  emailStageExtra,
  onMfaChallenge,
  onMfaSetupRequired,
  keepCurrentPageAfterLogin = false,
  sendOnMount = false,
}: LoginCodeFormProps): ReactNode {
  const t = useTranslation();
  const { Form, Field, Input, Button, Banner } = usePrimitives();
  const session = useSession();
  const [link] = useState(readLinkFromWindow);
  const [email, setEmail] = useState(initialEmail);
  // Only a code that belongs to a request this browser started is pre-filled.
  const [prefilledCode] = useState(() =>
    link !== null && isRememberedLoginCodeRequest(link.requestId) ? (link.code ?? "") : "",
  );
  const [code, setCode] = useState(prefilledCode);
  const [stage, setStage] = useState<Stage>(
    link === null ? { kind: "email" } : { kind: "code", requestId: link.requestId },
  );
  const [codeHint, setCodeHint] = useState<CodeHint>(() => initialCodeHint(link, prefilledCode));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<LoginFailure | null>(null);
  const [codeInputGeneration, setCodeInputGeneration] = useState(0);
  const [sentTo, setSentTo] = useState("");
  const sendWait = useSendWait();
  // The server throttles per address; a throttled address must not block typing another one.
  const [rateLimitedEmail, setRateLimitedEmail] = useState<string | null>(null);
  const incompleteCode = useIncompleteCodeFeedback("auth.login.codeIncomplete");

  const sendCode = async (): Promise<void> => {
    setSubmitting(true);
    setError(null);
    const returnTo = readNextFromWindow();
    const res = await requestLoginCode(email, returnTo ?? undefined);
    setSubmitting(false);
    if (res.ok) {
      rememberLoginCodeRequest(res.requestId);
      setCode("");
      setSentTo(email.trim());
      sendWait.start(LOGIN_CODE_RESEND_WAIT_SECONDS);
      setRateLimitedEmail(null);
      setCodeHint("auth.login.codeSent");
      setStage({ kind: "code", requestId: res.requestId });
      return;
    }
    if (res.error.reason === "rate_limited" && res.error.retryAfterSeconds !== undefined) {
      setRateLimitedEmail(email.trim());
      sendWait.start(res.error.retryAfterSeconds);
    }
    setError(res.error);
  };

  const signIn = async (requestId: string, enteredCode: string): Promise<void> => {
    setSubmitting(true);
    setError(null);
    const keepCurrentPage = session.inputKeptOnSessionEnd === true;
    const res = await loginWithCode({ requestId, code: enteredCode });
    setSubmitting(false);
    if (res.kind === "success") {
      await session.refresh();
      if (!keepCurrentPage) followAfterLogin(res.data.landingPath, keepCurrentPageAfterLogin);
      return;
    }
    if (res.kind === "mfa-challenge") {
      if (onMfaChallenge) {
        onMfaChallenge(res.challengeToken);
        return;
      }
      setError({ reason: "mfa_not_supported" });
      return;
    }
    if (res.kind === "mfa-setup-required") {
      if (onMfaSetupRequired) {
        onMfaSetupRequired(res.preauthSetupToken, email);
        return;
      }
      setError({ reason: "mfa_setup_required" });
      return;
    }
    setCode("");
    setCodeInputGeneration((generation) => generation + 1);
    setError(res.error);
  };

  useOnKeyChange(link === null ? null : link.requestId, dropLinkFromAddressBar);
  useOnKeyChange(sendOnMount && isPlausibleEmail(initialEmail) ? initialEmail : null, () => {
    void sendCode();
  });

  const onSubmit = (e?: FormEvent): void => {
    e?.preventDefault();
    if (stage.kind === "email") {
      void sendCode();
      return;
    }
    if (code.length !== LOGIN_CODE_LENGTH) {
      incompleteCode.report();
      return;
    }
    void signIn(stage.requestId, code);
  };

  const errorBanner = error === null ? null : <FailureBanner failure={error} />;

  if (stage.kind === "email") {
    return (
      <EmailStage
        email={email}
        onEmail={setEmail}
        emailAutoComplete={emailAutoComplete}
        submitting={submitting}
        sendBlockedSeconds={
          sendWait.active && rateLimitedEmail === email.trim() ? sendWait.secondsLeft : 0
        }
        errorBanner={errorBanner}
        emailStageExtra={emailStageExtra}
        onUsePassword={onUsePassword}
        onSubmit={onSubmit}
      />
    );
  }

  return (
    <Form onSubmit={onSubmit} focusFirstErrorKey={incompleteCode.focusKey}>
      <Banner variant="info">{t(codeHint, { email: sentTo })}</Banner>
      <Field
        id="login-code"
        label={t("auth.login.codeLabel")}
        required
        issues={incompleteCode.issues}
      >
        <Input
          key={codeInputGeneration}
          kind="code"
          id="login-code"
          name="login-code"
          value={code}
          onChange={(next) => {
            incompleteCode.clear();
            setCode(next);
          }}
          hasError={incompleteCode.issues !== undefined}
          length={LOGIN_CODE_LENGTH}
          onComplete={(complete) => void signIn(stage.requestId, complete)}
          disabled={submitting}
          required
          autoFocus
          autoComplete="one-time-code"
        />
      </Field>
      {errorBanner}
      <Button type="submit" loading={submitting} disabled={submitting}>
        {submitting ? t("auth.login.submitting") : t("auth.login.codeSubmit")}
      </Button>
      {isPlausibleEmail(email) && (
        <ResendCodeControl
          secondsLeft={sendWait.secondsLeft}
          disabled={submitting || sendWait.active}
          onResend={() => void sendCode()}
        />
      )}
      {codeHint === "auth.login.codeSent" && (
        <Banner variant="info">{t("auth.login.codeSpamHint")}</Banner>
      )}
      <Button
        variant="link"
        className={MUTED_LINK_BUTTON_CLASS}
        onClick={() => {
          setError(null);
          setStage({ kind: "email" });
        }}
        disabled={submitting}
      >
        {t("auth.login.codeOtherEmail")}
      </Button>
    </Form>
  );
}

function sendButtonLabel(
  t: ReturnType<typeof useTranslation>,
  submitting: boolean,
  blockedSeconds: number,
): string {
  if (submitting) return t("auth.login.submitting");
  if (blockedSeconds > 0)
    return t("auth.login.codeSendIn", { wait: formatWaitTime(blockedSeconds) });
  return t("auth.login.codeSend");
}

function EmailStage({
  email,
  onEmail,
  emailAutoComplete,
  submitting,
  sendBlockedSeconds,
  errorBanner,
  emailStageExtra,
  onUsePassword,
  onSubmit,
}: {
  readonly email: string;
  readonly onEmail: (value: string) => void;
  readonly emailAutoComplete: string;
  readonly submitting: boolean;
  readonly sendBlockedSeconds: number;
  readonly errorBanner: ReactNode;
  readonly emailStageExtra: ReactNode;
  readonly onUsePassword: (() => void) | undefined;
  readonly onSubmit: (e?: FormEvent) => void;
}): ReactNode {
  const t = useTranslation();
  const { Form, Field, Input, Button } = usePrimitives();
  return (
    <Form onSubmit={onSubmit}>
      <Field id="login-code-email" label={t("auth.login.email")} required>
        <Input
          kind="email"
          id="login-code-email"
          name="login-code-email"
          value={email}
          onChange={onEmail}
          disabled={submitting}
          required
          autoComplete={emailAutoComplete}
        />
      </Field>
      {errorBanner}
      <Button type="submit" loading={submitting} disabled={submitting || sendBlockedSeconds > 0}>
        {sendButtonLabel(t, submitting, sendBlockedSeconds)}
      </Button>
      {emailStageExtra}
      {onUsePassword !== undefined && (
        <Button
          variant="link"
          className={MUTED_LINK_BUTTON_CLASS}
          onClick={onUsePassword}
          disabled={submitting}
        >
          {t("auth.login.codeUsePassword")}
        </Button>
      )}
    </Form>
  );
}
