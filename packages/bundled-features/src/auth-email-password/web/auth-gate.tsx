// Auth gate: renders the LoginScreen while the session status is
// "unauthenticated" and the children otherwise. "loading" shows a
// minimal placeholder—the initial refresh usually completes in <100ms,
// so a spinner would be excessive.
//
// The makeAuthGate factory closes over the LoginScreen component so the
// gate matches the ClientFeatureDefinition signature (only a `{ children }`
// prop). This lets the sample configure a custom login screen without
// replacing the gate.

import {
  type FreshSignInHandler,
  stripBasePath,
  useBasePath,
  useFreshSignInHandler,
  useLocale,
} from "@cosmicdrift/kumiko-renderer";
import { NOTIFICATION_TENANT_PARAM } from "@cosmicdrift/kumiko-types/in-app-notification-types";
import { type ComponentType, type ReactNode, useEffect, useMemo, useState } from "react";
import { DEFAULT_LOGIN_PATH } from "./auth-paths.ts";
import { assertNavigableUrl, buildLoginRedirectUrl, followAfterLogin } from "./auth-redirect.ts";
import { LinkedTenantScreen } from "./linked-tenant-screen.tsx";
import { LoginScreen, type LoginScreenProps } from "./login-screen.tsx";
import type { LoginUrlBuilder } from "./login-url.ts";

export type { LoginUrlBuilder };

import { keepsAppMountedAfterLogin, SessionProvider, useSession } from "./session.tsx";
import { SessionBootstrapErrorScreen } from "./session-bootstrap-error.tsx";
import { SignInConfirmation } from "./sign-in-confirmation.tsx";

// Generic — NOT auth-mfa's MfaVerifyScreenProps directly, so this feature
// stays unaware of auth-mfa's concrete shape (same coupling direction as
// login.write.ts's mfaStatusChecker callback on the server side). Apps
// wire auth-mfa's MfaVerifyScreen in here via EmailPasswordClientOptions.
export type MfaVerifyComponentProps = {
  readonly challengeToken: string;
  readonly onSuccess?: (landingPath?: string) => void;
  readonly onCancel?: () => void;
  /** Where onCancel leads when it is not the sign-in. */
  readonly cancelLabel?: string;
};

// Same coupling reasoning as MfaVerifyComponentProps above — generic, not
// auth-mfa's MfaSetupPreauthScreenProps directly. Apps wire auth-mfa's
// MfaSetupPreauthScreen in here via EmailPasswordClientOptions.
export type MfaSetupComponentProps = {
  readonly preauthSetupToken: string;
  readonly accountLabel: string;
  readonly onSuccess?: (landingPath?: string) => void;
  readonly onCancel?: () => void;
  /** Where onCancel leads when it is not the sign-in. */
  readonly cancelLabel?: string;
};

export type LoginRouteProps = {
  /** The gate shows the login on a deep link: after login (and MFA) only `next` is followed, not the postAuthLanding. */
  readonly keepCurrentPageAfterLogin?: boolean;
  /** Confirmation mode (see LoginScreenProps.confirmFor). */
  readonly confirmFor?: LoginScreenProps["confirmFor"];
};

export type LoginRouteOptions = {
  readonly loginScreen?: ComponentType<LoginScreenProps>;
  readonly loginScreenProps?: LoginScreenProps;
  readonly mfaVerifyScreen?: ComponentType<MfaVerifyComponentProps>;
  readonly mfaSetupScreen?: ComponentType<MfaSetupComponentProps>;
  /** Called once the session becomes authenticated. makeAuthGate ignores
   *  this (it renders `children` on its own authenticated branch instead);
   *  standalone routes — no parent gate, e.g. an anonymous apex/marketing
   *  surface — use it to redirect. */
  readonly onAuthenticated?: () => void;
};

