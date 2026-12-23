// "Code per Mail" sign-in: address -> request -> 6-digit code -> session, MFA challenge
// or MFA setup, the same outcomes as the password form. A mail link carrying
// requestId + code only pre-fills the form: submitting on page load would let any page or link
// scanner that opens the URL sign the visitor in to somebody else's account.

import { useOnKeyChange, usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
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
import {
  ADDRESS_MARKER,
  AuthNotice,
  AuthTextAction,
  ResendCodeControl,
  textWithAddress,
  useSendWait,
} from "./auth-form-primitives.tsx";
import { followAfterLogin, readNextFromWindow } from "./auth-redirect.ts";
import {
  isRememberedLoginCodeRequest,
  rememberLoginCodeRequest,
} from "./login-code-request-memory.ts";
import { reasonToKey } from "./login-reason-key.ts";
import { keepsAppMountedAfterLogin, useSession } from "./session.tsx";
import { STATIC_NETWORK_REASON } from "./static-client.ts";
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
  /** The address comes from the signed-in session: it is never asked for and cannot be swapped. */
  readonly addressFixed?: boolean;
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

function FailureBanner({ failure }: { readonly failure: LoginFailure }): ReactNode {
  const t = useTranslation();
  // The resend button counts the wait down, so the text names no duration.
  const { key, params } =
    failure.reason === "rate_limited" && failure.retryAfterSeconds !== undefined
      ? { key: "auth.errors.rateLimitedCountdown", params: undefined }
      : reasonToKey(failure);
  return <AuthNotice tone="error">{t(key, params)}</AuthNotice>;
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
  addressFixed = false,
}: LoginCodeFormProps): ReactNode {
  const t = useTranslation();
  const { Form, Field, Input, Button } = usePrimitives();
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
    const keepCurrentPage = keepsAppMountedAfterLogin(session);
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
    // A network failure says nothing about the code, so it stays for the retry.
    if (res.error.reason !== STATIC_NETWORK_REASON) {
      setCode("");
      setCodeInputGeneration((generation) => generation + 1);
    }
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
        showAddressField={!addressFixed}
        onUsePassword={onUsePassword}
        onSubmit={onSubmit}
      />
    );
  }

  return (
    <Form onSubmit={onSubmit} focusFirstErrorKey={incompleteCode.focusKey}>
      <AuthNotice tone="info">
        {textWithAddress(t(codeHint, { email: ADDRESS_MARKER }), sentTo)}
        {codeHint === "auth.login.codeSent" && (
          <span className="mt-1 block">{t("auth.login.codeSpamHint")}</span>
        )}
      </AuthNotice>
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
      {!addressFixed && (
        <AuthTextAction
          onClick={() => {
            setError(null);
            setStage({ kind: "email" });
          }}
          disabled={submitting}
        >
          {t("auth.login.codeOtherEmail")}
        </AuthTextAction>
      )}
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
  showAddressField,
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
  readonly showAddressField: boolean;
  readonly onUsePassword: (() => void) | undefined;
  readonly onSubmit: (e?: FormEvent) => void;
}): ReactNode {
  const t = useTranslation();
  const { Form, Field, Input, Button } = usePrimitives();
  return (
    <Form onSubmit={onSubmit}>
      {showAddressField && (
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
      )}
      {errorBanner}
      <Button type="submit" loading={submitting} disabled={submitting || sendBlockedSeconds > 0}>
        {sendButtonLabel(t, submitting, sendBlockedSeconds)}
      </Button>
      {emailStageExtra}
      {onUsePassword !== undefined && (
        <AuthTextAction onClick={onUsePassword} disabled={submitting}>
          {t("auth.login.codeUsePassword")}
        </AuthTextAction>
      )}
    </Form>
  );
}
