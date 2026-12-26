// Reads `?token=...` from the URL, auto-posts it on mount and shows success/error.
//
// Tokens can be single-use server-side (verify-email), so the once-guard keeps Strict Mode's
// double effect from showing an invalid-token error after a successful first call.

import { usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { AuthCard, textWithAddress, useUrlToken } from "./auth-form-primitives.tsx";
import { buildLoginRedirectUrl } from "./auth-redirect.ts";
import { LinkUnusable } from "./link-unusable.tsx";

export type TokenConfirmLabels = {
  readonly errorTitle: string;
  readonly missingToken: string;
  readonly goToLogin: string;
  readonly verifying: string;
  readonly successTitle: string;
  readonly successBody: string;
  readonly errorBody: string;
  /** Shown when `confirm` reports `signInRequired`. */
  readonly signIn?: { readonly title: string; readonly body: string; readonly action: string };
  /** Shown when `confirm` reports `retryable`: the link may still be valid, so it offers another attempt. */
  readonly retry?: { readonly title: string; readonly body: string; readonly action: string };
};

export type TokenConfirmScreenProps = {
  readonly title?: string | undefined;
  readonly token?: string | undefined;
  readonly loginHref: string;
  readonly confirm: (token: string) => Promise<{
    readonly ok: boolean;
    readonly signInRequired?: boolean;
    readonly retryable?: boolean;
    /** Replaces the address placeholder of `successBody`. */
    readonly address?: string;
  }>;
  readonly labels: TokenConfirmLabels;
};

type Status = "verifying" | "success" | "error" | "missing-token" | "sign-in" | "retry";

function statusOf(res: Awaited<ReturnType<TokenConfirmScreenProps["confirm"]>>): Status {
  if (res.ok) return "success";
  if (res.signInRequired) return "sign-in";
  return res.retryable ? "retry" : "error";
}

// The token was scrubbed from the address bar, so the way back from the login carries it again.
function loginHrefReturningHere(loginHref: string, token: string): string {
  const here = new URL(window.location.href);
  here.searchParams.set("token", token);
  return buildLoginRedirectUrl(loginHref, `${here.pathname}${here.search}`, here.origin);
}

export function TokenConfirmScreen({
  title,
  token: tokenProp,
  loginHref,
  confirm,
  labels,
}: TokenConfirmScreenProps): ReactNode {
  const t = useTranslation();
  const { Link, Button } = usePrimitives();
  const token = useUrlToken(tokenProp);
  const [status, setStatus] = useState<Status>(token === "" ? "missing-token" : "verifying");
  const [address, setAddress] = useState("");
  const startedRef = useRef(false);

  // biome-ignore lint/plugin: not yet converted to the framework hook set
  useEffect(() => {
    if (status !== "verifying") return;
    if (startedRef.current) return;
    startedRef.current = true;
    void (async () => {
      const res = await confirm(token);
      setAddress(res.address ?? "");
      setStatus(statusOf(res));
    })();
  }, [status, token, confirm]);

  if (status === "missing-token") {
    return (
      <LinkUnusable
        title={title ?? t("auth.linkUnusable.incompleteTitle")}
        reason={labels.missingToken}
        actionLabel={labels.goToLogin}
        actionHref={loginHref}
      />
    );
  }

  if (status === "verifying") {
    return (
      <AuthCard>
        <div className="p-6">
          <p className="text-sm text-muted-foreground" role="status">
            {labels.verifying}
          </p>
        </div>
      </AuthCard>
    );
  }

  if (status === "success") {
    return (
      <AuthCard title={title ?? labels.successTitle}>
        <p className="text-sm text-muted-foreground">
          {textWithAddress(labels.successBody, address)}
        </p>
        <Link href={loginHref} variant="button">
          {labels.goToLogin}
        </Link>
      </AuthCard>
    );
  }

  if (status === "sign-in" && labels.signIn !== undefined) {
    return (
      <AuthCard title={title ?? labels.signIn.title}>
        <p className="text-sm text-muted-foreground">{labels.signIn.body}</p>
        <Link href={loginHrefReturningHere(loginHref, token)} variant="button">
          {labels.signIn.action}
        </Link>
      </AuthCard>
    );
  }

  if (status === "retry" && labels.retry !== undefined) {
    return (
      <AuthCard title={title ?? labels.retry.title}>
        <p className="text-sm text-muted-foreground">{labels.retry.body}</p>
        <Button
          onClick={() => {
            startedRef.current = false;
            setStatus("verifying");
          }}
        >
          {labels.retry.action}
        </Button>
      </AuthCard>
    );
  }

  // status === "error"
  return (
    <LinkUnusable
      title={title ?? labels.errorTitle}
      reason={labels.errorBody}
      actionLabel={labels.goToLogin}
      actionHref={loginHref}
    />
  );
}
