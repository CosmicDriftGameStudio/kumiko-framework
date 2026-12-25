// LoginLinkScreen: the page a sign-in link opens. Opening the page does not use the link: mail
// scanners (Safe Links and similar) load the page with its scripts and would burn the single-use
// token before the person clicks. Only the button redeems it, once per click, except for a link
// issued with redeemOnOpen (the app redirected the browser here itself); when the link is
// unknown, used or expired the page shows one sentence and a field that requests a fresh link by
// mail (the answer is the same for every address).

import {
  useLocale,
  useOnKeyChange,
  usePrimitives,
  useSubmit,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { type ReactNode, useCallback, useRef, useState } from "react";
import {
  fetchLoginLinkInfo,
  type LoginLinkInfo,
  loginWithLink,
  requestLoginLink,
  requestLoginLinkByToken,
} from "./auth-client.ts";
import { AuthCard, AuthNotice, useUrlToken } from "./auth-form-primitives.tsx";
import { readReturnToFromWindow } from "./auth-redirect.ts";
import { EmailRequestScreen } from "./email-request-screen.tsx";
import { type LoginLinkPrefill, readLoginLinkPrefill } from "./login-link-prefill.ts";

export type LoginLinkScreenProps = {
  /** Override for the URL token. Default: `?token=...`. */
  readonly token?: string;
  /** Where to go when neither the link nor the server names a landing page. Default "/". */
  readonly loggedInHref?: string;
  /** href for the "back to sign-in" link. Default "/login". */
  readonly loginHref?: string;
};

type Phase = "confirm" | "signing-in" | "expired";

type InfoState =
  | { readonly kind: "unavailable" }
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly info: LoginLinkInfo };

type LoginLinkBodyProps = Required<Omit<LoginLinkScreenProps, "token">> & {
  readonly token: string;
  readonly prefill: LoginLinkPrefill;
  readonly infoState: InfoState;
  readonly refetchInfo: () => void;
};

export function LoginLinkScreen({
  token: tokenProp,
  loggedInHref = "/",
  loginHref = "/login",
}: LoginLinkScreenProps): ReactNode {
  const token = useUrlToken(tokenProp);
  const [prefill] = useState(readLoginLinkPrefill);
  const props = { loggedInHref, loginHref, token, prefill };
  return token === "" ? (
    <LoginLinkBody {...props} infoState={{ kind: "unavailable" }} refetchInfo={() => undefined} />
  ) : (
    <LoginLinkWithInfo {...props} />
  );
}

// A failed lookup leaves the page as it was before the lookup existed.
function LoginLinkWithInfo(
  props: Omit<LoginLinkBodyProps, "infoState" | "refetchInfo">,
): ReactNode {
  const [infoState, setInfoState] = useState<InfoState>({ kind: "loading" });
  const { token } = props;
  const load = useCallback(() => {
    void fetchLoginLinkInfo(token).then((info) =>
      setInfoState(info === null ? { kind: "unavailable" } : { kind: "ready", info }),
    );
  }, [token]);
  useOnKeyChange(token, load);
  return <LoginLinkBody {...props} infoState={infoState} refetchInfo={load} />;
}

function formatUntil(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short" }).format(
    new Date(iso),
  );
}

function LoginLinkBody({
  token,
  prefill,
  loggedInHref,
  loginHref,
  infoState,
  refetchInfo,
}: LoginLinkBodyProps): ReactNode {
  const t = useTranslation();
  const locale = useLocale().locale();
  const { Button, Link } = usePrimitives();
  const [redeemPhase, setRedeemPhase] = useState<Phase>("confirm");
  // The ref closes the gap before the disabled button re-renders: a double click must not send
  // the single-use token twice.
  const redeemStartedRef = useRef(false);
  const info = infoState.kind === "ready" ? infoState.info : undefined;
  const phase: Phase = token === "" || info?.state === "expired" ? "expired" : redeemPhase;

  const redeem = (): void => {
    if (redeemStartedRef.current) return;
    redeemStartedRef.current = true;
    setRedeemPhase("signing-in");
    void loginWithLink(token).then(
      (result) => {
        if (result.kind !== "success") {
          setRedeemPhase("expired");
          refetchInfo();
          return;
        }
        window.location.assign(readReturnToFromWindow() ?? result.data.landingPath ?? loggedInHref);
      },
      () => setRedeemPhase("expired"),
    );
  };

  const redeemsOnOpen = info?.state === "valid" && info.redeemOnOpen === true;
  useOnKeyChange(redeemsOnOpen ? token : null, redeem);

  if (phase !== "expired" && redeemsOnOpen) {
    return (
      <AuthCard title={info.appName ?? t("auth.loginLink.title")}>
        <p role="status" className="text-sm text-muted-foreground">
          {t("auth.loginLink.oneMoment")}
        </p>
      </AuthCard>
    );
  }

  if (phase !== "expired" && infoState.kind === "loading") {
    return (
      <AuthCard title={t("auth.loginLink.title")}>
        <Button type="button" loading disabled>
          {t("auth.loginLink.confirm")}
        </Button>
      </AuthCard>
    );
  }

  if (phase !== "expired" && info?.state === "valid") {
    const signingIn = phase === "signing-in";
    return (
      <AuthCard title={info.appName ?? t("auth.loginLink.title")}>
        {info.accountName !== undefined && (
          <p className="text-base font-medium">
            {t("auth.loginLink.signingInAs", { name: info.accountName })}
          </p>
        )}
        <p className="text-sm text-muted-foreground">{t(info.reasonKey)}</p>
        <Button
          type="button"
          className="h-12 w-full text-base"
          loading={signingIn}
          disabled={signingIn}
          onClick={redeem}
        >
          {signingIn ? t("auth.loginLink.signingIn") : t("auth.loginLink.enter")}
        </Button>
        <p className="text-center text-sm text-muted-foreground">
          {t("auth.loginLink.passwordless")}
        </p>
        <p className="text-sm text-muted-foreground">
          {t("auth.loginLink.validUntil", { until: formatUntil(info.expiresAt, locale) })}
        </p>
        <Link href={loginHref} variant="muted">
          {t("auth.loginLink.backToLogin")}
        </Link>
      </AuthCard>
    );
  }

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

  return <ExpiredLinkView token={token} info={info} loginHref={loginHref} prefill={prefill} />;
}

