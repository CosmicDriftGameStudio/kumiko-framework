// LoginLinkScreen: the page a sign-in link opens. It redeems `?token=...` once on mount and sends the
// visitor on; when the link is unknown, used or expired it shows one sentence and a field that
// requests a fresh link by mail (the answer is the same for every address).

import { useOnKeyChange, usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { type ReactNode, useState } from "react";
import { loginWithLink, requestLoginLink } from "./auth-client.ts";
import { AuthCard, useUrlToken } from "./auth-form-primitives.tsx";
import { readReturnToFromWindow } from "./auth-redirect.ts";
import { EmailRequestScreen } from "./email-request-screen.tsx";

export type LoginLinkScreenProps = {
  /** Override for the URL token. Default: `?token=...`. */
  readonly token?: string;
  /** Where to go when neither the link nor the server names a landing page. Default "/". */
  readonly loggedInHref?: string;
  /** href for the "back to sign-in" link. Default "/login". */
  readonly loginHref?: string;
};

type Phase = "signing-in" | "expired";

export function LoginLinkScreen({
  token: tokenProp,
  loggedInHref = "/",
  loginHref = "/login",
}: LoginLinkScreenProps): ReactNode {
  const t = useTranslation();
  const { Link } = usePrimitives();
  const token = useUrlToken(tokenProp);
  const [redeemed, setPhase] = useState<Phase>("signing-in");
  // useOnKeyChange fires once per key, so a re-render or strict-mode remount cannot redeem the
  // single-use token twice. An empty token has nothing to redeem and goes straight to the form.
  useOnKeyChange(token === "" ? null : token, (key) => {
    void loginWithLink(key).then((result) => {
      if (result.kind !== "success") {
        setPhase("expired");
        return;
      }
      window.location.assign(readReturnToFromWindow() ?? result.data.landingPath ?? loggedInHref);
    });
  });
  const phase: Phase = token === "" ? "expired" : redeemed;

  if (phase === "signing-in") {
    return (
      <AuthCard title={t("auth.loginLink.title")}>
        <p className="text-sm text-muted-foreground" role="status">
          {t("auth.loginLink.signingIn")}
        </p>
        <Link href={loginHref} variant="muted">
          {t("auth.loginLink.backToLogin")}
        </Link>
      </AuthCard>
    );
  }

  return (
    <EmailRequestScreen
      title={t("auth.loginLink.expiredTitle")}
      loginHref={loginHref}
      fieldId="login-link-email"
      textKeys={{
        title: "auth.loginLink.expiredTitle",
        intro: "auth.loginLink.intro",
        email: "auth.loginLink.email",
        submit: "auth.loginLink.submit",
        submitting: "auth.loginLink.submitting",
        successTitle: "auth.loginLink.successTitle",
        successBody: "auth.loginLink.successBody",
        backToLogin: "auth.loginLink.backToLogin",
        rateLimitedWithMinutes: "auth.errors.rateLimitedRetry",
      }}
      submitEmail={(email) => requestLoginLink(email)}
    />
  );
}
