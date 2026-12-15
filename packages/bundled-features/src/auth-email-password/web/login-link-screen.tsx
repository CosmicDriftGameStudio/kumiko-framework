// LoginLinkScreen: the page a sign-in link opens. Opening the page does not use the link: mail
// scanners (Safe Links and similar) load the page with its scripts and would burn the single-use
// token before the person clicks. Only the button redeems it, once per click; when the link is
// unknown, used or expired the page shows one sentence and a field that requests a fresh link by
// mail (the answer is the same for every address).

import { usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { type ReactNode, useRef, useState } from "react";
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

type Phase = "confirm" | "signing-in" | "expired";

export function LoginLinkScreen({
  token: tokenProp,
  loggedInHref = "/",
  loginHref = "/login",
}: LoginLinkScreenProps): ReactNode {
  const t = useTranslation();
  const { Button, Link } = usePrimitives();
  const token = useUrlToken(tokenProp);
  const [redeemPhase, setRedeemPhase] = useState<Phase>("confirm");
  // The ref closes the gap before the disabled button re-renders: a double click must not send
  // the single-use token twice.
  const redeemStartedRef = useRef(false);
  const phase: Phase = token === "" ? "expired" : redeemPhase;

  const redeem = (): void => {
    if (redeemStartedRef.current) return;
    redeemStartedRef.current = true;
    setRedeemPhase("signing-in");
    void loginWithLink(token).then(
      (result) => {
        if (result.kind !== "success") {
          setRedeemPhase("expired");
          return;
        }
        window.location.assign(readReturnToFromWindow() ?? result.data.landingPath ?? loggedInHref);
      },
      () => setRedeemPhase("expired"),
    );
  };

  if (phase !== "expired") {
    const signingIn = phase === "signing-in";
    return (
      <AuthCard title={t("auth.loginLink.title")}>
        <p className="text-sm text-muted-foreground">{t("auth.loginLink.confirmBody")}</p>
        <Button type="button" loading={signingIn} disabled={signingIn} onClick={redeem}>
          {signingIn ? t("auth.loginLink.signingIn") : t("auth.loginLink.confirm")}
        </Button>
        <Link href={loginHref} variant="muted">
          {t("auth.loginLink.backToLogin")}
        </Link>
      </AuthCard>
    );
  }

  return (
    <EmailRequestScreen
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
