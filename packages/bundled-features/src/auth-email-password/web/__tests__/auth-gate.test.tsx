import { beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { createSessionEndedSignal, SessionEndedSignalProvider } from "@cosmicdrift/kumiko-renderer";
import { readActiveTenantId } from "@cosmicdrift/kumiko-renderer/live";
import { act, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import {
  createLoginRoute,
  isDeepLinkPath,
  makeAuthGate,
  makeSessionAuthGate,
  resolveLoginRedirect,
  type SessionAuthGateOptions,
} from "../auth-gate.tsx";
import { type SessionState, useSession } from "../session.tsx";
import { emptyResponse, networkFailure } from "./fetch-mock.ts";
import {
  clickButton,
  DraftField,
  fieldValue,
  fillIn,
  gatedApp,
  installAuthBackend,
  installLocationMocks,
  makeSessionApi,
  openAddress,
  renderUi,
  renderWithProviders,
  requestsTo,
  settle,
  signInWithPassword,
  startSignedOut,
} from "./test-utils.tsx";

const backend = installAuthBackend();
const pageLoads = installLocationMocks();

const protectedChild = <div data-testid="protected">secret</div>;

function CustomLogin(): ReactNode {
  return <div data-testid="custom-login">custom-login</div>;
}

function LogoutButton(): ReactNode {
  const { logout } = useSession();
  return (
    <button type="button" onClick={() => void logout()}>
      sign-out
    </button>
  );
}

function renderGate(options: SessionAuthGateOptions = {}): void {
  renderUi(
    gatedApp(
      <>
        {protectedChild}
        <LogoutButton />
      </>,
      options,
    ),
  );
}

function visitSignedOut(address: string, options: SessionAuthGateOptions = {}): void {
  openAddress(address);
  startSignedOut(backend);
  renderGate(options);
}

async function signInAt(address: string, options: SessionAuthGateOptions = {}): Promise<void> {
  visitSignedOut(address, options);
  await screen.findByLabelText(/^Email/);
  signInWithPassword();
}

const expectReplacedWith = (url: string) =>
  waitFor(() => expect(pageLoads.replace).toHaveBeenCalledWith(url));

describe("isDeepLinkPath", () => {
  test.each([
    ["/", false],
    ["", false],
    ["/login/", false],
    ["/a//", true],
    ["/a", true],
  ])("%j -> %j", (path, expected) => {
    expect(isDeepLinkPath(path)).toBe(expected);
  });

  test("a long slash run followed by a non-slash is trimmed in linear time", () => {
    const started = performance.now();
    expect(isDeepLinkPath(`${"/".repeat(100_000)}x`)).toBe(true);
    expect(performance.now() - started).toBeLessThan(250);
  });
});

describe("what the gate renders per session status", () => {
  function renderStatus(status: SessionState["status"]) {
    const Gate = makeAuthGate({ loginScreen: CustomLogin });
    const session =
      status === "authenticated" ? makeSessionApi() : makeSessionApi({ status, user: null });
    return renderWithProviders(<Gate>{protectedChild}</Gate>, { session });
  }

  test("loading → a non-empty placeholder, neither children nor login", () => {
    const { container } = renderStatus("loading");
    expect(screen.queryByTestId("protected")).toBeNull();
    expect(screen.queryByTestId("custom-login")).toBeNull();
    expect(container.firstChild).not.toBeNull();
  });

  test("unauthenticated → the login screen, not the children", () => {
    renderStatus("unauthenticated");
    screen.getByTestId("custom-login");
    expect(screen.queryByTestId("protected")).toBeNull();
  });

  test("authenticated → the children, not the login", () => {
    renderStatus("authenticated");
    screen.getByTestId("protected");
    expect(screen.queryByTestId("custom-login")).toBeNull();
  });
});

type LoginRouteOptions = Parameters<typeof createLoginRoute>[0];

const mfaVerify: LoginRouteOptions = {
  loginScreen: ({ onMfaChallenge }) => (
    <button type="button" onClick={() => onMfaChallenge?.("token-123")}>
      trigger
    </button>
  ),
  mfaVerifyScreen: ({ challengeToken }) => <div data-testid="mfa-verify">{challengeToken}</div>,
};

const mfaSetup: LoginRouteOptions = {
  loginScreen: ({ onMfaSetupRequired }) => (
    <button
      type="button"
      onClick={() => onMfaSetupRequired?.("setup-token-123", "user@example.com")}
    >
      trigger
    </button>
  ),
  mfaSetupScreen: ({ preauthSetupToken, accountLabel, onSuccess }) => (
    <div data-testid="mfa-setup">
      <span data-testid="mfa-setup-info">
        {preauthSetupToken}:{accountLabel}
      </span>
      <button type="button" onClick={() => onSuccess?.()}>
        complete
      </button>
    </div>
  ),
};

function renderLoginRoute(options: LoginRouteOptions, status: SessionState["status"]) {
  const LoginRoute = createLoginRoute(options);
  return renderWithProviders(<LoginRoute />, { session: makeSessionApi({ status }) });
}

function renderAuthGate(options: LoginRouteOptions) {
  const Gate = makeAuthGate(options);
  const session = makeSessionApi({ status: "unauthenticated" });
  return renderWithProviders(<Gate>{protectedChild}</Gate>, { session });
}

describe("createLoginRoute", () => {
  test("authenticated + onAuthenticated → renders nothing, fires it exactly once", () => {
    const onAuthenticated = mock(() => {});
    const options = { loginScreen: CustomLogin, onAuthenticated };
    const { container } = renderLoginRoute(options, "authenticated");
    expect(container.firstChild).toBeNull();
    expect(onAuthenticated).toHaveBeenCalledTimes(1);
  });

  test("authenticated without onAuthenticated → the login screen (standalone mount)", () => {
    renderLoginRoute({ loginScreen: CustomLogin }, "authenticated");
    screen.getByTestId("custom-login");
  });

  // An app that wires its own onMfaChallenge but forgets mfaVerifyScreen still gets the callback;
  // a refactor of that ternary must not swap the fallback direction.
  test("without mfaVerifyScreen → loginScreenProps.onMfaChallenge gets the token", () => {
    const onMfaChallenge = mock<(challengeToken: string) => void>();
    renderLoginRoute(
      { loginScreen: mfaVerify.loginScreen, loginScreenProps: { onMfaChallenge } },
      "unauthenticated",
    );
    clickButton("trigger");
    expect(onMfaChallenge).toHaveBeenCalledWith("token-123");
    expect(screen.queryByTestId("mfa-verify")).toBeNull();
  });

  test("a finished MFA setup clears the request and refreshes the session", async () => {
    const { session } = renderLoginRoute(mfaSetup, "unauthenticated");
    clickButton("trigger");
    screen.getByTestId("mfa-setup");
    clickButton("complete");
    expect(session.refresh).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByTestId("mfa-setup")).toBeNull());
  });
});

