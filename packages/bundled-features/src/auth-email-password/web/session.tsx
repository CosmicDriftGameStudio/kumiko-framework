// Session state for the browser renderer. Holds the currently signed-in
// user (profile + active tenant assignment + memberships), responds to
// login/logout/tenant switching, and refreshes the data automatically.
//
// Context + useState is used instead of, for example, Zustand because
// the state is small (a handful of fields and a few transitions), avoiding
// another dependency in the browser bundle. Consumers live under
// `<SessionProvider>`; the `useSession()` hook provides the state
// and transitions.

import {
  type CurrentUser,
  CurrentUserProvider,
  type FreshSignInHandler,
  hasUnsavedInput,
  useSessionEndedSignal,
} from "@cosmicdrift/kumiko-renderer";
import { readCsrfToken, setActiveTenant } from "@cosmicdrift/kumiko-renderer/live";
import {
  clearMailtoDrafts,
  clearNavCollapseState,
  clearRememberedListState,
  type NotificationTenantSwitch,
  NotificationTenantSwitchContext,
} from "@cosmicdrift/kumiko-renderer/web";
import { SIGN_IN_METHODS, type SignInMethod } from "@cosmicdrift/kumiko-types/handlers";
import { NOTIFICATION_TENANT_PARAM } from "@cosmicdrift/kumiko-types/in-app-notification-types";
import { isOneOf } from "@cosmicdrift/kumiko-types/type-guards";
import {
  createContext,
  type Dispatch,
  type ReactNode,
  type RefObject,
  type SetStateAction,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AuthRequestError,
  type CurrentUserProfile,
  fetchCurrentUser,
  fetchTenants,
  type LoginRequest,
  type LoginResult,
  login as loginApi,
  logout as logoutApi,
  SecondFactorPendingError,
  switchTenant as switchTenantApi,
  type TenantSummary,
} from "./auth-client.ts";
import { tenantDisplayName } from "./tenant-label.ts";

export type SessionStatus = "loading" | "unauthenticated" | "authenticated" | "error";

// httpStatus null means the fetch itself threw (offline/DNS/CORS), not that the server answered.
export type SessionBootstrapFailure = {
  readonly httpStatus: number | null;
  readonly retryAfterSeconds: number | null;
  readonly failedAtEpochMs: number;
};

export type SessionState = {
  readonly status: SessionStatus;
  readonly user: CurrentUserProfile | null;
  readonly activeTenantId: string | null;
  readonly tenants: readonly TenantSummary[];
  /** Merged session roles for the active tenant: globalRoles (for example,
   *  SystemAdmin) plus the active tenant's membership roles. The server has
   *  already merged them into the JWT, but the JWT is HttpOnly and cannot be
   *  read by JavaScript; the client computes the same merge from
   *  user.globalRoles + tenants[active].roles so navigation filtering works.
   *  The result is deduplicated. */
  readonly roles: readonly string[];
  readonly bootstrapFailure: SessionBootstrapFailure | null;
  /** Set when an authenticated session was ended server-side (revoked,
   *  expired) so the login screen can explain why it appeared. Optional so
   *  SessionApi values apps build themselves (test doubles) stay valid. */
  readonly signedOutReason?: "session-ended" | null;
  /** True after a session end that kept the app mounted because a form held
   *  unsaved input; the gate then shows the login over the app. Optional so
   *  SessionApi values apps build themselves stay valid. */
  readonly inputKeptOnSessionEnd?: boolean;
  /** True while a refused write waits for the person to sign in again. The session
   *  stays authenticated with unchanged user, tenant and roles, so forms keep their input. */
  readonly confirmingSignIn?: boolean;
  /** The way the person last signed in with, as the server reported it with the refusal. */
  readonly confirmSignInMethod?: SignInMethod | undefined;
  /** The person signed in again, but the new session could not be read; the window says so. */
  readonly confirmSignInFailed?: boolean;
  /** The other administration a mail link named, while the app waits behind the question whether to
   *  switch there. */
  readonly linkedTenantId?: string | undefined;
};