// The one sanctioned way to render a login flow that correctly completes
// an MFA challenge — makeAuthGate below is just this wrapped for the
// `{ children }` gate shape. Also exported directly for apps that render
// their own standalone login route outside any gate (createPublicSurface
// apex pages stack providers, not gates — see auth-mount.tsx recipes).
// Handing an app raw LoginScreen + telling it to hand-roll the challenge-
// token swap itself is exactly how the login-time MFA step went missing in a
// real apex surface; this prevents the *most common* version of that mistake.
// MFA still only actually works once a consumer wires `mfaVerifyScreen` —
// omitting it is a silent no-MFA fallback, not something this route can catch
// on its own (auth-mfa is a separate, optional package).
export function createLoginRoute(opts: LoginRouteOptions = {}): ComponentType<LoginRouteProps> {
  const LoginComponent = opts.loginScreen ?? LoginScreen;
  const MfaVerifyComponent = opts.mfaVerifyScreen;
  const MfaSetupComponent = opts.mfaSetupScreen;

  // biome-ignore lint/correctness/noComponentHookFactories: setup-time factory (module scope or makeAuthGate); the route takes no props, so opts are bound here
  function LoginRoute({
    keepCurrentPageAfterLogin = false,
    confirmFor,
  }: LoginRouteProps): ReactNode {
    const session = useSession();
    const { status, refresh, bootstrapFailure, logout } = session;
    const keepsApp = keepsAppMountedAfterLogin(session);
    const { onAuthenticated } = opts;
    // Pending challenge-token from LoginScreen's onMfaChallenge. Lives here
    // (not in SessionState) because it's a UI-only transition — the server
    // never considers this session authenticated until verify succeeds.
    const [challengeToken, setChallengeToken] = useState<string | null>(null);
    const [setupRequest, setSetupRequest] = useState<{
      readonly preauthSetupToken: string;
      readonly accountLabel: string;
    } | null>(null);

    // biome-ignore lint/plugin: not yet converted to the framework hook set
    useEffect(() => {
      if (status === "authenticated") onAuthenticated?.();
    }, [status]);

    if (status === "loading") {
      return (
        <div className="min-h-screen flex items-center justify-center text-muted-foreground text-sm" />
      );
    }
    if (status === "error" && bootstrapFailure !== null) {
      return (
        <SessionBootstrapErrorScreen
          failure={bootstrapFailure}
          onRetry={refresh}
          onSignOut={logout}
        />
      );
    }
    // A standalone mount (no parent gate, no onAuthenticated wired — e.g. an
    // apex/marketing surface that just places <LoginRoute /> directly) has no
    // way to navigate away once authenticated. Blanking the page there is a
    // regression against the old raw LoginScreen (which had no session check
    // at all); fall through to the form instead. A route WITH onAuthenticated
    // still returns null and trusts the effect above to redirect.
    if (status === "authenticated" && onAuthenticated) return null;
    if (challengeToken !== null && MfaVerifyComponent) {
      return (
        <MfaVerifyComponent
          challengeToken={challengeToken}
          onSuccess={(landingPath) => {
            setChallengeToken(null);
            // A kept app stays where it is; navigating would drop the unsaved input.
            if (!keepsApp) followAfterLogin(landingPath, keepCurrentPageAfterLogin);
          }}
          onCancel={() => setChallengeToken(null)}
        />
      );
    }
    // Pending preauthSetupToken from LoginScreen's onMfaSetupRequired. Same
    // reasoning as challengeToken — a UI-only transition, not session state.
    if (setupRequest !== null && MfaSetupComponent) {
      return (
        <MfaSetupComponent
          preauthSetupToken={setupRequest.preauthSetupToken}
          accountLabel={setupRequest.accountLabel}
          onSuccess={(landingPath) => {
            // MfaSetupPreauthScreen has no session to refresh itself with
            // (it runs pre-auth) — the gate owns the session, so it refreshes.
            // refresh() never rejects: a failed refresh surfaces as status
            // "error" (bootstrap error screen with retry), so only the
            // success path needs to clear setupRequest.
            void refresh().then(() => {
              setSetupRequest(null);
              if (!keepsApp) followAfterLogin(landingPath, keepCurrentPageAfterLogin);
            });
          }}
          onCancel={() => setSetupRequest(null)}
        />
      );
    }
    return (
      <LoginComponent
        keepCurrentPageAfterLogin={keepCurrentPageAfterLogin}
        {...opts.loginScreenProps}
        {...(confirmFor !== undefined && { confirmFor })}
        onMfaChallenge={
          MfaVerifyComponent ? setChallengeToken : opts.loginScreenProps?.onMfaChallenge
        }
        onMfaSetupRequired={
          MfaSetupComponent
            ? (preauthSetupToken, accountLabel) =>
                setSetupRequest({ preauthSetupToken, accountLabel })
            : opts.loginScreenProps?.onMfaSetupRequired
        }
      />
    );
  }
  return LoginRoute;
}

