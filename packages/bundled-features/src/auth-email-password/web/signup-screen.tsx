// SignupScreen — Magic-Link self-signup, Step 1.
//
// Form with an email input. Submission triggers /api/auth/signup-request
// (silent success, no account enumeration). The UI always shows a
// "email on its way" confirmation with a Resend button, even if the email
// is already registered (the server then sends the same email with the
// existing token from Redis, making the request idempotent).
//
// DefaultAuthPagesGate serves this screen at /signup; apps without that gate
// mount it themselves and make it anonymously reachable (AuthPathGate before
// AuthGate). An apex marketing site can route its "Start for free" link to
// the /signup path.

import {
  useLocale,
  useOptionalDispatcher,
  usePrimitives,
  useQuery,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { type FormEvent, type ReactNode, useState } from "react";
import { requestSignup } from "./auth-client.ts";
import { retryAfterMinutes } from "./auth-form-logic.ts";
import { ADDRESS_MARKER, AuthCard, AuthNotice, textWithAddress } from "./auth-form-primitives.tsx";
import { resolveReturnTo } from "./auth-redirect.ts";
import { AuthQueries } from "./constants.ts";
import { isPasswordlessApp, WithLoginOptions } from "./login-options.tsx";
import { hasLikelyAuthSession } from "./session.tsx";

export type SignupScreenProps = {
  readonly title?: string;
  readonly subtitle?: ReactNode;
  /** href for the "Already have an account?" link. App-specific; defaults to
   *  "/login". */
  readonly loginHref?: string;
  /** Page the activation mail should lead to after signup; defaults to the `returnTo` query
   *  parameter of this page. Unsafe values are dropped. */
  readonly returnTo?: string;
};

function HaveAccountLine({ loginHref }: { readonly loginHref: string }): ReactNode {
  const t = useTranslation();
  const { Link } = usePrimitives();
  return (
    <p className="text-center text-sm text-muted-foreground">
      {t("auth.signup.haveAccountPrompt")}{" "}
      <Link href={loginHref}>{t("auth.signup.haveAccountLink")}</Link>
    </p>
  );
}

function SignupScreenView({
  title,
  subtitle,
  loginHref = "/login",
  returnTo,
  registrationOpen,
  consentLabelKey,
  passwordless,
}: SignupScreenProps & {
  readonly registrationOpen: boolean | "unknown";
  /** Set when the server offers the marketing-consent checkbox. */
  readonly consentLabelKey: string | undefined;
  readonly passwordless: boolean;
}): ReactNode {
  const t = useTranslation();
  const { Form, Field, Input, Button } = usePrimitives();
  const locale = useLocale().locale();
  const [email, setEmail] = useState("");
  const [marketingConsent, setMarketingConsent] = useState(false);
  const consentToSend = consentLabelKey === undefined ? undefined : marketingConsent;
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const doSubmit = async (): Promise<void> => {
    setSubmitting(true);
    setError(null);
    try {
      const res = await requestSignup(
        email,
        undefined,
        resolveReturnTo(returnTo),
        consentToSend,
        locale,
      );
      if (res.ok) {
        setDone(true);
      } else if (res.error.reason === "rate_limited") {
        const minutes = retryAfterMinutes(res.error.retryAfterSeconds);
        setError(
          minutes !== undefined
            ? t("auth.errors.rateLimitedRetry", { minutes })
            : t("auth.errors.rateLimited"),
        );
      } else {
        setError(t("auth.errors.unknownError"));
      }
    } catch {
      setError(t("auth.errors.unknownError"));
    } finally {
      setSubmitting(false);
    }
  };

  const onSubmit = (e?: FormEvent): void => {
    e?.preventDefault();
    void doSubmit();
  };

  const onResend = async (): Promise<void> => {
    // Resend uses the same endpoint: the server returns the existing
    // token from Redis and sends a second email with the SAME
    // activation link, so the old email remains valid.
    setSubmitting(true);
    setError(null);
    try {
      await requestSignup(email, undefined, resolveReturnTo(returnTo), consentToSend, locale);
    } finally {
      setSubmitting(false);
    }
  };

  const effectiveTitle = title ?? t("auth.signup.title");

  if (registrationOpen === "unknown") {
    return (
      <AuthCard title={effectiveTitle} subtitle={subtitle}>
        {null}
      </AuthCard>
    );
  }

  if (!registrationOpen) {
    return (
      <AuthCard title={effectiveTitle} subtitle={subtitle}>
        <AuthNotice tone="info">{t("auth.signup.closed")}</AuthNotice>
        <HaveAccountLine loginHref={loginHref} />
      </AuthCard>
    );
  }

  return (
    <AuthCard title={effectiveTitle} subtitle={subtitle}>
      {done ? (
        <>
          <AuthNotice tone="success">
            <p className="font-medium text-foreground">{t("auth.signup.successTitle")}</p>
            <p className="mt-1">
              {textWithAddress(
                t(
                  passwordless ? "auth.signup.successBodyPasswordless" : "auth.signup.successBody",
                  {
                    email: ADDRESS_MARKER,
                  },
                ),
                email.trim(),
              )}
            </p>
          </AuthNotice>
          <Button variant="secondary" onClick={onResend} disabled={submitting}>
            {t("auth.signup.resend")}
          </Button>
          <HaveAccountLine loginHref={loginHref} />
        </>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {t(passwordless ? "auth.signup.introPasswordless" : "auth.signup.intro")}
          </p>
          <Form onSubmit={onSubmit}>
            <Field id="signup-email" label={t("auth.signup.email")} required>
              <Input
                kind="email"
                id="signup-email"
                name="signup-email"
                value={email}
                onChange={setEmail}
                disabled={submitting}
                required
                autoComplete="email"
              />
            </Field>
            {consentLabelKey !== undefined && (
              <Field id="signup-marketing-consent" label={t(consentLabelKey)}>
                <Input
                  kind="boolean"
                  id="signup-marketing-consent"
                  name="signup-marketing-consent"
                  value={marketingConsent}
                  onChange={setMarketingConsent}
                  disabled={submitting}
                />
              </Field>
            )}
            {error !== null && <AuthNotice tone="error">{error}</AuthNotice>}
            <Button type="submit" loading={submitting} disabled={submitting}>
              {submitting ? t("auth.signup.submitting") : t("auth.signup.submit")}
            </Button>
          </Form>
          <HaveAccountLine loginHref={loginHref} />
        </>
      )}
    </AuthCard>
  );
}

// Passwordless apps (loginMethods without "password") do not set a password after the mail link, so the texts must not promise one.
function SignupScreenBody(
  props: SignupScreenProps & {
    readonly registrationOpen: boolean | "unknown";
    readonly consentLabelKey?: string | undefined;
  },
): ReactNode {
  return (
    <WithLoginOptions>
      {(options) => (
        <SignupScreenView
          {...props}
          consentLabelKey={props.consentLabelKey}
          passwordless={isPasswordlessApp(options)}
        />
      )}
    </WithLoginOptions>
  );
}

type RegistrationStatus = {
  readonly enabled: boolean;
  readonly marketingConsent?: { readonly labelKey: string };
};

// A failed status query reads as open: signup-request itself stays the authority.
function SignupScreenWithQueriedStatus(props: SignupScreenProps): ReactNode {
  const { data, loading } = useQuery<RegistrationStatus>(AuthQueries.signupRegistrationStatus, {});
  const registrationOpen = loading && data === null ? "unknown" : data?.enabled !== false;
  return (
    <SignupScreenBody
      {...props}
      registrationOpen={registrationOpen}
      consentLabelKey={data?.marketingConsent?.labelKey}
    />
  );
}

function DefaultSignupRouteWithStatus({
  loginHref,
  children,
}: {
  readonly loginHref: string;
  readonly children: ReactNode;
}): ReactNode {
  const { data, loading, error } = useQuery<RegistrationStatus>(
    AuthQueries.signupRegistrationStatus,
    {},
  );
  // The query exists only when the server mounts signup; without it /signup does not belong to the FW.
  if (error !== null) return <>{children}</>;
  if (loading && data === null) return null;
  return (
    <SignupScreenBody
      loginHref={loginHref}
      registrationOpen={data?.enabled !== false}
      consentLabelKey={data?.marketingConsent?.labelKey}
    />
  );
}

// /signup route of the default auth pages: signed-in visitors land in the app,
// and an app whose server has no signup keeps its own /signup.
export function DefaultSignupRoute({
  loginHref,
  children,
}: {
  readonly loginHref: string;
  readonly children: ReactNode;
}): ReactNode {
  const dispatcher = useOptionalDispatcher();
  if (hasLikelyAuthSession()) return <>{children}</>;
  if (dispatcher === undefined) return <SignupScreenBody loginHref={loginHref} registrationOpen />;
  return (
    <DefaultSignupRouteWithStatus loginHref={loginHref}>{children}</DefaultSignupRouteWithStatus>
  );
}

// Without a mounted dispatcher (standalone mounts, tests) the status is not asked and the form shows.
export function SignupScreen(props: SignupScreenProps): ReactNode {
  const dispatcher = useOptionalDispatcher();
  return dispatcher === undefined ? (
    <SignupScreenBody {...props} registrationOpen />
  ) : (
    <SignupScreenWithQueriedStatus {...props} />
  );
}
