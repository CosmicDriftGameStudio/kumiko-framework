// InviteAcceptScreen — accepts tenant invitations through a magic link.
//
// Reads `?token=...` from the URL and selects a flow based on session state:
//   - Logged in with a matching email: one-click accept (Branch 1, via the
//     invite-accept dispatcher). For an email mismatch, show an error and a
//     "Sign in with a different account" link.
//   - Anonymous: the invite lookup preselects Branch 2 (login + accept) or Branch 3
//     (signup + accept), and the person can switch. Without that answer they choose first.
//
// Anti-enumeration: invalidInviteToken collapses token, user, and password
// failures into one code, using the same trade-off as reset.
//
// Auto-login: Branches 2 and 3 set cookies through the server, then the
// frontend redirects to loggedInHref. Branch 1 already has a session, but the
// frontend also redirects to loggedInHref so the invitee enters the new tenant.

import {
  useOptionalDispatcher,
  usePrimitives,
  useQuery,
  useSubmit,
  useTranslation,
} from "@cosmicdrift/kumiko-renderer";
import { type FormEvent, type ReactNode, useContext, useState } from "react";
import {
  inviteIntroPart,
  inviteRoleNameKey,
  isExplainedInviteRole,
} from "../../shared/web/index.ts";
import { csrfHeader, requestLoginCode } from "./auth-client.ts";
import { LOGIN_CODE_LENGTH, PASSWORD_MIN_LENGTH, resolvePostAuthHref } from "./auth-form-logic.ts";
import { AuthCard, AuthNotice, useUrlToken } from "./auth-form-primitives.tsx";
import { AuthErrors, AuthQueries } from "./constants.ts";
import { LinkUnusable } from "./link-unusable.tsx";
import { failureFromErrorField, isRecord, type LoginFailure } from "./login-failure.ts";
import { isPasswordlessApp, WithLoginOptions } from "./login-options.tsx";
import { reasonToKey } from "./login-screen.tsx";
import { SessionContext, UNAUTHENTICATED } from "./session.tsx";
import type { InviteInfo } from "./static-account.ts";

export type InviteAcceptScreenProps = {
  readonly title?: string;
  readonly token?: string;
  /** Where to redirect on success. Default "/" — multi-tenant apps can pass
   *  `(data) => "/${data.tenantId}/"`. Function-form receives the roles this
   *  flow grants in the target tenant; branch 1 reports the invitation's
   *  role, which for an existing member is not their full role set there.
   *  @deprecated Removed in 0.390.0. Configure auth.postAuthLanding on the server; its landingPath wins.
   *  Kept as fallback until 0.390.0. */
  readonly loggedInHref?:
    | string
    | ((args: { tenantId: string; roles: readonly string[] }) => string);
  /** Login href for "Mit anderem Account anmelden". Default "/login". */
  readonly loginHref?: string;
};

type Mode = "loggedin" | "anon-existing" | "anon-new";

const SIGNUP_COMPLETE_PATH = "/api/auth/invite-signup-complete";

// All three accept routes answer 200 with tenantId + the invitation role;
// the two session-minting branches additionally carry the stripped session
// roles. An MFA challenge is also a 200 and carries none of them.
type InviteAcceptMfaPending = {
  readonly tenantId?: undefined;
  readonly mfaRequired?: boolean;
  readonly mfaSetupRequired?: boolean;
};

type InviteAcceptSucceeded = {
  readonly tenantId: string;
  readonly role?: string;
  readonly user?: { readonly roles?: readonly string[] };
  // Present only when the server's auth.postAuthLanding resolver returned a
  // valid path — see auth-routes.ts.
  readonly landingPath?: string;
};

type InviteAcceptResponse = InviteAcceptMfaPending | InviteAcceptSucceeded;

function isMfaPending(data: InviteAcceptResponse): data is InviteAcceptMfaPending {
  return data.tenantId === undefined;
}

type InviteInfoState =
  | { readonly kind: "loading" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "invalid" }
  | { readonly kind: "ready"; readonly info: InviteInfo };

