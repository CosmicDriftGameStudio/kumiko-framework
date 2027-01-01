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
import type { KnownLoginFailureReason, LoginFailure, LoginResponse } from "./auth-client.ts";
import { isPlausibleEmail, readLoginCodeLink } from "./auth-form-logic.ts";
import { AuthCard, AuthNotice, HintedAction, OrDivider } from "./auth-form-primitives.tsx";
import { DEFAULT_AUTH_PATHS, DEFAULT_FORGOT_PASSWORD_PATH } from "./auth-paths.ts";
import { appendReturnTo, followAfterLogin, readNextFromWindow } from "./auth-redirect.ts";
import { AuthQueries, DEFAULT_LOGIN_METHODS, type LoginMethod } from "./constants.ts";
import { LoginCodeForm } from "./login-code-form.tsx";
import { LoginFailureNotice, useVerificationResend } from "./login-failure-notice.tsx";
import type { LoginOptions } from "./login-options.tsx";
import { reasonToKey } from "./login-reason-key.ts";
import { appendFirstTimeFlag } from "./login-url.ts";
import { usePasskeyLoginCapability } from "./passkey-login-capability.tsx";
import { useSession } from "./session.tsx";
import { SignInConfirmForm, type SignInConfirmTarget } from "./sign-in-confirm-form.tsx";
import { passkeySignInAvailable, usePasskeyLogin } from "./use-passkey-login.ts";

const EMAIL_AUTOCOMPLETE_WITH_PASSKEY = "username webauthn";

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
   *  "Account locked?" link sits under the password field —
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

// An explicit href (or null for "no link") wins; unset follows what the server offers.
function resolveForgotHref(
  href: string | null | undefined,
  offeredByServer: boolean,
  basePath: string,
  returnTo: string | null,
): string | null {
  if (href === null) return null;
  if (href !== undefined) return appendReturnTo(href, returnTo);
  if (!offeredByServer) return null;
  return appendReturnTo(prependBasePath(DEFAULT_FORGOT_PASSWORD_PATH, basePath), returnTo);
}

function resolveUnlockHref(
  href: string | null | undefined,
  offeredByServer: boolean,
  basePath: string,
): string | null {
  if (href !== undefined) return href;
  return offeredByServer ? prependBasePath(DEFAULT_AUTH_PATHS.unlockAccount, basePath) : null;
}

function wasOpenedByCodeLink(): boolean {
  if (typeof window === "undefined") return false;
  return readLoginCodeLink(window.location.search, window.location.hash) !== null;
}

function PasswordLoginForm({
  email,
  password,
  onEmailChange,
  onPasswordChange,
  emailAutoComplete,
  submitting,
  submitLabel,
  onSubmit,
  passwordHelp,
  children,
}: {
  readonly email: string;
  readonly password: string;
  readonly onEmailChange: (email: string) => void;
  readonly onPasswordChange: (password: string) => void;
  readonly emailAutoComplete: string;
  readonly submitting: boolean;
  readonly submitLabel: string;
  readonly onSubmit: (e?: FormEvent) => void;
  readonly passwordHelp: ReactNode;
  readonly children: ReactNode;
}): ReactNode {
  const t = useTranslation();
  const { Form, Field, Input, Button } = usePrimitives();
  return (
    <Form onSubmit={onSubmit}>
      <Field id="login-email" label={t("auth.login.email")} required>
        <Input
          kind="email"
          id="login-email"
          name="login-email"
          value={email}
          onChange={onEmailChange}
          disabled={submitting}
          required
          autoComplete={emailAutoComplete}
        />
      </Field>
      <Field id="login-password" label={t("auth.login.password")} required>
        <Input
          kind="password"
          id="login-password"
          name="login-password"
          value={password}
          onChange={onPasswordChange}
          disabled={submitting}
          required
          autoComplete="current-password"
        />
      </Field>
      {passwordHelp}
      {children}
      <Button type="submit" loading={submitting} disabled={submitting}>
        {submitting ? t("auth.login.submitting") : submitLabel}
      </Button>
    </Form>
  );
}

function PasskeyErrorNotice({ error }: { readonly error: LoginFailure }): ReactNode {
  const t = useTranslation();
  const { key, params } = reasonToKey(error, "auth.login.passkeyFailed");
  return <AuthNotice tone="error">{t(key, params)}</AuthNotice>;
}

// The ways out when the password does not work, right under the field. With self-signup a
// first-time visitor has no account yet, so no password mail would reach them.
function PasswordHelpLinks({
  forgotHref,
  unlockHref,
  offersFirstTime,
}: {
  readonly forgotHref: string | null;
  readonly unlockHref: string | null;
  readonly offersFirstTime: boolean;
}): ReactNode {
  const t = useTranslation();
  const { Link } = usePrimitives();
  if (forgotHref === null && unlockHref === null) return null;
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {forgotHref !== null && <Link href={forgotHref}>{t("auth.login.forgotPassword")}</Link>}
      {forgotHref !== null && offersFirstTime && (
        <Link href={appendFirstTimeFlag(forgotHref)}>{t("auth.login.firstTime")}</Link>
      )}
      {unlockHref !== null && <Link href={unlockHref}>{t("auth.login.unlockAccount")}</Link>}
    </div>
  );
}