function ExpiredLinkView({
  token,
  info,
  loginHref,
  prefill,
}: {
  readonly token: string;
  readonly prefill: LoginLinkPrefill;
  readonly info: LoginLinkInfo | undefined;
  readonly loginHref: string;
}): ReactNode {
  if (info?.state === "expired" && info.maskedEmail !== undefined) {
    return (
      <NewLinkOffer
        token={token}
        appName={info.appName}
        maskedEmail={info.maskedEmail}
        loginHref={loginHref}
        source={prefill.source}
      />
    );
  }

  // Without a token nobody followed a dead link: a mail or a page points here to sign in by email.
  const hadLink = token !== "";
  return (
    <EmailRequestScreen
      loginHref={loginHref}
      fieldId="login-link-email"
      textKeys={{
        title: hadLink ? "auth.loginLink.expiredTitle" : "auth.loginLink.requestTitle",
        intro: hadLink ? "auth.loginLink.intro" : "auth.loginLink.requestIntro",
        email: "auth.loginLink.email",
        submit: hadLink ? "auth.loginLink.submit" : "auth.loginLink.requestSubmit",
        submitting: "auth.loginLink.submitting",
        successTitle: "auth.loginLink.successTitle",
        successBody: hadLink ? "auth.loginLink.successBody" : "auth.loginLink.requestSuccessBody",
        backToLogin: "auth.loginLink.backToLogin",
        rateLimitedWithMinutes: "auth.errors.rateLimitedRetry",
      }}
      {...(prefill.email !== undefined && { initialEmail: prefill.email })}
      submitEmail={(email) => requestLoginLink(email, prefill.source)}
    />
  );
}

// The link is dead but was real: one click sends a new one to the address it belonged to.
function NewLinkOffer({
  token,
  appName,
  maskedEmail,
  loginHref,
  source,
}: {
  readonly source: string | undefined;
  readonly token: string;
  readonly appName: string | undefined;
  readonly maskedEmail: string;
  readonly loginHref: string;
}): ReactNode {
  const t = useTranslation();
  const { Button, Link } = usePrimitives();
  const [sent, setSent] = useState(false);
  const { submitting: sending, error, submit } = useSubmit(t("auth.errors.unknownError"));

  const send = (): void => {
    if (sending) return;
    void submit(async () => {
      const res = await requestLoginLinkByToken(token, source);
      if (res.ok) {
        setSent(true);
        return null;
      }
      return res.error.reason === "rate_limited"
        ? t("auth.errors.rateLimited")
        : t("auth.errors.unknownError");
    });
  };

  return (
    <AuthCard title={appName ?? t("auth.loginLink.expiredTitle")}>
      {sent ? (
        <AuthNotice tone="success">
          <p className="font-medium text-foreground">{t("auth.loginLink.successTitle")}</p>
          <p className="mt-1">{t("auth.loginLink.sentTo", { email: maskedEmail })}</p>
        </AuthNotice>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{t("auth.loginLink.endedBody")}</p>
          {error !== null && <AuthNotice tone="error">{error}</AuthNotice>}
          <Button
            type="button"
            className="h-12 w-full text-base"
            loading={sending}
            disabled={sending}
            onClick={send}
          >
            {t("auth.loginLink.sendNew")}
          </Button>
        </>
      )}
      <Link href={loginHref} variant="muted">
        {t("auth.loginLink.backToLogin")}
      </Link>
    </AuthCard>
  );
}