export type SessionApi = SessionState & {
  readonly login: (req: LoginRequest) => Promise<LoginResult>;
  readonly logout: () => Promise<void>;
  readonly switchTenant: (tenantId: string) => Promise<void>;
  /** Re-runs the /auth/tenants + user:me refresh round without a full page
   *  reload. Used by auth-mfa's verify screen after a challenge completes
   *  and mints cookies via a route session.tsx never calls directly.
   *  The page stays in the administration it was opened in: after an own
   *  switch in this tab call switchTenant or reload the page. */
  readonly refresh: () => Promise<void>;
  /** Closes the sign-in confirmation without signing in; the refused write then fails as before. */
  readonly cancelSignInConfirmation?: () => void;
  /** Asks the person to sign in again over the kept app. Whoever renders the window registers it
   *  with useFreshSignInHandler; without a window nobody could answer. */
  readonly confirmSignIn?: FreshSignInHandler;
  /** Switches the session to the administration the mail link named, then reloads the page on the link's
   *  address. Rejects when the server refuses the switch; the question stays open then. */
  readonly switchToLinkedTenant?: () => Promise<void>;
  /** Drops the question and shows the page in the administration the person is already in. */
  readonly stayInActiveTenant?: () => void;
};

// Exported so screens that render on BOTH authenticated and anonymous public
// routes (e.g. InviteAcceptScreen) can read `.status` without requiring a
// <SessionProvider> ancestor — see useContext(SessionContext) ?? UNAUTHENTICATED
// in invite-accept-screen.tsx (632/1).
export const UNAUTHENTICATED: SessionState = {
  status: "unauthenticated",
  user: null,
  activeTenantId: null,
  tenants: [],
  roles: [],
  bootstrapFailure: null,
  signedOutReason: null,
  inputKeptOnSessionEnd: false,
};

const INITIAL: SessionState = { ...UNAUTHENTICATED, status: "loading" };

// kumiko_auth is HttpOnly; kumiko_csrf is set together with it at login.
export function hasLikelyAuthSession(cookieSource?: string): boolean {
  return readCsrfToken(cookieSource) !== undefined;
}

// Exported so tests can pin the merge path directly: this must be
// byte-identical to the server-side merge in auth-routes.ts +
// login.write.ts, otherwise the client sees different session roles
// from the server.
export function computeActiveRoles(
  user: CurrentUserProfile | null,
  activeTenantId: string | null,
  tenants: readonly TenantSummary[],
): readonly string[] {
  if (user === null) return [];
  const membership =
    activeTenantId !== null ? tenants.find((t) => t.tenantId === activeTenantId) : undefined;
  const membershipRoles = membership?.roles ?? [];
  // Same deduplicated merge as the server (switch-tenant, login.write.ts).
  return Array.from(new Set([...user.globalRoles, ...membershipRoles]));
}

/** Internal — exposed so tests can pass a mock SessionApi value
 *  without going through SessionProvider's refresh lifecycle. Application
 *  code uses SessionProvider + useSession; direct context access is
 *  intended for tests/stories. */
export const SessionContext = createContext<SessionApi | undefined>(undefined);

// One refresh round: /auth/tenants → if 401, unauthenticated; otherwise
// /user:me. Together, both requests produce the complete SessionState.
async function refresh(): Promise<SessionState> {
  if (!hasLikelyAuthSession()) {
    return UNAUTHENTICATED;
  }
  const tenants = await fetchTenants();
  if (tenants === null) {
    return UNAUTHENTICATED;
  }
  const user = await fetchCurrentUser();
  if (user === null) {
    return UNAUTHENTICATED;
  }
  return {
    status: "authenticated",
    user,
    activeTenantId: tenants.activeTenantId,
    tenants: tenants.tenants,
    roles: computeActiveRoles(user, tenants.activeTenantId, tenants.tenants),
    bootstrapFailure: null,
    signedOutReason: null,
    inputKeptOnSessionEnd: false,
  };
}

// Non-AuthRequestError throws (offline, DNS, CORS) have no status, so httpStatus stays null.
function toBootstrapFailure(err: unknown): SessionBootstrapFailure {
  const refusal = err instanceof AuthRequestError ? err : undefined;
  return {
    httpStatus: refusal?.status ?? null,
    retryAfterSeconds: refusal?.retryAfterSeconds ?? null,
    failedAtEpochMs: Date.now(),
  };
}

// After a login that answers a kept session or a sign-in confirmation the app stays where it is:
// navigating would drop the input the person was typing.
export function keepsAppMountedAfterLogin(
  session: Pick<SessionState, "inputKeptOnSessionEnd" | "confirmingSignIn">,
): boolean {
  return session.inputKeptOnSessionEnd === true || session.confirmingSignIn === true;
}