function LegalLinks({ links }: { readonly links: readonly AuthLegalLink[] }): ReactNode {
  const { Link } = usePrimitives();
  return (
    <nav
      data-testid="login-legal-links"
      className="flex items-center justify-center gap-3 pt-2 border-t border-border/50"
    >
      {links.map((link) => (
        <Link key={link.href} href={link.href} variant="muted" className="text-xs">
          {link.label}
        </Link>
      ))}
    </nav>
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
  const { Button, Link } = usePrimitives();
  const session = useSession();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<LoginFailure | null>(null);
  const resend = useVerificationResend(email);
  // Hides the resend button once the email input changes; otherwise resend
  // would silently go to the edited, possibly mistyped address.
  const [failedLoginEmail, setFailedLoginEmail] = useState<string | null>(null);
  const basePath = useBasePath();
  // The page the user was sent away from rides along so the reset or signup mail leads back to it.
  const returnTo = readNextFromWindow();
  const forgotHref = resolveForgotHref(
    forgotPasswordHref,
    loginOptions?.passwordReset === true,
    basePath,
    returnTo,
  );
  const unlockHref = resolveUnlockHref(
    unlockAccountHref,
    loginOptions?.accountUnlock === true,
    basePath,
  );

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

  const showFailure = (failure: LoginFailure): void => {
    setError(failure);
    setFailedLoginEmail(email);
  };

  const doSubmit = async (): Promise<void> => {
    abortAutofill();
    setPasskeyError(null);
    setSubmitting(true);
    setError(null);
    resend.reset();
    const keepCurrentPage = session.inputKeptOnSessionEnd === true;
    const res = await session.login({ email, password });
    setSubmitting(false);
    if (res.kind === "success") {
      if (!keepCurrentPage) followAfterLogin(res.data.landingPath, keepCurrentPageAfterLogin);
      return;
    }
    if (res.kind === "mfa-challenge") {
      if (onMfaChallenge) onMfaChallenge(res.challengeToken);
      else showFailure({ reason: "mfa_not_supported" satisfies KnownLoginFailureReason });
      return;
    }
    if (res.kind === "mfa-setup-required") {
      if (onMfaSetupRequired) onMfaSetupRequired(res.preauthSetupToken, email);
      else showFailure({ reason: "mfa_setup_required" satisfies KnownLoginFailureReason });
      return;
    }
    showFailure(res.error);
  };

  const onSubmit = (e?: FormEvent): void => {
    e?.preventDefault();
    void doSubmit();
  };

  const methods = loginMethods ?? loginOptions?.loginMethods ?? DEFAULT_LOGIN_METHODS;
  const offersPassword = methods.includes("password");
  const offersCode = methods.includes("code");
  // A mail link with a code always opens the code way, even if the password form is the default.
  const [codeChosen, setCodeChosen] = useState(() => (wasOpenedByCodeLink() ? true : null));
  const [sendCodeOnOpen, setSendCodeOnOpen] = useState(false);
  const showCodeForm = offersCode && (!offersPassword || (codeChosen ?? methods[0] === "code"));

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

  const passwordAlternatives = (
    <>
      {(passkeyButton !== null || offersCode) && <OrDivider />}
      {passkeyButton}
      {offersCode && (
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
    </>
  );

  return (
    <AuthCard title={title ?? t("auth.login.title")} subtitle={subtitle}>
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
        <PasswordLoginForm
          email={email}
          password={password}
          onEmailChange={setEmail}
          onPasswordChange={setPassword}
          emailAutoComplete={offersPasskey ? EMAIL_AUTOCOMPLETE_WITH_PASSKEY : "email"}
          submitting={submitting}
          submitLabel={submitLabel ?? t("auth.login.submit")}
          onSubmit={onSubmit}
          passwordHelp={
            <PasswordHelpLinks
              forgotHref={forgotHref}
              unlockHref={unlockHref}
              offersFirstTime={signupHref === undefined}
            />
          }
        >
          {session.signedOutReason === "session-ended" && (
            <AuthNotice tone="info">{t("auth.login.sessionEnded")}</AuthNotice>
          )}
          <LoginFailureNotice
            error={error}
            showResend={email.trim().length > 0 && email === failedLoginEmail}
            resend={resend}
          />
        </PasswordLoginForm>
      )}
      {passkeyError !== null && <PasskeyErrorNotice error={passkeyError} />}
      {!showCodeForm && passwordAlternatives}
      {signupHref !== undefined && (
        <Link href={appendReturnTo(signupHref, returnTo)} variant="muted" className="self-center">
          {t("auth.signup.title")}
        </Link>
      )}
      {legalLinks !== undefined && legalLinks.length > 0 && <LegalLinks links={legalLinks} />}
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
  if (loading && (props.confirmFor !== undefined || props.loginMethods === undefined)) return null;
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