const renderSignedOutLoginRoute = (options: LoginRouteOptions) =>
  renderLoginRoute(options, "unauthenticated");

// makeAuthGate delegates the MFA screen wiring to createLoginRoute: both must behave alike.
describe.each([
  ["createLoginRoute", renderSignedOutLoginRoute],
  ["makeAuthGate", renderAuthGate],
])("MFA screens below %s", (_name, mount) => {
  test("a challenge opens the verify screen with the token", () => {
    mount(mfaVerify);
    clickButton("trigger");
    expect(screen.getByTestId("mfa-verify").textContent).toBe("token-123");
  });

  test("a required setup opens the setup screen with token and account label", () => {
    mount(mfaSetup);
    clickButton("trigger");
    expect(screen.getByTestId("mfa-setup-info").textContent).toBe(
      "setup-token-123:user@example.com",
    );
  });
});

describe("the session cannot be read at start", () => {
  async function expectErrorScreen(httpStatus: string): Promise<void> {
    const errorScreen = await screen.findByTestId("session-bootstrap-error");
    expect(errorScreen.getAttribute("data-http-status")).toBe(httpStatus);
    expect(screen.queryByTestId("protected")).toBeNull();
  }

  test("429 on the tenants → error screen with the status; the retry recovers", async () => {
    backend.nextAnswers["/api/auth/tenants"] = emptyResponse(429);
    renderGate();
    await expectErrorScreen("429");

    clickButton("Try again");

    await screen.findByTestId("protected");
    expect(requestsTo(backend, "/api/auth/tenants")).toHaveLength(2);
  });

  test("a network failure → error screen with status network", async () => {
    backend.answers["/api/auth/tenants"] = networkFailure;
    renderGate();
    await expectErrorScreen("network");
  });

  test("a lasting 500 on user:me → error screen whose Sign out button logs out", async () => {
    backend.answers["/api/query"] = emptyResponse(500);
    renderGate();
    await expectErrorScreen("500");

    clickButton("Sign out");
    await waitFor(() => expect(requestsTo(backend, "/api/auth/logout")).toHaveLength(1));
  });
});