type SessionIdentity = {
  readonly userId: string | null;
  readonly activeTenantId: string | null;
};

function identityOf(state: SessionState): SessionIdentity {
  return { userId: state.user?.id ?? null, activeTenantId: state.activeTenantId };
}

function isSameIdentity(state: SessionState, identity: SessionIdentity): boolean {
  return state.user?.id === identity.userId && state.activeTenantId === identity.activeTenantId;
}

// A switch in another tab replaces the session: a request of this tab that lands before the new
// cookie is refused although the person is still signed in. Longer than that switch takes.
const REPLACED_SESSION_WAIT_MS = 300;

async function isStillSignedIn(userId: string | undefined): Promise<boolean> {
  if (userId === undefined) return false;
  await new Promise((resolve) => setTimeout(resolve, REPLACED_SESSION_WAIT_MS));
  // skip: an unreadable session cannot overrule the refusal the server already sent
  const current = await refresh().catch(() => UNAUTHENTICATED);
  return current.user?.id === userId;
}

// A page without a tenant yet, e.g. before the first one was created, takes whatever comes.
function belongsToAnotherPage(loaded: SessionState, shown: SessionState): boolean {
  return (
    shown.status === "authenticated" &&
    shown.activeTenantId !== null &&
    loaded.status === "authenticated" &&
    !isSameIdentity(loaded, identityOf(shown))
  );
}

// A login picks the tenant itself, so the same person can come back in another one, e.g. the
// tenant last used on a second device. The open page belongs to the tenant it was opened in.
async function refreshInTenantOf(identity: SessionIdentity): Promise<SessionState> {
  const next = await refresh();
  if (
    next.status !== "authenticated" ||
    identity.activeTenantId === null ||
    next.user?.id !== identity.userId ||
    next.activeTenantId === identity.activeTenantId
  ) {
    return next;
  }
  try {
    await switchTenantApi(identity.activeTenantId);
  } catch (error) {
    if (!(error instanceof SecondFactorPendingError)) throw error;
    // The session is readable, it just belongs to another tenant than the page.
    return next;
  }
  return refresh();
}

// Another tab may have switched there already, and the server refuses a second switch. A session that
// ended meanwhile is no error either: the load that follows asks for the sign-in.
async function switchSessionTo(tenantId: string): Promise<"switched" | "session-ended"> {
  try {
    await switchTenantApi(tenantId);
  } catch (error) {
    if (error instanceof SecondFactorPendingError) throw error;
    const current = await fetchTenants().catch(() => undefined);
    if (current === null) return "session-ended";
    if (current?.activeTenantId !== tenantId) throw error;
  }
  return "switched";
}

// The gate then asks on a page of its own, where the second factor can be entered.
function askToSwitchOnLoad(tenantId: string, href: string): void {
  const url = new URL(href, location.href);
  url.searchParams.set(NOTIFICATION_TENANT_PARAM, tenantId);
  window.location.assign(url.href);
}

function removeLinkedTenantFromAddress(): void {
  const url = new URL(location.href);
  url.searchParams.delete(NOTIFICATION_TENANT_PARAM);
  window.history.replaceState(window.history.state, "", url.href);
}

// A link from a mail names the administration its page belongs to. Switching is the person's decision:
// the cookie is shared by every tab, and a tab of the other administration would otherwise write into
// the wrong one. The parameter stays in the address until they chose, so a reload asks again.
function askAboutLinkedTenant(state: SessionState): SessionState {
  if (state.status !== "authenticated" || typeof location === "undefined") return state;
  const linkedTenantId = new URL(location.href).searchParams.get(NOTIFICATION_TENANT_PARAM);
  if (linkedTenantId === null) return state;
  const isOtherMembership =
    linkedTenantId !== state.activeTenantId &&
    state.tenants.some((tenant) => tenant.tenantId === linkedTenantId);
  if (isOtherMembership) return { ...state, linkedTenantId };
  removeLinkedTenantFromAddress();
  return state;
}