export type AuthGateOptions = LoginRouteOptions & {
  /** Login page outside the SPA (root-relative path or http(s) URL), or a function
   *  that builds it per locale. Unauthenticated visitors are sent there with
   *  `next=<current path>` (a string gets `next` appended; a function decides itself).
   *  On the login route itself the gate renders the built-in login screen instead. */
  readonly loginUrl?: string | LoginUrlBuilder;
};

export type SessionAuthGateOptions = AuthGateOptions & {
  /** Where logout navigates to (root-relative path or http(s) URL). Without it, logout reloads the page. */
  readonly postLogoutUrl?: string;
};

type LoginRedirect =
  { readonly kind: "on-login-route" } | { readonly kind: "redirect"; readonly url: string };

// @internal — exported for unit tests only.
export function resolveLoginRedirect(
  loginUrl: string | LoginUrlBuilder,
  locale: string,
  { origin, pathname, search, hash }: Pick<Location, "origin" | "pathname" | "search" | "hash">,
): LoginRedirect {
  const returnPath = `${pathname}${search}${hash}`;
  const target = typeof loginUrl === "function" ? loginUrl(locale, returnPath) : loginUrl;
  if (typeof loginUrl === "function") assertNavigableUrl(target, "loginUrl()");
  // Compared before `next` is appended: the target always differs from the current
  // URL once it carries next, so a gate mounted on the login page itself would loop.
  const loginLocation = new URL(target, origin);
  if (loginLocation.origin === origin && loginLocation.pathname === pathname) {
    return { kind: "on-login-route" };
  }
  return {
    kind: "redirect",
    url:
      typeof loginUrl === "function" ? target : buildLoginRedirectUrl(target, returnPath, origin),
  };
}

const declineFreshSignIn: FreshSignInHandler = () => Promise.resolve(false);

// A throwing loginUrl builder must not take the whole app tree down in render;
// null falls through to the built-in login screen.
function resolveLoginRedirectOrNull(
  loginUrl: string | LoginUrlBuilder,
  locale: string,
  location: Pick<Location, "origin" | "pathname" | "search" | "hash">,
): LoginRedirect | null {
  try {
    return resolveLoginRedirect(loginUrl, locale, location);
  } catch (error) {
    // biome-ignore lint/suspicious/noConsole: the browser console is the only place a broken loginUrl builder shows up, the visitor just sees the built-in login
    console.error("Auth gate: loginUrl could not be resolved, showing the built-in login", error);
    return null;
  }
}

export function isDeepLinkPath(appPath: string): boolean {
  // A loop instead of /\/+$/: the regex backtracks quadratically on long slash runs from the URL.
  let end = appPath.length;
  while (end > 0 && appPath[end - 1] === "/") end -= 1;
  const trimmed = appPath.slice(0, end);
  return trimmed !== "" && trimmed !== DEFAULT_LOGIN_PATH;
}

// A mail link may open the app root; leaving it for a landing would drop the question before a switch.
function namesPageToOpen(appPath: string, search: string): boolean {
  return isDeepLinkPath(appPath) || new URLSearchParams(search).has(NOTIFICATION_TENANT_PARAM);
}