describe("auth gate with loginUrl", () => {
  test("a signed-out visit redirects there with the current path as next", async () => {
    visitSignedOut("/a/settings?tab=2", { loginUrl: "https://example.com/login" });

    await waitFor(() => expect(pageLoads.replace).toHaveBeenCalledTimes(1));
    expect(pageLoads.replace).toHaveBeenCalledWith(
      "https://example.com/login?next=%2Fa%2Fsettings%3Ftab%3D2",
    );
    expect(screen.queryByTestId("protected")).toBeNull();
    expect(screen.queryByLabelText(/password/i, { selector: "input" })).toBeNull();
  });

  test("a function loginUrl gets the active locale and the current path", async () => {
    const buildUrl = mock(
      (locale: string, returnPath: string) =>
        `/${locale}/login?next=${encodeURIComponent(returnPath)}`,
    );
    visitSignedOut("/a/settings?tab=2", { loginUrl: buildUrl });

    await waitFor(() => expect(pageLoads.replace).toHaveBeenCalledTimes(1));
    expect(buildUrl).toHaveBeenCalledWith("en", "/a/settings?tab=2");
    expect(pageLoads.replace).toHaveBeenCalledWith("/en/login?next=%2Fa%2Fsettings%3Ftab%3D2");
  });

  test.each<[string, string, SessionAuthGateOptions["loginUrl"]]>([
    ["/login", "the same path", "/login"],
    ["/login?next=%2Fa%2Fsettings", "the same path", "/login"],
    ["/en/login?next=%2Fa%2Fsettings", "the same path", "/en/login"],
    ["/en/login?next=%2Fa%2Fsettings", "a builder", (locale) => `/${locale}/login`],
  ])(
    "on the login page itself (%s, loginUrl is %s) the login screen shows",
    async (address, _kind, loginUrl) => {
      visitSignedOut(address, { loginUrl });

      await settle();
      expect(pageLoads.replace).not.toHaveBeenCalled();
      screen.getByLabelText(/password/i, { selector: "input" });
    },
  );

  test("without loginUrl the built-in login screen renders and nothing navigates", async () => {
    visitSignedOut("/");

    await screen.findByLabelText(/password/i, { selector: "input" });
    expect(pageLoads.replace).not.toHaveBeenCalled();
  });

  test("a signed-in visit does not redirect", async () => {
    renderGate({ loginUrl: "/login" });

    await screen.findByTestId("protected");
    expect(pageLoads.replace).not.toHaveBeenCalled();
  });

  test("a javascript: URL is refused when the gate is built and when a builder returns it", () => {
    const address = { origin: "https://app.example", pathname: "/a", search: "", hash: "" };

    expect(() => makeSessionAuthGate({ loginUrl: "javascript:alert(1)" })).toThrow(/loginUrl/);
    expect(() => resolveLoginRedirect(() => "javascript:alert(1)", "en", address)).toThrow(
      /loginUrl/,
    );
  });

  test("a builder returning an invalid URL falls back to the login screen", async () => {
    const errorSpy = spyOn(console, "error").mockImplementation(() => {});
    visitSignedOut("/a/settings", { loginUrl: () => "javascript:alert(1)" });

    await screen.findByLabelText(/password/i, { selector: "input" });
    expect(pageLoads.replace).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });
});