async function failureFromResponse(res: Response): Promise<LoginFailure> {
  if (res.status === 429) return { reason: "rate_limited" };
  const body: unknown = await res.json().catch(() => null);
  return failureFromErrorField(isRecord(body) ? body["error"] : undefined, "unknown_error");
}

function grantedRoles(data: InviteAcceptSucceeded): readonly string[] {
  if (data.user?.roles !== undefined) return data.user.roles;
  return data.role === undefined ? [] : [data.role];
}

// Without a mounted dispatcher (standalone mounts, tests) the lookup is skipped and the
// form behaves as before; so does any lookup failure except an invalid token.
function InviteAcceptWithLookup(props: InviteAcceptBodyProps): ReactNode {
  const { data, error, loading } = useQuery<InviteInfo>(
    AuthQueries.inviteInfo,
    { token: props.token },
    { enabled: props.token !== "" },
  );
  const inviteInfo: InviteInfoState =
    data !== null
      ? { kind: "ready", info: data }
      : error?.details?.["reason"] === AuthErrors.invalidInviteToken
        ? { kind: "invalid" }
        : loading
          ? { kind: "loading" }
          : { kind: "unavailable" };
  return <InviteAcceptBody {...props} inviteInfo={inviteInfo} />;
}

export function InviteAcceptScreen({
  token: tokenProp,
  ...rest
}: InviteAcceptScreenProps): ReactNode {
  const token = useUrlToken(tokenProp);
  const dispatcher = useOptionalDispatcher();
  return (
    <WithLoginOptions>
      {(options) => {
        const passwordless = isPasswordlessApp(options);
        return dispatcher === undefined ? (
          <InviteAcceptBody
            {...rest}
            token={token}
            passwordless={passwordless}
            inviteInfo={{ kind: "unavailable" }}
          />
        ) : (
          <InviteAcceptWithLookup {...rest} token={token} passwordless={passwordless} />
        );
      }}
    </WithLoginOptions>
  );
}

type InviteAcceptBodyProps = Omit<InviteAcceptScreenProps, "token"> & {
  readonly token: string;
  /** The app has no password login: new accounts get none, existing ones confirm with a mailed code. */
  readonly passwordless: boolean;
};

