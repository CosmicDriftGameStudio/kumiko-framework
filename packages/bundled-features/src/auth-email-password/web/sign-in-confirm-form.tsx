// What the sign-in confirmation window asks: only the way the person last signed in with. The
// address comes from the session, so there is no address field, registration or reset link.

import { useOnKeyChange, usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import type { SignInMethod } from "@cosmicdrift/kumiko-types/handlers";
import { type FormEvent, type ReactNode, useState } from "react";
import type { KnownLoginFailureReason, LoginFailure } from "./auth-client.ts";
import { AuthCard, AuthNotice, AuthTextAction } from "./auth-form-primitives.tsx";
import { DEFAULT_LOGIN_METHODS } from "./constants.ts";
import { LoginCodeForm } from "./login-code-form.tsx";
import type { LoginOptions } from "./login-options.tsx";
import { reasonToKey } from "./login-reason-key.ts";
import type { LoginScreenProps } from "./login-screen.tsx";
import { usePasskeyLoginCapability } from "./passkey-login-capability.tsx";
import { useSession } from "./session.tsx";
import { passkeySignInAvailable, usePasskeyLogin } from "./use-passkey-login.ts";

const WAY_PREFERENCE: readonly SignInMethod[] = ["password", "code", "passkey"];

function pickWay(
  offered: readonly SignInMethod[],
  lastUsed: SignInMethod | undefined,
): SignInMethod {
  if (lastUsed !== undefined && offered.includes(lastUsed)) return lastUsed;
  return WAY_PREFERENCE.find((way) => offered.includes(way)) ?? "password";
}

export type SignInConfirmTarget = {
  readonly email: string;
  readonly method?: SignInMethod | undefined;
};

type MfaHandlers = Pick<LoginScreenProps, "onMfaChallenge" | "onMfaSetupRequired">;

function FailureNotice({
  error,
  fallbackKey,
}: {
  readonly error: LoginFailure;
  readonly fallbackKey?: string;
}): ReactNode {
  const t = useTranslation();
  const { key, params } = reasonToKey(error, fallbackKey);
  return <AuthNotice tone="error">{t(key, params)}</AuthNotice>;
}

function ConfirmWithPasskey(): ReactNode {
  const t = useTranslation();
  const { Button, Text } = usePrimitives();
  const { refresh } = useSession();
  const [error, setError] = useState<LoginFailure | null>(null);
  const { signInWithButton } = usePasskeyLogin({
    capability: usePasskeyLoginCapability(),
    // Autofill needs an address field; here the prompt opens by itself.
    enabled: false,
    onSuccess: () => void refresh(),
    onFailure: setError,
  });
  const prompt = (): void => {
    setError(null);
    void signInWithButton();
  };
  useOnKeyChange("prompt", prompt);
  return (
    <>
      <Text variant="muted">{t("auth.confirm.passkeyHint")}</Text>
      <Button onClick={prompt}>{t("auth.confirm.passkey")}</Button>
      {error !== null && <FailureNotice error={error} fallbackKey="auth.login.passkeyFailed" />}
    </>
  );
}

function ConfirmWithPassword({
  email,
  onMfaChallenge,
  onMfaSetupRequired,
}: MfaHandlers & { readonly email: string }): ReactNode {
  const t = useTranslation();
  const { Form, Field, Input, Button } = usePrimitives();
  const { login } = useSession();
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<LoginFailure | null>(null);

  const fail = (reason: KnownLoginFailureReason): void => setError({ reason });
  const submit = async (): Promise<void> => {
    setSubmitting(true);
    setError(null);
    const result = await login({ email, password });
    setSubmitting(false);
    if (result.kind === "failure") setError(result.error);
    if (result.kind === "mfa-challenge") {
      if (onMfaChallenge) onMfaChallenge(result.challengeToken);
      else fail("mfa_not_supported");
    }
    if (result.kind === "mfa-setup-required") {
      if (onMfaSetupRequired) onMfaSetupRequired(result.preauthSetupToken, email);
      else fail("mfa_setup_required");
    }
  };

  return (
    <Form
      onSubmit={(e?: FormEvent) => {
        e?.preventDefault();
        void submit();
      }}
    >
      <Field id="confirm-password" label={t("auth.login.password")} required>
        <Input
          kind="password"
          id="confirm-password"
          name="confirm-password"
          value={password}
          onChange={setPassword}
          disabled={submitting}
          required
          autoFocus
          autoComplete="current-password"
        />
      </Field>
      {error !== null && <FailureNotice error={error} />}
      <Button type="submit" loading={submitting} disabled={submitting}>
        {submitting ? t("auth.login.submitting") : t("auth.confirm.submit")}
      </Button>
    </Form>
  );
}

function OtherWays({
  ways,
  onChoose,
}: {
  readonly ways: readonly SignInMethod[];
  readonly onChoose: (way: SignInMethod) => void;
}): ReactNode {
  const t = useTranslation();
  const { Button } = usePrimitives();
  const [open, setOpen] = useState(false);
  const [firstWay] = ways;
  if (firstWay === undefined) return null;
  // A single alternative is named right away, a menu with one entry would only add a click.
  if (ways.length === 1) {
    const insteadLabels: Readonly<Record<SignInMethod, string>> = {
      passkey: t("auth.confirm.passkeyInstead"),
      password: t("auth.login.codeUsePassword"),
      code: t("auth.login.codeStart"),
    };
    return (
      <AuthTextAction onClick={() => onChoose(firstWay)}>{insteadLabels[firstWay]}</AuthTextAction>
    );
  }
  if (!open) {
    return (
      <AuthTextAction onClick={() => setOpen(true)}>{t("auth.confirm.otherWay")}</AuthTextAction>
    );
  }
  const labels: Readonly<Record<SignInMethod, string>> = {
    passkey: t("auth.confirm.passkey"),
    password: t("auth.login.codeUsePassword"),
    code: t("auth.login.codeStart"),
  };
  return ways.map((way) => (
    <Button key={way} variant="secondary" onClick={() => onChoose(way)}>
      {labels[way]}
    </Button>
  ));
}

export function SignInConfirmForm({
  target,
  loginMethods,
  passkey,
  loginOptions,
  onMfaChallenge,
  onMfaSetupRequired,
}: MfaHandlers &
  Pick<LoginScreenProps, "loginMethods" | "passkey"> & {
    readonly target: SignInConfirmTarget;
    readonly loginOptions: LoginOptions | null;
  }): ReactNode {
  const t = useTranslation();
  const [chosen, setChosen] = useState<SignInMethod | null>(null);
  const offersPasskey = passkeySignInAvailable(
    usePasskeyLoginCapability(),
    passkey ?? loginOptions?.passkey === true,
  );
  const offered: readonly SignInMethod[] = [
    ...(offersPasskey ? (["passkey"] as const) : []),
    ...(loginMethods ?? loginOptions?.loginMethods ?? DEFAULT_LOGIN_METHODS),
  ];
  const way = chosen ?? pickWay(offered, target.method);
  const mfaHandlers: MfaHandlers = {
    ...(onMfaChallenge !== undefined && { onMfaChallenge }),
    ...(onMfaSetupRequired !== undefined && { onMfaSetupRequired }),
  };
  return (
    <AuthCard subtitle={t("auth.confirm.subtitle", { email: target.email })}>
      {way === "passkey" && <ConfirmWithPasskey />}
      {way === "password" && <ConfirmWithPassword email={target.email} {...mfaHandlers} />}
      {way === "code" && (
        <LoginCodeForm initialEmail={target.email} addressFixed sendOnMount {...mfaHandlers} />
      )}
      <OtherWays key={way} ways={offered.filter((other) => other !== way)} onChoose={setChosen} />
    </AuthCard>
  );
}