export function makeAuthGate(opts: AuthGateOptions = {}): ComponentType<{
  children: ReactNode;
}> {
  const { loginUrl } = opts;
  if (typeof loginUrl === "string") assertNavigableUrl(loginUrl, "loginUrl");
  const LoginRoute = createLoginRoute(opts);
  // Always the built-in screen: an app's own loginScreen does not know the confirm mode, and a
  // confirmation must never show registration or legal links.
  const ConfirmLoginRoute = createLoginRoute({
    ...(opts.mfaVerifyScreen !== undefined && { mfaVerifyScreen: opts.mfaVerifyScreen }),
    ...(opts.mfaSetupScreen !== undefined && { mfaSetupScreen: opts.mfaSetupScreen }),
    loginScreenProps: {
      ...(opts.loginScreenProps?.loginMethods !== undefined && {
        loginMethods: opts.loginScreenProps.loginMethods,
      }),
      ...(opts.loginScreenProps?.passkey !== undefined && {
        passkey: opts.loginScreenProps.passkey,
      }),
    },
  });
  // biome-ignore lint/correctness/noComponentHookFactories: setup-time factory (makeSessionAuthGate or an app's mount function); gates only receive children, so opts are bound here
  function AuthGate({ children }: { readonly children: ReactNode }): ReactNode {
    const {
      status,
      inputKeptOnSessionEnd,
      confirmingSignIn,
      confirmSignInMethod,
      confirmSignInFailed,
      user,
      cancelSignInConfirmation,
      confirmSignIn,
      linkedTenantId,
    } = useSession();
    useFreshSignInHandler(confirmSignIn ?? declineFreshSignIn);
    const loginOverApp = status === "unauthenticated" && inputKeptOnSessionEnd === true;
    const locale = useLocale().locale();
    const { origin, pathname, search, hash } = window.location;
    const basePath = useBasePath();
    // Without loginUrl the gate renders the login in place on whatever URL was requested; with it the
    // screen only shows on the login route itself, where the landing is wanted.
    const keepCurrentPageAfterLogin =
      loginUrl === undefined &&
      namesPageToOpen(stripBasePath(pathname, basePath) ?? pathname, search);
    const loginRedirect = useMemo(
      () =>
        loginUrl !== undefined && status === "unauthenticated" && !loginOverApp
          ? resolveLoginRedirectOrNull(loginUrl, locale, { origin, pathname, search, hash })
          : null,
      [status, loginOverApp, locale, origin, pathname, search, hash],
    );
    const redirectUrl = loginRedirect?.kind === "redirect" ? loginRedirect.url : null;
    // biome-ignore lint/plugin: not yet converted to the framework hook set
    useEffect(() => {
      if (redirectUrl !== null) window.location.replace(redirectUrl);
    }, [redirectUrl]);
    // Before the app: it must not mount, and so must not query or save, until the person chose.
    if (status === "authenticated" && linkedTenantId !== undefined) {
      return (
        <LinkedTenantScreen
          linkedTenantId={linkedTenantId}
          mfaVerifyScreen={opts.mfaVerifyScreen}
          mfaSetupScreen={opts.mfaSetupScreen}
        />
      );
    }
    // One element shape for both cases, so the kept children never remount.
    if (status === "authenticated" || loginOverApp) {
      return (
        <>
          {children}
          {loginOverApp ? (
            <div
              role="dialog"
              aria-modal="true"
              className="fixed inset-0 z-50 overflow-y-auto bg-background"
            >
              <LoginRoute />
            </div>
          ) : null}
          {confirmingSignIn === true && user?.email !== undefined ? (
            <SignInConfirmation
              email={user.email}
              method={confirmSignInMethod}
              failed={confirmSignInFailed === true}
              onCancel={() => cancelSignInConfirmation?.()}
              LoginRoute={ConfirmLoginRoute}
            />
          ) : null}
        </>
      );
    }
    if (redirectUrl !== null) return null;
    return <LoginRoute keepCurrentPageAfterLogin={keepCurrentPageAfterLogin} />;
  }
  return AuthGate;
}

// SessionProvider + AuthGate as one gate, so a public gate in front (e.g.
// /calculator) doesn't mount the session bootstrap — createKumikoApp stacks
// providers outside all gates, so SessionProvider can't be a provider anymore.
export function makeSessionAuthGate(opts: SessionAuthGateOptions = {}): ComponentType<{
  children: ReactNode;
}> {
  const { postLogoutUrl } = opts;
  if (postLogoutUrl !== undefined) assertNavigableUrl(postLogoutUrl, "postLogoutUrl");
  const AuthGate = makeAuthGate(opts);
  // biome-ignore lint/correctness/noComponentHookFactories: setup-time factory, called once per emailPasswordClient(); gates only receive children, so opts are bound here
  function SessionAuthGate({ children }: { readonly children: ReactNode }): ReactNode {
    return (
      <SessionProvider postLogoutUrl={postLogoutUrl}>
        <AuthGate>{children}</AuthGate>
      </SessionProvider>
    );
  }
  return SessionAuthGate;
}