function InviteAcceptBody({
  title,
  token,
  loggedInHref = "/",
  loginHref = "/login",
  passwordless,
  inviteInfo,
}: InviteAcceptBodyProps & { readonly inviteInfo: InviteInfoState }): ReactNode {
  const t = useTranslation();
  const { Button } = usePrimitives();
  // NOT useSession(): InviteAcceptScreen is a public route (anon invite-links
  // are the documented use case) — useSession() throws without a
  // <SessionProvider> ancestor. Read the context directly and fall back to
  // the anonymous state when no provider wraps this screen (632/1).
  const session = useContext(SessionContext) ?? UNAUTHENTICATED;
  const [chosenMode, setMode] = useState<Mode | null>(null);
  const [typedEmail, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [codeRequestId, setCodeRequestId] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const { submitting, error, setError, submit } = useSubmit(t("auth.errors.unknownError"));
  const invitedEmail = inviteInfo.kind === "ready" ? inviteInfo.info.email : null;
  const email = invitedEmail ?? typedEmail;
  const hasAccount = inviteInfo.kind === "ready" ? inviteInfo.info.hasAccount : undefined;
  const lookedUpMode: Mode | null =
    hasAccount === undefined ? null : hasAccount ? "anon-existing" : "anon-new";
  const mode = chosenMode ?? (session.status === "authenticated" ? "loggedin" : lookedUpMode);

  const effectiveTitle = title ?? t("auth.inviteAccept.title");

  // The invitation is already consumed when the server answers with an MFA
  // challenge / setup requirement, but no session cookie was minted: send the
  // user to the login screen (now a member) instead of a tenant URL.
  const finishAccept = (data: InviteAcceptResponse): void => {
    if (isMfaPending(data)) {
      window.location.assign(loginHref);
      return;
    }
    window.location.assign(
      resolvePostAuthHref(data.landingPath, loggedInHref, {
        tenantId: data.tenantId,
        roles: grantedRoles(data),
      }),
    );
  };

  const postInviteAccept = (path: string, body: Record<string, string>): Promise<void> =>
    submit(async () => {
      // biome-ignore lint/plugin: not yet converted to the framework hook set
      const res = await fetch(path, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", ...csrfHeader() },
        body: JSON.stringify(body),
      });
      if (res.ok) {
        // @cast-boundary engine-payload — auth route JSON
        const data = (await res.json()) as InviteAcceptResponse;
        finishAccept(data);
        return null;
      }
      const failure = await failureFromResponse(res);
      // The link was fine when the page opened, so where the visitor typed something the server's
      // collapsed code means the credentials. A signed-in accept has no input that could be wrong.
      if (
        inviteInfo.kind === "ready" &&
        mode !== "loggedin" &&
        failure.reason === AuthErrors.invalidInviteToken
      ) {
        return t("auth.inviteAccept.failed");
      }
      const { key, params } =
        failure.reason === "validation_error"
          ? {
              // Only signup-complete validates a new password; the other paths reject a bad email or token.
              key:
                path === SIGNUP_COMPLETE_PATH
                  ? "auth.errors.passwordRejected"
                  : "auth.errors.invalidBody",
              params: undefined,
            }
          : reasonToKey(failure, "auth.errors.unknownError");
      return t(key, params);
    });

  const acceptLoggedIn = (): Promise<void> =>
    postInviteAccept("/api/auth/invite-accept", { token });

  const sendLoginCode = (): Promise<void> =>
    submit(async () => {
      const res = await requestLoginCode(email);
      if (res.ok) {
        setCode("");
        setCodeRequestId(res.requestId);
        return null;
      }
      const { key, params } = reasonToKey(res.error, "auth.errors.unknownError");
      return t(key, params);
    });

  const acceptAnonExisting = (): Promise<void> => {
    if (!passwordless) {
      return postInviteAccept("/api/auth/invite-accept-with-login", { token, email, password });
    }
    return codeRequestId === null
      ? sendLoginCode()
      : postInviteAccept("/api/auth/invite-accept-with-login", {
          token,
          email,
          requestId: codeRequestId,
          code,
        });
  };

  const acceptAnonNew = (): Promise<void> => {
    if (passwordless) return postInviteAccept(SIGNUP_COMPLETE_PATH, { token });
    if (password.length < PASSWORD_MIN_LENGTH) {
      setError(t("auth.resetPassword.tooShort"));
      return Promise.resolve();
    }
    return postInviteAccept(SIGNUP_COMPLETE_PATH, { token, password });
  };

  const onSubmit = (e?: FormEvent): void => {
    e?.preventDefault();
    if (mode === "loggedin") {
      void acceptLoggedIn();
      return;
    }
    if (mode === "anon-existing") {
      void acceptAnonExisting();
      return;
    }
    void acceptAnonNew();
  };

  if (token === "" || inviteInfo.kind === "invalid") {
    return (
      <LinkUnusable
        title={token === "" ? t("auth.linkUnusable.incompleteTitle") : undefined}
        reason={t(token === "" ? "auth.inviteAccept.incomplete" : "auth.errors.invalidInviteToken")}
        // Whoever was invited usually has no account yet, so signing in is not the way on.
        actionLabel={t("auth.inviteAccept.toggleExisting")}
        actionHref={loginHref}
        actionVariant="default"
      />
    );
  }

  const chooseMode = (next: Mode): void => {
    setMode(next);
    setPassword("");
    setCodeRequestId(null);
    setError(null);
  };

  return (
    <AuthCard title={effectiveTitle}>
      <InviteSummary info={inviteInfo.kind === "ready" ? inviteInfo.info : null} />

      {mode === null && inviteInfo.kind === "loading" ? null : mode === null ? (
        <>
          <Button onClick={() => chooseMode("anon-new")}>{t("auth.inviteAccept.toggleNew")}</Button>
          <Button variant="secondary" onClick={() => chooseMode("anon-existing")}>
            {t("auth.inviteAccept.toggleExisting")}
          </Button>
        </>
      ) : mode === "loggedin" ? (
        <LoggedInAcceptForm
          email={session.user?.email ?? ""}
          error={error}
          submitting={submitting}
          onSubmit={onSubmit}
          onUseOtherAccount={() => chooseMode("anon-existing")}
        />
      ) : (
        <CredentialsAcceptForm
          mode={mode}
          passwordless={passwordless}
          email={email}
          emailLocked={invitedEmail !== null}
          onEmail={setEmail}
          password={password}
          onPassword={setPassword}
          codeSent={codeRequestId !== null}
          code={code}
          onCode={setCode}
          error={error}
          submitting={submitting}
          onSubmit={onSubmit}
          onToggleMode={() => chooseMode(mode === "anon-existing" ? "anon-new" : "anon-existing")}
        />
      )}
    </AuthCard>
  );
}

