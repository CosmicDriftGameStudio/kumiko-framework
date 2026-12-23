import { usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { type ReactNode, useState } from "react";
import { type LoginFailure, requestEmailVerification } from "./auth-client.ts";
import { AuthNotice } from "./auth-form-primitives.tsx";
import { reasonToKey } from "./login-reason-key.ts";

// Resend state for the confirmation mail offered under the error banner on reason=email_not_verified.
type ResendStatus =
  | { readonly kind: "idle" }
  | { readonly kind: "sending" }
  | { readonly kind: "success" }
  | { readonly kind: "rateLimited" }
  | { readonly kind: "error" };

type VerificationResend = {
  readonly status: ResendStatus;
  readonly send: () => Promise<void>;
  readonly reset: () => void;
};

export function useVerificationResend(email: string): VerificationResend {
  const [status, setStatus] = useState<ResendStatus>({ kind: "idle" });
  // requestEmailVerification answers 200 even for unknown users, so no
  // anti-enumeration branching is needed; only 429 gets its own hint.
  const send = async (): Promise<void> => {
    setStatus({ kind: "sending" });
    try {
      const res = await requestEmailVerification(email);
      if (res.ok) setStatus({ kind: "success" });
      else setStatus({ kind: res.error.reason === "rate_limited" ? "rateLimited" : "error" });
    } catch {
      setStatus({ kind: "error" });
    }
  };
  return { status, send, reset: () => setStatus({ kind: "idle" }) };
}

export function LoginFailureNotice({
  error,
  showResend,
  resend,
  unlockHref,
}: {
  readonly error: LoginFailure | null;
  readonly showResend: boolean;
  readonly resend: VerificationResend;
  readonly unlockHref: string | null;
}): ReactNode {
  const t = useTranslation();
  const { Button, Link } = usePrimitives();
  if (resend.status.kind === "success") {
    // Own key: the error's alert element is replaced, not rewritten in place for screen readers.
    return (
      <AuthNotice key="resent" tone="success">
        {t("auth.login.resendSuccess")}
      </AuthNotice>
    );
  }
  if (error === null) return null;
  const { key, params } = reasonToKey(error);
  const sending = resend.status.kind === "sending";
  return (
    <AuthNotice tone="error">
      <div className="flex flex-col gap-1">
        <span>{t(key, params)}</span>
        {error.reason === "email_not_verified" && showResend && (
          <span className="self-start">
            <Button variant="link" onClick={() => void resend.send()} disabled={sending}>
              {sending ? t("auth.login.submitting") : t("auth.login.resendVerification")}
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
        {resend.status.kind === "rateLimited" && (
          <span className="text-xs">{t("auth.login.resendRateLimited")}</span>
        )}
        {resend.status.kind === "error" && (
          <span className="text-xs">{t("auth.login.resendError")}</span>
        )}
      </div>
    </AuthNotice>
  );
}