const stubScreen =
  (label: string, landingPath?: string) =>
  ({ onSuccess }: { readonly onSuccess?: (landingPath?: string) => void }): ReactNode => (
    <button type="button" onClick={() => onSuccess?.(landingPath)}>
      {label}
    </button>
  );

describe("where a sign-in on the login route leads", () => {
  const NEXT_ROUTE = "/login?next=%2Fa%2Fsettings%3Ftab%3D2";

  test("a password login follows a valid next", async () => {
    await signInAt(NEXT_ROUTE, { loginUrl: "/login" });

    await expectReplacedWith("/a/settings?tab=2");
  });

  test("a successful MFA verify follows a valid next", async () => {
    backend.loginFactor = { mfaRequired: true, challengeToken: "ch-1" };
    await signInAt(NEXT_ROUTE, { loginUrl: "/login", mfaVerifyScreen: stubScreen("verify-mfa") });
    await screen.findByRole("button", { name: "verify-mfa" });
    clickButton("verify-mfa");

    await expectReplacedWith("/a/settings?tab=2");
  });

  test("a successful MFA setup refreshes the session, then follows a valid next", async () => {
    backend.loginFactor = { mfaSetupRequired: true, preauthSetupToken: "pre-1" };
    await signInAt(NEXT_ROUTE, { loginUrl: "/login", mfaSetupScreen: stubScreen("setup-mfa") });
    await screen.findByRole("button", { name: "setup-mfa" });
    clickButton("setup-mfa");

    await expectReplacedWith("/a/settings?tab=2");
    screen.getByTestId("protected");
  });

  test("an open-redirect next is ignored", async () => {
    await signInAt("/login?next=%2F%2Fevil.example", { loginUrl: "/login" });

    await screen.findByTestId("protected");
    expect(pageLoads.replace).not.toHaveBeenCalled();
  });
});

describe("where a sign-in without loginUrl leads", () => {
  beforeEach(() => {
    backend.landingPath = "/home";
  });

  test("on /members the page is kept after login", async () => {
    await signInAt("/members");

    await screen.findByTestId("protected");
    expect(pageLoads.replace).not.toHaveBeenCalled();
  });

  test.each([
    ["on /members a next in the URL still wins", "/members?next=%2Fmembers%2F7", "/members/7"],
    ["on / the postAuthLanding wins", "/", "/home"],
    ["on the built-in login route the postAuthLanding wins", "/login", "/home"],
  ])("%s", async (_label, address, target) => {
    await signInAt(address);

    await expectReplacedWith(target);
  });

  test("a successful MFA verify on /members keeps the page", async () => {
    backend.loginFactor = { mfaRequired: true, challengeToken: "ch-1" };
    await signInAt("/members", { mfaVerifyScreen: stubScreen("verify-mfa", "/home") });
    await screen.findByRole("button", { name: "verify-mfa" });
    clickButton("verify-mfa");

    await settle();
    expect(pageLoads.replace).not.toHaveBeenCalled();
  });
});

describe("where a logout leads", () => {
  async function signInAndLogout(options: SessionAuthGateOptions): Promise<void> {
    renderGate(options);
    await screen.findByTestId("protected");
    clickButton("sign-out");
  }

  test("to postLogoutUrl, without reload and without racing the login redirect", async () => {
    await signInAndLogout({ postLogoutUrl: "https://example.com/bye", loginUrl: "/login" });

    await waitFor(() => expect(pageLoads.assign).toHaveBeenCalledWith("https://example.com/bye"));
    expect(pageLoads.reload).not.toHaveBeenCalled();
    expect(pageLoads.replace).not.toHaveBeenCalled();
  });

  test.each<[string, SessionAuthGateOptions]>([
    ["without postLogoutUrl", {}],
    ["with only a loginUrl, which must not redirect meanwhile", { loginUrl: "/login" }],
  ])("%s the page reloads once and stays until then", async (_label, options) => {
    await signInAndLogout(options);

    await waitFor(() => expect(pageLoads.reload).toHaveBeenCalledTimes(1));
    await settle();
    expect(pageLoads.reload).toHaveBeenCalledTimes(1);
    expect(pageLoads.assign).not.toHaveBeenCalled();
    expect(pageLoads.replace).not.toHaveBeenCalled();
    screen.getByTestId("protected");
  });
});

