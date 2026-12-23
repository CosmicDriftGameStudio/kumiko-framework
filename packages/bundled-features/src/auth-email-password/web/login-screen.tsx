// Login handler reason codes map 1:1 to i18n keys (reasonToKey): a new
// reason code needs a bundle entry plus a line in that mapping.

import {
  prependBasePath,
  useBasePath,
  useOptionalDispatcher,
  usePrimitives,
  useQuery,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { type FormEvent, type ReactNode, useState } from "react";
import {
  type KnownLoginFailureReason,
  type LoginFailure,
  type LoginResponse,
  requestEmailVerification,
} from "./auth-client.ts";
import { isPlausibleEmail, readLoginCodeLink } from "./auth-form-logic.ts";
import { AuthCard, AuthNotice, HintedAction, OrDivider } from "./auth-form-primitives.tsx";
import { DEFAULT_AUTH_PATHS, DEFAULT_FORGOT_PASSWORD_PATH } from "./auth-paths.ts";
import { appendReturnTo, followAfterLogin, readNextFromWindow } from "./auth-redirect.ts";
import { AuthQueries, DEFAULT_LOGIN_METHODS, type LoginMethod } from "./constants.ts";
import { LoginCodeForm } from "./login-code-form.tsx";
import type { LoginOptions } from "./login-options.tsx";
import { reasonToKey } from "./login-reason-key.ts";
import { appendFirstTimeFlag } from "./login-url.ts";
import { usePasskeyLoginCapability } from "./passkey-login-capability.tsx";
import { useSession } from "./session.tsx";
import { SignInConfirmForm, type SignInConfirmTarget } from "./sign-in-confirm-form.tsx";
import { passkeySignInAvailable, usePasskeyLogin } from "./use-passkey-login.ts";

const EMAIL_AUTOCOMPLETE_WITH_PASSKEY = "username webauthn";

// Resend state for the confirmation mail offered under the error banner on reason=email_not_verified.
type ResendStatus =
  | { readonly kind: "idle" }
  | { readonly kind: "sending" }
  | { readonly kind: "success" }
  | { readonly kind: "rateLimited" }
  | { readonly kind: "error" };

export type AuthLegalLink = {
  readonly label: string;
  readonly href: string;
};

export { reasonToKey };

export type LoginScreenProps = {
  /** Overrides the `auth.login.title` key; only for a branded title that needs no translation. */
  readonly title?: string;
  readonly subtitle?: ReactNode;
  readonly submitLabel?: string;
  /** Href of the "Forgot password?" link under the submit button. Unset: the
   *  default path once the server offers the reset flow (login-options);
   *  `null` hides the link deliberately. */
  readonly forgotPasswordHref?: string | null;
  /** Optional href to RequestAccountUnlockScreen. When set, an
   *  account_locked login error renders an "Unlock account?" link inline —
   *  the account-lockout escape hatch, since forgotPasswordHref does NOT
   *  help here: the lockout gate blocks login before password verify even
   *  runs, so it also blocks the post-reset login. Apps without
   *  accountUnlock configured just leave this unset. Unset: default path once
   *  the server offers the flow (login-options); `null` = deliberately no link. */
  readonly unlockAccountHref?: string | null;
  /** Href of the "Create account" link; invite-only apps leave it unset. */
  readonly signupHref?: string;
  /** Imprint/privacy links under the card: the login screen is often the only
   *  public page of an admin domain, which then must reach its legal pages
   *  itself (German imprint duty). Labels come translated from the caller. */
  readonly legalLinks?: readonly AuthLegalLink[];
  /** Called when the server responds with an MFA challenge instead of a
   *  session. Apps typically swap this screen out for auth-mfa's
   *  MfaVerifyScreen(challengeToken). Without a handler, MFA-enrolled
   *  users see a generic "not supported" error — better than a silent
   *  hang, but apps mounting auth-mfa must wire this. */
  readonly onMfaChallenge?: (challengeToken: string) => void;
  /** Called when the tenant's enforcement policy requires MFA but this
   *  user has no factor enrolled yet. Carries the preauthSetupToken the
   *  login response issued plus the typed email (no session to derive it
   *  from) — apps typically swap this screen out for auth-mfa's
   *  MfaSetupPreauthScreen(preauthSetupToken, accountLabel). Without a
   *  handler, the user sees a "setup required, contact your administrator"
   *  error. */
  readonly onMfaSetupRequired?: (preauthSetupToken: string, accountLabel: string) => void;
  /** Set by the auth gate when it shows this screen on a deep link: after login only a `next` in
   *  the URL is followed, the postAuthLanding would replace the requested page. */
  readonly keepCurrentPageAfterLogin?: boolean;
  /** Sign-in ways to offer. Unset: what the server offers (login-options), "password" until that is known. */
  readonly loginMethods?: readonly LoginMethod[];
  /** Offer "Sign in with a passkey" and the browser's passkey autofill. Unset: what the server offers (login-options). */
  readonly passkey?: boolean;
  /** Set by the auth gate when a signed-in person has to prove it is them again: only the way they
   *  last signed in with is asked, for the address of the session. */
  readonly confirmFor?: SignInConfirmTarget;
};

function LoginErrorBanner({
  error,
  showResend,
  resendStatus,
  unlockHref,
  onResend,
}: {
  readonly error: LoginFailure;
  readonly showResend: boolean;
  readonly resendStatus: ResendStatus;
  readonly unlockHref: string | null;
  readonly onResend: () => void;
}): ReactNode {
  const t = useTranslation();
  const { Button, Link } = usePrimitives();
  const { key, params } = reasonToKey(error);
  return (
    <AuthNotice tone="error">
      <div className="flex flex-col gap-1">
        <span>{t(key, params)}</span>
        {error.reason === "email_not_verified" && showResend && (
          <span className="self-start">
            <Button variant="link" onClick={onResend} disabled={resendStatus.kind === "sending"}>
              {resendStatus.kind === "sending"
                ? t("auth.login.submitting")
                : t("auth.login.resendVerification")}
            </Button>
          </span>
        )}
        {error.reason === "account_locked" && unlockHref !== null && (
          <span className="self-start">
            <Link href={unlockHref} variant="default">
              {t("auth.login.unlockAccount")}
            </Link>
          </span>
        )}
        {resendStatus.kind === "rateLimited" && (
          <span className="text-xs">{t("auth.login.resendRateLimited")}</span>
        )}
        {resendStatus.kind === "error" && (
          <span className="text-xs">{t("auth.login.resendError")}</span>
        )}
      </div>
    </AuthNotice>
  );
}

function LoginScreenBody({
  title,
  subtitle,
  submitLabel,
  forgotPasswordHref,
  unlockAccountHref,
  signupHref,
  legalLinks,
  onMfaChallenge,
  onMfaSetupRequired,
  keepCurrentPageAfterLogin = false,
  loginMethods,
  passkey,
  loginOptions,
}: LoginScreenProps & { readonly loginOptions: LoginOptions | null }): ReactNode {
  const t = useTranslation();
  const { Form, Field, Input, Button, Link } = usePrimitives();
  const session = useSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<LoginFailure | null>(null);
  const [resendStatus, setResendStatus] = useState<ResendStatus>({ kind: "idle" });
  // Hides the resend button once the email input changes; otherwise resend
  // would silently go to the edited, possibly mistyped address.
  const [failedLoginEmail, setFailedLoginEmail] = useState<string | null>(null);
  const basePath = useBasePath();
  // The page the user was sent away from rides along so the reset or signup mail leads back to it.
  const returnTo = readNextFromWindow();
  const effectiveForgotHref =
    forgotPasswordHref === undefined
      ? loginOptions?.passwordReset === true
        ? appendReturnTo(prependBasePath(DEFAULT_FORGOT_PASSWORD_PATH, basePath), returnTo)
        : null
      : forgotPasswordHref === null
        ? null
        : appendReturnTo(forgotPasswordHref, returnTo);
  const effectiveUnlockHref =
    unlockAccountHref === undefined
      ? loginOptions?.accountUnlock === true
        ? prependBasePath(DEFAULT_AUTH_PATHS.unlockAccount, basePath)
        : null
      : unlockAccountHref;

  const [passkeyError, setPasskeyError] = useState<LoginFailure | null>(null);
  const passkeyCapability = usePasskeyLoginCapability();
  const offersPasskey = passkeySignInAvailable(
    passkeyCapability,
    passkey ?? loginOptions?.passkey === true,
  );
  const { signInWithButton: signInWithPasskeyButton, abortAutofill } = usePasskeyLogin({
    capability: passkeyCapability,
    enabled: offersPasskey,
    onSuccess: (data: LoginResponse) => {
      const keepCurrentPage = session.inputKeptOnSessionEnd === true;
      void session.refresh().then(() => {
        if (!keepCurrentPage) followAfterLogin(data.landingPath, keepCurrentPageAfterLogin);
      });
    },
    onFailure: setPasskeyError,
  });

  const doSubmit = async (): Promise<void> => {
    abortAutofill();
    setPasskeyError(null);
    setSubmitting(true);
    setError(null);
    setResendStatus({ kind: "idle" });
    const keepCurrentPage = session.inputKeptOnSessionEnd === true;
    const res = await session.login({ email, password });
    setSubmitting(false);
    if (res.kind === "success") {
      if (!keepCurrentPage) followAfterLogin(res.data.landingPath, keepCurrentPageAfterLogin);
      return;
    }
    if (res.kind === "mfa-challenge") {
      if (onMfaChallenge) {
        onMfaChallenge(res.challengeToken);
        return;
      }
      setError({ reason: "mfa_not_supported" satisfies KnownLoginFailureReason });
      setFailedLoginEmail(email);
      return;
    }
    if (res.kind === "mfa-setup-required") {
      if (onMfaSetupRequired) {
        onMfaSetupRequired(res.preauthSetupToken, email);
        return;
      }
      setError({ reason: "mfa_setup_required" satisfies KnownLoginFailureReason });
      setFailedLoginEmail(email);
      return;
    }
    setError(res.error);
    setFailedLoginEmail(email);
  };

  const onSubmit = (e?: FormEvent): void => {
    e?.preventDefault();
    void doSubmit();
  };

  // requestEmailVerification answers 200 even for unknown users, so no
  // anti-enumeration branching is needed; only 429 gets its own hint.
  const onResend = async (): Promise<void> => {
    setResendStatus({ kind: "sending" });
    try {
      const res = await requestEmailVerification(email);
      if (res.ok) {
        setResendStatus({ kind: "success" });
        return;
      }
      setResendStatus({
        kind: res.error.reason === "rate_limited" ? "rateLimited" : "error",
      });
    } catch {
      setResendStatus({ kind: "error" });
    }
  };

  const methods = loginMethods ?? loginOptions?.loginMethods ?? DEFAULT_LOGIN_METHODS;
  const offersPassword = methods.includes("password");
  const offersCode = methods.includes("code");
  // A mail link with a code always opens the code way, even if the password form is the default.
  const [openedByCodeLink] = useState(
    () =>
      typeof window !== "undefined" &&
      readLoginCodeLink(window.location.search, window.location.hash) !== null,
  );
  const [codeChosen, setCodeChosen] = useState(openedByCodeLink);
  const [sendCodeOnOpen, setSendCodeOnOpen] = useState(false);
  const showCodeForm = offersCode && (!offersPassword || codeChosen);

  const passkeyButton = offersPasskey ? (
    <HintedAction hint={t("auth.login.passkeyHint")}>
      <Button
        variant="secondary"
        onClick={() => {
          setPasskeyError(null);
          void signInWithPasskeyButton();
        }}
      >
        {t("auth.login.passkeySignIn")}
      </Button>
    </HintedAction>
  ) : null;

  const effectiveTitle = title ?? t("auth.login.title");
  const effectiveSubmit = submitLabel ?? t("auth.login.submit");

  return (
    <AuthCard title={effectiveTitle} subtitle={subtitle}>
      {showCodeForm ? (
        <LoginCodeForm
          initialEmail={email}
          {...(offersPasskey && { emailAutoComplete: EMAIL_AUTOCOMPLETE_WITH_PASSKEY })}
          emailStageExtra={
            passkeyButton === null ? null : (
              <>
                <OrDivider />
                {passkeyButton}
              </>
            )
          }
          {...(offersPassword && { onUsePassword: () => setCodeChosen(false) })}
          {...(onMfaChallenge !== undefined && { onMfaChallenge })}
          {...(onMfaSetupRequired !== undefined && { onMfaSetupRequired })}
          keepCurrentPageAfterLogin={keepCurrentPageAfterLogin}
          sendOnMount={sendCodeOnOpen}
        />
      ) : (
        <Form onSubmit={onSubmit}>
          <Field id="login-email" label={t("auth.login.email")} required>
            <Input
              kind="email"
              id="login-email"
              name="login-email"
              value={email}
              onChange={setEmail}
              disabled={submitting}
              required
              autoComplete={offersPasskey ? EMAIL_AUTOCOMPLETE_WITH_PASSKEY : "email"}
            />
          </Field>
          <Field id="login-password" label={t("auth.login.password")} required>
            <Input
              kind="password"
              id="login-password"
              name="login-password"
              value={password}
              onChange={setPassword}
              disabled={submitting}
              required
              autoComplete="current-password"
            />
          </Field>
          {session.signedOutReason === "session-ended" && (
            <AuthNotice tone="info">{t("auth.login.sessionEnded")}</AuthNotice>
          )}
          {resendStatus.kind === "success" ? (
            <AuthNotice tone="success">{t("auth.login.resendSuccess")}</AuthNotice>
          ) : error !== null ? (
            <LoginErrorBanner
              error={error}
              showResend={email.trim().length > 0 && email === failedLoginEmail}
              resendStatus={resendStatus}
              unlockHref={effectiveUnlockHref}
              onResend={() => void onResend()}
            />
          ) : null}
          <Button type="submit" loading={submitting} disabled={submitting}>
            {submitting ? t("auth.login.submitting") : effectiveSubmit}
          </Button>
        </Form>
      )}
      {passkeyError !== null && (
        <AuthNotice tone="error">
          {(() => {
            const { key, params } = reasonToKey(passkeyError, "auth.login.passkeyFailed");
            return t(key, params);
          })()}
        </AuthNotice>
      )}
      {!showCodeForm && (passkeyButton !== null || offersCode) && <OrDivider />}
      {!showCodeForm && passkeyButton}
      {!showCodeForm && offersCode && (
        <HintedAction hint={t("auth.login.codeStartHint")}>
          <Button
            variant="secondary"
            onClick={() => {
              setSendCodeOnOpen(isPlausibleEmail(email));
              setCodeChosen(true);
            }}
          >
            {t("auth.login.codeStart")}
          </Button>
        </HintedAction>
      )}
      {!showCodeForm && effectiveForgotHref !== null && (
        <Link href={effectiveForgotHref} variant="muted" className="self-center">
          {t("auth.login.forgotPassword")}
        </Link>
      )}
      {!showCodeForm && effectiveForgotHref !== null && (
        <Link
          href={appendFirstTimeFlag(effectiveForgotHref)}
          variant="muted"
          className="self-center"
        >
          {t("auth.login.firstTime")}
        </Link>
      )}
      {signupHref !== undefined && (
        <Link href={appendReturnTo(signupHref, returnTo)} variant="muted" className="self-center">
          {t("auth.signup.title")}
        </Link>
      )}
      {legalLinks !== undefined && legalLinks.length > 0 && (
        <nav
          data-testid="login-legal-links"
          className="flex items-center justify-center gap-3 pt-2 border-t border-border/50"
        >
          {legalLinks.map((link) => (
            <Link key={link.href} href={link.href} variant="muted" className="text-xs">
              {link.label}
            </Link>
          ))}
        </nav>
      )}
    </AuthCard>
  );
}

function LoginScreenContent(
  props: LoginScreenProps & { readonly loginOptions: LoginOptions | null },
): ReactNode {
  return props.confirmFor === undefined ? (
    <LoginScreenBody {...props} />
  ) : (
    <SignInConfirmForm {...props} target={props.confirmFor} />
  );
}

function LoginScreenWithQueriedOptions(props: LoginScreenProps): ReactNode {
  const { data, loading } = useQuery<LoginOptions>(
    AuthQueries.loginOptions,
    {},
    {
      enabled:
        props.forgotPasswordHref === undefined ||
        props.unlockAccountHref === undefined ||
        props.loginMethods === undefined ||
        props.passkey === undefined,
    },
  );
  // Which ways exist is only known with the answer; asking early would flash the password first.
  if (props.confirmFor !== undefined && loading) return null;
  return <LoginScreenContent {...props} loginOptions={data} />;
}

// Without a mounted dispatcher (standalone mounts, tests) the query is skipped
// and only explicit hrefs render.
export function LoginScreen(props: LoginScreenProps): ReactNode {
  const dispatcher = useOptionalDispatcher();
  return dispatcher === undefined ? (
    <LoginScreenContent {...props} loginOptions={null} />
  ) : (
    <LoginScreenWithQueriedOptions {...props} />
  );
}