// Who invites into what, in the words of the mail.
function InviteSummary({ info }: { readonly info: InviteInfo | null }): ReactNode {
  const t = useTranslation();
  if (info === null) {
    return <p className="text-sm text-muted-foreground">{t("auth.inviteAccept.intro")}</p>;
  }
  const { role } = info;
  const roleKey = role === undefined ? "" : inviteRoleNameKey(role);
  const roleName = role === undefined ? "" : t(roleKey);
  return (
    <>
      <p className="text-sm text-muted-foreground">
        {t(`auth.inviteAccept.${inviteIntroPart(info)}`, {
          inviter: info.inviterName ?? "",
          company: info.companyName ?? "",
        })}
        {/* A role without a translated name is left out rather than shown as its code name. */}
        {roleName !== roleKey && ` ${t("auth.inviteAccept.roleName", { role: roleName })}`}
      </p>
      {role !== undefined && isExplainedInviteRole(role) && (
        <p className="text-sm text-muted-foreground">{t(`auth.inviteAccept.role.${role}`)}</p>
      )}
    </>
  );
}

type AcceptFormState = {
  readonly error: string | null;
  readonly submitting: boolean;
  readonly onSubmit: (e?: FormEvent) => void;
};

function LoggedInAcceptForm({
  email,
  error,
  submitting,
  onSubmit,
  onUseOtherAccount,
}: AcceptFormState & {
  readonly email: string;
  readonly onUseOtherAccount: () => void;
}): ReactNode {
  const t = useTranslation();
  const { Form, Button } = usePrimitives();
  return (
    <Form onSubmit={onSubmit}>
      <p className="text-sm">{t("auth.inviteAccept.loggedInAs", { email })}</p>
      {error !== null && <AuthNotice tone="error">{error}</AuthNotice>}
      <Button type="submit" loading={submitting} disabled={submitting}>
        {submitting ? t("auth.inviteAccept.submitting") : t("auth.inviteAccept.acceptButton")}
      </Button>
      <Button type="button" variant="secondary" onClick={onUseOtherAccount}>
        {t("auth.inviteAccept.useOtherAccount")}
      </Button>
    </Form>
  );
}

function InviteEmailField({
  email,
  onEmail,
  disabled,
}: {
  readonly email: string;
  readonly onEmail: (value: string) => void;
  readonly disabled: boolean;
}): ReactNode {
  const t = useTranslation();
  const { Field, Input } = usePrimitives();
  return (
    <Field id="invite-email" label={t("auth.inviteAccept.email")} required>
      <Input
        kind="email"
        id="invite-email"
        name="invite-email"
        value={email}
        onChange={onEmail}
        disabled={disabled}
        required
        autoComplete="email"
      />
    </Field>
  );
}

function InvitePasswordField({
  mode,
  password,
  onPassword,
  disabled,
}: {
  readonly mode: Mode;
  readonly password: string;
  readonly onPassword: (value: string) => void;
  readonly disabled: boolean;
}): ReactNode {
  const t = useTranslation();
  const { Field, Input } = usePrimitives();
  return (
    <Field
      id="invite-password"
      label={t(
        mode === "anon-existing" ? "auth.inviteAccept.password" : "auth.inviteAccept.newPassword",
      )}
      required
    >
      <Input
        kind="password"
        id="invite-password"
        name="invite-password"
        value={password}
        onChange={onPassword}
        disabled={disabled}
        required
        autoComplete={mode === "anon-existing" ? "current-password" : "new-password"}
      />
    </Field>
  );
}