// The confirmation window a refused write waits for, and what its outcome does to the open page.
function useSignInConfirmation(
  setState: Dispatch<SetStateAction<SessionState>>,
  latestStateRef: RefObject<SessionState>,
) {
  // Answers the refused write that waits for the confirmation window.
  const settleConfirmationRef = useRef<((confirmed: boolean) => void) | null>(null);
  // Identity the mounted page belongs to once a confirmation was opened. Outlives the window: a
  // sign-in started in it can still replace the cookie after the person closed it.
  const confirmedPageIdentityRef = useRef<SessionIdentity | null>(null);
  // A sign-in in the window replaced the cookie, but the new session could not be read. Kept apart
  // from the error text, which the next attempt clears.
  const unreadSessionRef = useRef(false);

  const endSignInConfirmation = useCallback(
    (confirmed: boolean) => {
      const settle = settleConfirmationRef.current;
      if (settle === null) return;
      settleConfirmationRef.current = null;
      setState((prev) => ({ ...prev, confirmingSignIn: false }));
      settle(confirmed);
    },
    [setState],
  );

  const refreshOpenPage = useCallback(
    async (identity: SessionIdentity) => {
      const next = await refreshInTenantOf(identity).catch(() => null);
      const signedIn = next?.status === "authenticated";
      const windowOpen = settleConfirmationRef.current !== null;
      if (signedIn && isSameIdentity(next, identity)) {
        confirmedPageIdentityRef.current = null;
        unreadSessionRef.current = false;
        // With the window open the state stays as it is, so the form below keeps its input.
        if (windowOpen) endSignInConfirmation(true);
        else setState(next);
        return;
      }
      if (windowOpen && !signedIn) {
        unreadSessionRef.current = true;
        setState((prev) => ({ ...prev, confirmSignInFailed: true }));
        return;
      }
      // The cookie belongs to another identity than the page, or nobody can tell any more.
      reloadPage();
    },
    [endSignInConfirmation, setState],
  );

  const confirmSignIn = useCallback(
    (signInMethod: string | undefined): Promise<boolean> => {
      const current = latestStateRef.current;
      // Without an address the confirmation could not tell which account to ask for.
      if (current.status !== "authenticated" || current.user?.email === undefined) {
        return Promise.resolve(false);
      }
      confirmedPageIdentityRef.current = identityOf(current);
      unreadSessionRef.current = false;
      setState((prev) => ({
        ...prev,
        confirmingSignIn: true,
        confirmSignInFailed: false,
        confirmSignInMethod: isOneOf(SIGN_IN_METHODS, signInMethod) ? signInMethod : undefined,
      }));
      return new Promise<boolean>((resolve) => {
        settleConfirmationRef.current = resolve;
      });
    },
    [latestStateRef, setState],
  );

  const cancelSignInConfirmation = useCallback(() => {
    endSignInConfirmation(false);
    // The cookie may belong to another tenant than the one on screen.
    if (unreadSessionRef.current) reloadPage();
  }, [endSignInConfirmation]);

  return {
    settleConfirmationRef,
    confirmedPageIdentityRef,
    endSignInConfirmation,
    refreshOpenPage,
    confirmSignIn,
    cancelSignInConfirmation,
  };
}

function reloadPage(): void {
  if (typeof window !== "undefined") window.location.reload();
}

async function signOutAndLeave(
  postLogoutUrl: string | undefined,
  setState: Dispatch<SetStateAction<SessionState>>,
): Promise<void> {
  await logoutApi();
  setActiveTenant(null);
  // The reload below would hide the identity change from the list-state boot.
  clearRememberedListState();
  clearNavCollapseState();
  clearMailtoDrafts();
  if (typeof window === "undefined") {
    setState(UNAUTHENTICATED);
    return;
  }
  // State stays untouched in the browser: flipping to unauthenticated would let an
  // AuthGate with loginUrl race this single navigation to its own redirect. The
  // reload also resets the React tree, live caches and EventSource.
  if (postLogoutUrl !== undefined) {
    window.location.assign(postLogoutUrl);
  } else {
    window.location.reload();
  }
}

async function switchTenantAndReload(tenantId: string): Promise<void> {
  try {
    await switchSessionTo(tenantId);
  } catch (error) {
    if (!(error instanceof SecondFactorPendingError)) throw error;
    askToSwitchOnLoad(tenantId, window.location.href);
    return;
  }
  // Tenant switching rotates the JWT + cookies. The React tree contains
  // tenant-bound caches (queries, live events), so a simple reload is
  // consistent with the logout path and avoids partial state transitions.
  reloadPage();
}