// notify → state reset → the gate swaps the children for the real login screen, or covers them.
describe("the server ended the session", () => {
  const SESSION_ENDED_TEXT = "Your session has ended. Please sign in again.";

  function renderWithSignal(app: ReactNode, options: SessionAuthGateOptions = {}) {
    const signal = createSessionEndedSignal();
    renderUi(
      <SessionEndedSignalProvider signal={signal}>
        {gatedApp(app, options)}
      </SessionEndedSignalProvider>,
    );
    return (stillSignedIn = false) => {
      backend.signedIn = stillSignedIn;
      act(() => signal.notify());
    };
  }

  async function endSessionOverDraft(options: SessionAuthGateOptions = {}): Promise<void> {
    const endSession = renderWithSignal(<DraftField />, options);
    await screen.findByLabelText("draft");
    fillIn("draft", "half typed");
    endSession();
    await screen.findByRole("dialog");
  }

  test("the login screen with the hint replaces the children", async () => {
    const endSession = renderWithSignal(protectedChild);
    await screen.findByTestId("protected");

    endSession();

    await screen.findByText(SESSION_ENDED_TEXT);
    expect(screen.queryByTestId("protected")).toBeNull();
  });

  test("a request refused while another tab switched the tenant shows no hint", async () => {
    const refuseRequest = renderWithSignal(protectedChild);
    await screen.findByTestId("protected");
    const profileReads = requestsTo(backend, "/api/query").length;

    backend.activeTenantId = "t2";
    refuseRequest(true);

    await waitFor(() => expect(requestsTo(backend, "/api/query").length).toBe(profileReads + 1));
    await settle();
    expect(screen.queryByText(SESSION_ENDED_TEXT)).toBeNull();
    screen.getByTestId("protected");
  });

  test("a visitor who was never signed in sees no hint", async () => {
    backend.signedIn = false;
    const endSession = renderWithSignal(protectedChild);
    await screen.findByLabelText(/password/i, { selector: "input" });

    endSession();

    expect(screen.queryByText(SESSION_ENDED_TEXT)).toBeNull();
  });

  test("unsaved input survives under a login dialog", async () => {
    await endSessionOverDraft();

    await screen.findByText(SESSION_ENDED_TEXT);
    expect(fieldValue("draft")).toBe("half typed");
    // Another tab may sign in to a different administration; this page must keep naming its own.
    expect(readActiveTenantId()).toBe("t1");
  });

  test("signing in as the same user closes the dialog and keeps the input usable", async () => {
    await endSessionOverDraft();

    signInWithPassword();

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(fieldValue("draft")).toBe("half typed");
    fillIn("draft", "half typed, done");
    expect(fieldValue("draft")).toBe("half typed, done");
    expect(pageLoads.reload).not.toHaveBeenCalled();
    expect(pageLoads.replace).not.toHaveBeenCalled();
  });

  test("signing in as another user reloads the page", async () => {
    await endSessionOverDraft();
    backend.user.id = "u2";

    signInWithPassword();

    await waitFor(() => expect(pageLoads.reload).toHaveBeenCalledTimes(1));
  });

  test("with a loginUrl the dialog shows instead of a redirect when input is kept", async () => {
    await endSessionOverDraft({ loginUrl: "https://example.com/login" });

    expect(pageLoads.replace).not.toHaveBeenCalled();
  });
});
