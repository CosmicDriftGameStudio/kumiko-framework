// ResetPasswordScreen reads `?token=...` from the URL and shows a field for
// the new password. Submission calls /api/auth/reset-password
// with the token. The server collapses all token-verification failures into
// one code (anti-enumeration), so the UI shows the unified "link invalid or
// expired" message.
//
// The token is read once via useUrlToken(): `?token=...` is read on mount and
// then scrubbed from the URL. Apps that need different behavior can pass a
// server-injected token through the `token` prop; the URL is then left intact.

import { usePrimitives, useSubmit, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { type FormEvent, type ReactNode, useState } from "react";
import { resetPassword } from "./auth-client.ts";
import { PASSWORD_MIN_LENGTH } from "./auth-form-logic.ts";
import { AuthCard, AuthNotice, useUrlToken } from "./auth-form-primitives.tsx";
import { DEFAULT_FORGOT_PASSWORD_PATH } from "./auth-paths.ts";
import { buildLoginRedirectUrl, readReturnToFromWindow } from "./auth-redirect.ts";
import { LinkUnusable } from "./link-unusable.tsx";

export type ResetPasswordScreenProps = {
  readonly title?: string;
  /** Override for the token from the URL. Apps that pass a token during
   * server-side rendering need this. Default: parsed from `?token=...` in
   * the URL. */
  readonly token?: string;
  /** href for the "Zum Login" link after success. Default "/login". */
  readonly loginHref?: string;
  /** Page that mails a new link. Default "/forgot-password". */
  readonly forgotPasswordHref?: string;
};

export function ResetPasswordScreen({
  title,
  token: tokenProp,
  loginHref = "/login",
  forgotPasswordHref = DEFAULT_FORGOT_PASSWORD_PATH,
}: ResetPasswordScreenProps): ReactNode {
  const t = useTranslation();
  const { Form, Field, Input, Button, Link } = usePrimitives();
  const token = useUrlToken(tokenProp);
  const [newPassword, setNewPassword] = useState("");
  const [linkDead, setLinkDead] = useState(false);
  const [done, setDone] = useState(false);
  const { submitting, error, setError, submit } = useSubmit(t("auth.errors.unknownError"));
  const [afterResetHref, setAfterResetHref] = useState(loginHref);

  const doSubmit = async (): Promise<void> => {
    setError(null);
    if (newPassword.length < PASSWORD_MIN_LENGTH) {
      setError(t("auth.resetPassword.tooShort"));
      return;
    }
    await submit(async () => {
      const res = await resetPassword(token, newPassword);
      if (!res.ok) {
        if (res.error.reason === "invalid_reset_token") {
          setLinkDead(true);
          return null;
        }
        if (res.error.reason === "rate_limited") return t("auth.errors.rateLimited");
        return t("auth.errors.unknownError");
      }
      const returnTo = readReturnToFromWindow();
      if (returnTo !== null) {
        setAfterResetHref(buildLoginRedirectUrl(loginHref, returnTo, window.location.origin));
      }
      setDone(true);
      return null;
    });
  };

  const onSubmit = (e?: FormEvent): void => {
    e?.preventDefault();
    void doSubmit();
  };

  const effectiveTitle = title ?? t("auth.resetPassword.title");

  // Without a token the form could only fail, so the dead link is said straight away.
  if (token === "" || linkDead) {
    return (
      <LinkUnusable
        title={linkDead ? undefined : t("auth.linkUnusable.incompleteTitle")}
        reason={t(linkDead ? "auth.errors.invalidResetToken" : "auth.linkUnusable.incomplete")}
        actionLabel={t("auth.linkUnusable.newLink")}
        actionHref={forgotPasswordHref}
      />
    );
  }

  return (
    <AuthCard title={effectiveTitle}>
      {done ? (
        <>
          <AuthNotice tone="success">
            <p className="font-medium text-foreground">{t("auth.resetPassword.successTitle")}</p>
            <p className="mt-1">{t("auth.resetPassword.successBody")}</p>
          </AuthNotice>
          <Link href={afterResetHref} variant="button">
            {t("auth.resetPassword.goToLogin")}
          </Link>
        </>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{t("auth.resetPassword.intro")}</p>
          <Form onSubmit={onSubmit}>
            <Field
              id="reset-new-password"
              label={t("auth.resetPassword.newPassword")}
              required
              description={t("auth.password.rule")}
            >
              <Input
                kind="password"
                id="reset-new-password"
                name="reset-new-password"
                value={newPassword}
                onChange={setNewPassword}
                disabled={submitting}
                required
                autoComplete="new-password"
              />
            </Field>
            {error !== null && <AuthNotice tone="error">{error}</AuthNotice>}
            <Button type="submit" loading={submitting} disabled={submitting}>
              {submitting ? t("auth.resetPassword.submitting") : t("auth.resetPassword.submit")}
            </Button>
          </Form>
        </>
      )}
    </AuthCard>
  );
}