// The tenant switch rotates the cookies, so the target is loaded by the reload itself; a
// navigate after switchTenant would be lost. Input that would be lost stops the switch before
// anything changes on the server, because declining the browser's leave prompt afterwards would
// leave the page in the old tenant while the cookies already belong to the new one.
function useNotificationTenantSwitch(activeTenantId: string | null): NotificationTenantSwitch {
  return useMemo<NotificationTenantSwitch>(
    () => ({
      activeTenantId,
      switchTo: async (tenantId, targetHref) => {
        if (hasUnsavedInput()) return "unsaved-input";
        try {
          await switchSessionTo(tenantId);
        } catch (error) {
          if (!(error instanceof SecondFactorPendingError)) throw error;
          askToSwitchOnLoad(tenantId, targetHref);
          return "switched";
        }
        if (typeof window !== "undefined") window.location.assign(targetHref);
        return "switched";
      },
    }),
    [activeTenantId],
  );
}

// Keyed on the primitives, not the profile object: every refresh (tenant switch, session bootstrap
// retry) builds a new profile object, and a new CurrentUser reference would re-seed a create form
// and drop typed input.
function useCurrentUserValue(
  profile: CurrentUserProfile | null,
  tenantId: string | null,
): CurrentUser | undefined {
  const userId = profile?.id;
  const userEmail = profile?.email;
  const userDisplayName = profile?.displayName;
  const userTimeZone = profile?.effectiveTimeZone;
  const activeTenantId = tenantId ?? undefined;
  return useMemo<CurrentUser | undefined>(
    () =>
      userId === undefined || userEmail === undefined || userDisplayName === undefined
        ? undefined
        : {
            id: userId,
            email: userEmail,
            displayName: userDisplayName,
            ...(userTimeZone !== undefined && { timeZone: userTimeZone }),
            ...(activeTenantId !== undefined && { tenantId: activeTenantId }),
          },
    [userId, userEmail, userDisplayName, userTimeZone, activeTenantId],
  );
}