function InviteCodeField({
  code,
  onCode,
  disabled,
}: {
  readonly code: string;
  readonly onCode: (value: string) => void;
  readonly disabled: boolean;
}): ReactNode {
  const t = useTranslation();
  const { Field, Input } = usePrimitives();
  return (
    <>
      <AuthNotice tone="info">{t("auth.login.codeSent")}</AuthNotice>
      <Field id="invite-code" label={t("auth.login.codeLabel")} required>
        <Input
          kind="code"
          id="invite-code"
          name="invite-code"
          value={code}
          onChange={onCode}
          length={LOGIN_CODE_LENGTH}
          disabled={disabled}
          required
          autoFocus
          autoComplete="one-time-code"
        />
      </Field>
    </>
  );
}

// guard:dup-ok two-flag i18n key picker; the keys belong to the invite-accept form and share no logic with another repo's banner keys
function credentialsSubmitKey(
  submitting: boolean,
  existingAccount: boolean,
  waitingForCodeRequest: boolean,
):
  | "auth.inviteAccept.submitting"
  | "auth.login.codeSend"
  | "auth.inviteAccept.submit"
  | "auth.inviteAccept.submitNew" {
  if (submitting) return "auth.inviteAccept.submitting";
  if (waitingForCodeRequest) return "auth.login.codeSend";
  return existingAccount ? "auth.inviteAccept.submit" : "auth.inviteAccept.submitNew";
}

function credentialsHintKey(
  existingAccount: boolean,
  passwordless: boolean,
):
  | "auth.inviteAccept.existingHint"
  | "auth.inviteAccept.existingHintPasswordless"
  | "auth.inviteAccept.newHint"
  | "auth.inviteAccept.newHintPasswordless" {
  if (existingAccount) {
    return passwordless
      ? "auth.inviteAccept.existingHintPasswordless"
      : "auth.inviteAccept.existingHint";
  }
  return passwordless ? "auth.inviteAccept.newHintPasswordless" : "auth.inviteAccept.newHint";
}

function CredentialsAcceptForm({
  mode,
  passwordless,
  email,
  emailLocked,
  onEmail,
  password,
  onPassword,
  codeSent,
  code,
  onCode,
  error,
  submitting,
  onSubmit,
  onToggleMode,
}: AcceptFormState & {
  readonly mode: Mode;
  readonly passwordless: boolean;
  readonly email: string;
  readonly emailLocked: boolean;
  readonly onEmail: (value: string) => void;
  readonly password: string;
  readonly onPassword: (value: string) => void;
  readonly codeSent: boolean;
  readonly code: string;
  readonly onCode: (value: string) => void;
  readonly onToggleMode: () => void;
}): ReactNode {
  const t = useTranslation();
  const { Form, Button } = usePrimitives();
  const existingAccount = mode === "anon-existing";
  return (
    <Form onSubmit={onSubmit}>
      <p className="text-sm">{t(credentialsHintKey(existingAccount, passwordless))}</p>
      {emailLocked ? (
        <p className="text-sm">{t("auth.signupComplete.forAddress", { email })}</p>
      ) : (
        existingAccount && (
          <InviteEmailField email={email} onEmail={onEmail} disabled={submitting} />
        )
      )}
      {!passwordless && (
        <InvitePasswordField
          mode={mode}
          password={password}
          onPassword={onPassword}
          disabled={submitting}
        />
      )}
      {passwordless && existingAccount && codeSent && (
        <InviteCodeField code={code} onCode={onCode} disabled={submitting} />
      )}
      {error !== null && <AuthNotice tone="error">{error}</AuthNotice>}
      <Button type="submit" loading={submitting} disabled={submitting}>
        {t(
          credentialsSubmitKey(
            submitting,
            existingAccount,
            passwordless && existingAccount && !codeSent,
          ),
        )}
      </Button>
      <Button type="button" variant="secondary" onClick={onToggleMode}>
        {existingAccount ? t("auth.inviteAccept.toggleNew") : t("auth.inviteAccept.toggleExisting")}
      </Button>
    </Form>
  );
}
