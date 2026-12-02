// "Code per Mail" sign-in: address -> request -> 6-digit code -> session, MFA challenge
// or MFA setup, the same outcomes as the password form. A mail link carrying
// requestId + code only pre-fills the form: submitting on page load would let any page or link
// scanner that opens the URL sign the visitor in to somebody else's account.

import { useOnKeyChange, usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { type FormEvent, type ReactNode, useState } from "react";
import { type LoginFailure, loginWithCode, requestLoginCode } from "./auth-client.ts";
import {
  hashWithoutLoginCode,
  LOGIN_CODE_LENGTH,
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
};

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

export function LoginCodeForm({
  initialEmail = "",
  emailAutoComplete = "email",
  onUsePassword,
  emailStageExtra,
  onMfaChallenge,
  onMfaSetupRequired,
  keepCurrentPageAfterLogin = false,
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
  const [viaLink, setViaLink] = useState(prefilledCode !== "");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<LoginFailure | null>(null);

  const sendCode = async (): Promise<void> => {
    setSubmitting(true);
    setError(null);
    const returnTo = readNextFromWindow();
    const res = await requestLoginCode(email, returnTo ?? undefined);
    setSubmitting(false);
    if (res.ok) {
      rememberLoginCodeRequest(res.requestId);
      setCode("");
      setViaLink(false);
      setStage({ kind: "code", requestId: res.requestId });
      return;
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
    setError(res.error);
  };

  useOnKeyChange(link === null ? null : link.requestId, dropLinkFromAddressBar);

  const onSubmit = (e?: FormEvent): void => {
    e?.preventDefault();
    if (stage.kind === "email") void sendCode();
    else void signIn(stage.requestId, code);
  };

  const errorBanner =
    error === null ? null : (
      <Banner variant="error">
        {(() => {
          const { key, params } = reasonToKey(error);
          return t(key, params);
        })()}
      </Banner>
    );

  if (stage.kind === "email") {
    return (
      <>
        <Form onSubmit={onSubmit}>
          <Field id="login-code-email" label={t("auth.login.email")} required>
            <Input
              kind="email"
              id="login-code-email"
              name="login-code-email"
              value={email}
              onChange={setEmail}
              disabled={submitting}
              required
              autoComplete={emailAutoComplete}
            />
          </Field>
          {errorBanner}
          <Button type="submit" loading={submitting} disabled={submitting}>
            {submitting ? t("auth.login.submitting") : t("auth.login.codeSend")}
          </Button>
          {emailStageExtra}
          {onUsePassword !== undefined && (
            <Button variant="link" onClick={onUsePassword} disabled={submitting}>
              {t("auth.login.codeUsePassword")}
            </Button>
          )}
        </Form>
      </>
    );
  }

  return (
    <Form onSubmit={onSubmit}>
      <Banner variant="info">
        {t(viaLink ? "auth.login.codeFromLink" : "auth.login.codeSent")}
      </Banner>
      <Field id="login-code" label={t("auth.login.codeLabel")} required>
        <Input
          kind="code"
          id="login-code"
          name="login-code"
          value={code}
          onChange={setCode}
          length={LOGIN_CODE_LENGTH}
          onComplete={(complete) => void signIn(stage.requestId, complete)}
          disabled={submitting}
          required
          autoFocus
          autoComplete="one-time-code"
        />
      </Field>
      {errorBanner}
      <Button
        type="submit"
        loading={submitting}
        disabled={submitting || code.length !== LOGIN_CODE_LENGTH}
      >
        {submitting ? t("auth.login.submitting") : t("auth.login.codeSubmit")}
      </Button>
      <Button variant="link" onClick={() => setStage({ kind: "email" })} disabled={submitting}>
        {t("auth.login.codeOtherEmail")}
      </Button>
    </Form>
  );
}