export function SessionProvider({
  children,
  postLogoutUrl,
}: {
  readonly children: ReactNode;
  /** Logout navigates here instead of reloading. Validated by makeSessionAuthGate. */
  readonly postLogoutUrl?: string;
}): ReactNode {
  const [state, setState] = useState<SessionState>(INITIAL);
  // Identity whose session ended while its app stayed mounted behind the login.
  const keptIdentityRef = useRef<SessionIdentity | null>(null);
  const latestStateRef = useRef(state);
  latestStateRef.current = state;
  const {
    settleConfirmationRef,
    confirmedPageIdentityRef,
    endSignInConfirmation,
    refreshOpenPage,
    confirmSignIn,
    cancelSignInConfirmation,
  } = useSignInConfirmation(setState, latestStateRef);

  // Never rejects, so bootstrap can't strand the UI on "loading" forever.
  const doRefresh = useCallback(async () => {
    const openPageIdentity = confirmedPageIdentityRef.current;
    if (openPageIdentity !== null) return refreshOpenPage(openPageIdentity);
    try {
      const loaded = await refresh();
      const shown = latestStateRef.current;
      const { linkedTenantId } = shown;
      // A second factor under the question signed the session over. Loading the page again keeps the
      // app from mounting beside what still belongs to the old tenant.
      if (linkedTenantId !== undefined && loaded.activeTenantId === linkedTenantId) {
        removeLinkedTenantFromAddress();
        window.location.reload();
        return;
      }
      if (linkedTenantId === undefined && belongsToAnotherPage(loaded, shown)) {
        // Same person, switched in another tab: the page keeps its tenant, so the server refuses its
        // writes and the input stays. Another person must not see it at all.
        if (loaded.user?.id !== shown.user?.id) window.location.reload();
        return;
      }
      const next = askAboutLinkedTenant(loaded);
      const kept = keptIdentityRef.current;
      if (kept !== null && next.status === "authenticated") {
        keptIdentityRef.current = null;
        // The kept tree's caches and input belong to the old identity.
        if (!isSameIdentity(next, kept) && typeof window !== "undefined") {
          window.location.reload();
          return;
        }
      }
      if (next.status === "authenticated" && next.user) {
        // A session that ran out or changed in another tab never signed out here.
        clearMailtoDrafts(next.user.id);
      }
      setState(next);
    } catch (err) {
      setState({ ...UNAUTHENTICATED, status: "error", bootstrapFailure: toBootstrapFailure(err) });
    }
  }, [refreshOpenPage, confirmedPageIdentityRef]);

  // biome-ignore lint/plugin: not yet converted to the framework hook set
  useEffect(() => {
    void doRefresh();
    // A public page reached without a page load belongs to no tenant.
    return () => setActiveTenant(null);
  }, [doRefresh]);

  const sessionEndedSignal = useSessionEndedSignal();
  // Only an authenticated session can "end": an anonymous 401 on a public
  // surface must not show the hint.
  // biome-ignore lint/plugin: not yet converted to the framework hook set
  useEffect(() => {
    if (sessionEndedSignal === undefined) return undefined;
    let checking = false;
    let unmounted = false;
    const showSessionEnd = (): void => {
      endSignInConfirmation(false);
      // From here on keptIdentityRef guards the page.
      confirmedPageIdentityRef.current = null;
      setState((prev) => {
        if (prev.status !== "authenticated") return prev;
        if (!hasUnsavedInput()) return { ...UNAUTHENTICATED, signedOutReason: "session-ended" };
        keptIdentityRef.current = identityOf(prev);
        // Keep user, tenant and roles: a new CurrentUser would re-seed forms and drop the input.
        return {
          ...prev,
          status: "unauthenticated",
          signedOutReason: "session-ended",
          inputKeptOnSessionEnd: true,
        };
      });
    };
    const unsubscribe = sessionEndedSignal.subscribe(() => {
      // skip: several refused requests report the same session end
      if (checking || latestStateRef.current.status !== "authenticated") return;
      checking = true;
      void isStillSignedIn(latestStateRef.current.user?.id).then((stillSignedIn) => {
        checking = false;
        if (!stillSignedIn && !unmounted) showSessionEnd();
      });
    });
    return () => {
      unmounted = true;
      unsubscribe();
    };
  }, [sessionEndedSignal, endSignInConfirmation, confirmedPageIdentityRef]);

  const login = useCallback<SessionApi["login"]>(
    async (req) => {
      if (settleConfirmationRef.current !== null) {
        setState((prev) => ({ ...prev, confirmSignInFailed: false }));
      }
      const res = await loginApi(req);
      if (res.kind === "success") {
        await doRefresh();
      }
      return res;
    },
    [doRefresh, settleConfirmationRef],
  );
  const logout = useCallback<SessionApi["logout"]>(
    () => signOutAndLeave(postLogoutUrl, setState),
    [postLogoutUrl],
  );
  const notificationTenantSwitch = useNotificationTenantSwitch(state.activeTenantId);

  const switchToLinkedTenant = useCallback(async () => {
    const { linkedTenantId } = latestStateRef.current;
    if (linkedTenantId === undefined) return;
    const outcome = await switchSessionTo(linkedTenantId);
    // After a sign-in the page asks again, so the address keeps the link then.
    if (outcome === "switched") removeLinkedTenantFromAddress();
    reloadPage();
  }, []);

  const stayInActiveTenant = useCallback(() => {
    removeLinkedTenantFromAddress();
    setState((prev) => ({ ...prev, linkedTenantId: undefined }));
  }, []);

  // Set while rendering, not in an effect: the app below fires its first requests in effects that
  // run before any effect of this provider. Idempotent, so a repeated render does no harm. A switch
  // leaves it alone: until the reload this page still belongs to the administration it was opened in.
  // An ended session that keeps the app for its unsaved input keeps its administration too: another
  // tab may sign in to a different one meanwhile.
  setActiveTenant(state.activeTenantId, tenantDisplayName(state.tenants, state.activeTenantId));

  const api: SessionApi = {
    ...state,
    login,
    logout,
    switchTenant: switchTenantAndReload,
    refresh: doRefresh,
    cancelSignInConfirmation,
    confirmSignIn,
    switchToLinkedTenant,
    stayInActiveTenant,
  };
  const currentUser = useCurrentUserValue(state.user, state.activeTenantId);
  return (
    <SessionContext.Provider value={api}>
      <NotificationTenantSwitchContext.Provider value={notificationTenantSwitch}>
        <CurrentUserProvider user={currentUser}>{children}</CurrentUserProvider>
      </NotificationTenantSwitchContext.Provider>
    </SessionContext.Provider>
  );
}

export function useSession(): SessionApi {
  const ctx = useContext(SessionContext);
  if (ctx === undefined) {
    throw new Error("useSession must be used inside <SessionProvider>");
  }
  return ctx;
}
