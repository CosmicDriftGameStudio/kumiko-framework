// VerifyEmailScreen — reads `?token=...` from the URL and automatically sends it to
// /api/auth/verify-email on mount, then shows success/error. The server-side
// operation is idempotent (repeating it sets emailVerified=true again), so
// retries are safe. The link that moves an account to a new address opens the same page, but is
// redeemed by the signed-in account only.

import { useTranslation } from "@cosmicdrift/kumiko-renderer";
import type { ReactNode } from "react";
import { confirmEmailChange, requestEmailVerification, verifyEmail } from "./auth-client.ts";
import { ADDRESS_MARKER, useUrlToken } from "./auth-form-primitives.tsx";
import { EMAIL_CHANGE_TOKEN_PREFIX } from "./constants.ts";
import { EmailRequestScreen } from "./email-request-screen.tsx";
import { TokenConfirmScreen } from "./token-confirm-screen.tsx";

export type VerifyEmailScreenProps = {
  readonly title?: string;
  /** Override the token from the URL. Default: parsed from `?token=...`. */
  readonly token?: string;
  /** href for the "Zum Login" link. Default "/login". */
  readonly loginHref?: string;
};

// guard:dup-ok TokenConfirmScreen holds the logic; each screen only supplies its own literal label keys
export function VerifyEmailScreen({
  title,
  token: tokenProp,
  loginHref = "/login",
}: VerifyEmailScreenProps): ReactNode {
  const t = useTranslation();
  const token = useUrlToken(tokenProp);
  if (token.startsWith(EMAIL_CHANGE_TOKEN_PREFIX)) {
    return (
      <TokenConfirmScreen
        title={title}
        token={token}
        loginHref={loginHref}
        confirm={confirmEmailChange}
        labels={{
          errorTitle: t("auth.linkUnusable.title"),
          missingToken: t("auth.linkUnusable.incomplete"),
          goToLogin: t("auth.confirmEmailChange.continue"),
          verifying: t("auth.verifyEmail.verifying"),
          successTitle: t("auth.confirmEmailChange.successTitle"),
          successBody: t("auth.confirmEmailChange.successBody", { email: ADDRESS_MARKER }),
          errorBody: t("auth.confirmEmailChange.errorBody"),
          signIn: {
            title: t("auth.confirmEmailChange.signInTitle"),
            body: t("auth.confirmEmailChange.signInBody"),
            action: t("auth.confirmEmailChange.signIn"),
          },
          retry: {
            title: t("auth.confirmEmailChange.retryTitle"),
            body: t("auth.confirmEmailChange.retryBody"),
            action: t("auth.confirmEmailChange.retry"),
          },
        }}
      />
    );
  }
  if (token === "") {
    return (
      <EmailRequestScreen
        title={title}
        loginHref={loginHref}
        fieldId="verify-email-address"
        textKeys={{
          title: "auth.verifyEmail.incompleteTitle",
          intro: "auth.verifyEmail.incompleteIntro",
          email: "auth.requestUnlock.email",
          submit: "auth.verifyEmail.sendNewLink",
          submitting: "auth.requestUnlock.submitting",
          successTitle: "auth.requestUnlock.successTitle",
          successBody: "auth.verifyEmail.newLinkSent",
          backToLogin: "auth.verifyEmail.goToLogin",
          rateLimitedWithMinutes: "auth.requestUnlock.rateLimited",
        }}
        submitEmail={requestEmailVerification}
      />
    );
  }
  return (
    <TokenConfirmScreen
      title={title}
      token={token}
      loginHref={loginHref}
      confirm={verifyEmail}
      labels={{
        errorTitle: t("auth.linkUnusable.title"),
        missingToken: t("auth.linkUnusable.incomplete"),
        goToLogin: t("auth.verifyEmail.goToLogin"),
        verifying: t("auth.verifyEmail.verifying"),
        successTitle: t("auth.verifyEmail.successTitle"),
        successBody: t("auth.verifyEmail.successBody"),
        errorBody: t("auth.verifyEmail.errorBody"),
      }}
    />
  );
}
