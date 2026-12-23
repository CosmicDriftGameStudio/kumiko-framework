import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import {
  createStaticLocaleResolver,
  LocaleProvider,
  PrimitivesProvider,
} from "@cosmicdrift/kumiko-renderer";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import {
  makeSessionAuthGate,
  resolveLoginRedirect,
  type SessionAuthGateOptions,
} from "../auth-gate.tsx";
import { defaultTranslations } from "../i18n.ts";
import { useSession } from "../session.tsx";
import { clearCsrfCookie, setCsrfCookie } from "./test-utils.tsx";

const originalFetch = globalThis.fetch;
const originalReplace = window.location.replace;
const originalAssign = window.location.assign;
const originalReload = window.location.reload;

const replaceMock = mock((_url: string | URL): void => {});
const assignMock = mock((_url: string | URL): void => {});
const reloadMock = mock((): void => {});

function LogoutButton(): ReactNode {
  const { logout } = useSession();
  return (
    <button type="button" onClick={() => void logout()}>
      sign-out
    </button>
  );
}

function renderGate(options: SessionAuthGateOptions): void {
  const Gate = makeSessionAuthGate(options);
  render(
    <PrimitivesProvider value={defaultPrimitives}>
      <LocaleProvider
        resolver={createStaticLocaleResolver({ locale: "en" })}
        fallbackBundles={[defaultTranslations]}
      >
        <Gate>
          <div data-testid="protected">secret</div>
          <LogoutButton />
        </Gate>
      </LocaleProvider>
    </PrimitivesProvider>,
  );
}

const user = { id: "u1", email: "u@example.com", displayName: "U", roles: [] };

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const tenantsResponse = () => json({ tenants: [], activeTenantId: "t1" });
const meResponse = () => json({ data: { ...user, roles: "[]" } });

function installFetch(respond: (url: string) => Response): void {
  globalThis.fetch = mock(async (input: RequestInfo | URL) =>
    respond(typeof input === "string" ? input : input.toString()),
  ) as unknown as typeof fetch;
}

function mockBackend(opts: { readonly signedIn: boolean }): void {
  installFetch((url) => {
    if (!opts.signedIn) return new Response(null, { status: 401 });
    if (url === "/api/auth/tenants") return tenantsResponse();
    if (url === "/api/query") return meResponse();
    return new Response(null, { status: 200 });
  });
}

function mockLoginBackend(loginBody: Record<string, unknown> = {}): void {
  let loggedIn = false;
  installFetch((url) => {
    if (url === "/api/auth/login") {
      loggedIn = true;
      // The server sets the csrf cookie with the session; the gate only refreshes when it is present.
      setCsrfCookie("login-mock-token");
      const session = Object.keys(loginBody).length > 0 ? loginBody : { token: "t", user };
      return json({ isSuccess: true, ...session });
    }
    if (!loggedIn) return new Response(null, { status: 401 });
    if (url === "/api/auth/tenants") return tenantsResponse();
    if (url === "/api/query") return meResponse();
    return new Response(null, { status: 401 });
  });
}

async function submitLogin(): Promise<void> {
  await waitFor(() => screen.getByLabelText(/^Email/));
  fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: "u@example.com" } });
  fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: "pw-1234567" } });
  fireEvent.click(screen.getByRole("button", { name: /sign in/i }));
}

async function signInAt(
  currentUrl: string,
  options: SessionAuthGateOptions,
  loginBody?: Record<string, unknown>,
): Promise<void> {
  window.history.replaceState(null, "", currentUrl);
  mockLoginBackend(loginBody);
  renderGate(options);
  await submitLogin();
}

function visitSignedOut(currentUrl: string, options: SessionAuthGateOptions): void {
  window.history.replaceState(null, "", currentUrl);
  mockBackend({ signedIn: false });
  renderGate(options);
}

const expectReplacedWith = (url: string) =>
  waitFor(() => expect(replaceMock).toHaveBeenCalledWith(url));

beforeEach(() => {
  replaceMock.mockClear();
  assignMock.mockClear();
  reloadMock.mockClear();
  window.location.replace = replaceMock as typeof window.location.replace;
  window.location.assign = assignMock as typeof window.location.assign;
  window.location.reload = reloadMock as typeof window.location.reload;
});

afterEach(() => {
  window.location.replace = originalReplace;
  window.location.assign = originalAssign;
  window.location.reload = originalReload;
  globalThis.fetch = originalFetch;
  clearCsrfCookie();
});

describe("auth gate with loginUrl", () => {
  test("unauthenticated visit redirects to loginUrl with the current path as next", async () => {
    visitSignedOut("/a/settings?tab=2", { loginUrl: "https://example.com/login" });

    await waitFor(() => expect(replaceMock).toHaveBeenCalledTimes(1));
    expect(replaceMock.mock.calls[0]?.[0]).toBe(
      "https://example.com/login?next=%2Fa%2Fsettings%3Ftab%3D2",
    );
    expect(screen.queryByTestId("protected")).toBeNull();
    expect(screen.queryByLabelText(/password/i)).toBeNull();
  });

  test.each(["/login", "/login?next=%2Fa%2Fsettings"])(
    "a gate on the loginUrl page itself (%s) does not redirect",
    async (currentUrl) => {
      visitSignedOut(currentUrl, { loginUrl: "/login" });

      // No csrf cookie: the session settles unauthenticated without a fetch; act flushes that and the gate effect.
      await act(async () => {});
      expect(replaceMock).not.toHaveBeenCalled();
      screen.getByLabelText(/password/i);
    },
  );

  test("without loginUrl the built-in login screen renders and nothing navigates", async () => {
    mockBackend({ signedIn: false });

    renderGate({});

    await waitFor(() => screen.getByLabelText(/password/i));
    expect(replaceMock).not.toHaveBeenCalled();
  });

  test("authenticated session does not redirect", async () => {
    setCsrfCookie("login-url-test-token");
    mockBackend({ signedIn: true });

    renderGate({ loginUrl: "/login" });

    await waitFor(() => screen.getByTestId("protected"));
    expect(replaceMock).not.toHaveBeenCalled();
  });

  test("a javascript: loginUrl is rejected when the gate is built", () => {
    expect(() => makeSessionAuthGate({ loginUrl: "javascript:alert(1)" })).toThrow(/loginUrl/);
  });
});

const stubScreen =
  (label: string) =>
  ({ onSuccess }: { readonly onSuccess?: () => void }): ReactNode => (
    <button type="button" onClick={() => onSuccess?.()}>
      {label}
    </button>
  );

describe("auth gate login route and builder", () => {
  test("a function loginUrl gets the active locale and the current path", async () => {
    window.history.replaceState(null, "", "/a/settings?tab=2");
    mockBackend({ signedIn: false });
    const buildUrl = mock(
      (locale: string, returnPath: string) =>
        `/${locale}/login?next=${encodeURIComponent(returnPath)}`,
    );

    renderGate({ loginUrl: buildUrl });

    await waitFor(() => expect(replaceMock).toHaveBeenCalledTimes(1));
    expect(buildUrl).toHaveBeenCalledWith("en", "/a/settings?tab=2");
    expect(replaceMock.mock.calls[0]?.[0]).toBe("/en/login?next=%2Fa%2Fsettings%3Ftab%3D2");
  });

  test("a function loginUrl returning a javascript: URL is refused", () => {
    expect(() =>
      resolveLoginRedirect(() => "javascript:alert(1)", "en", {
        origin: "https://app.example",
        pathname: "/a",
        search: "",
        hash: "",
      }),
    ).toThrow(/loginUrl/);
  });

  test.each(["string", "function"] as const)(
    "on the login route (%s loginUrl) the gate renders the login screen",
    async (kind) => {
      visitSignedOut("/en/login?next=%2Fa%2Fsettings", {
        loginUrl: kind === "string" ? "/en/login" : (locale) => `/${locale}/login`,
      });

      await waitFor(() => screen.getByLabelText(/password/i));
      expect(replaceMock).not.toHaveBeenCalled();
    },
  );

  const NEXT_ROUTE = "/login?next=%2Fa%2Fsettings%3Ftab%3D2";

  test("a successful login on the login route follows a valid next", async () => {
    await signInAt(NEXT_ROUTE, { loginUrl: "/login" });

    await expectReplacedWith("/a/settings?tab=2");
  });

  test("a successful MFA verify follows a valid next", async () => {
    await signInAt(
      NEXT_ROUTE,
      { loginUrl: "/login", mfaVerifyScreen: stubScreen("verify-mfa") },
      { mfaRequired: true, challengeToken: "ch-1" },
    );
    fireEvent.click(await screen.findByRole("button", { name: "verify-mfa" }));

    await expectReplacedWith("/a/settings?tab=2");
  });

  test("a successful MFA setup refreshes the session, then follows a valid next", async () => {
    await signInAt(
      NEXT_ROUTE,
      { loginUrl: "/login", mfaSetupScreen: stubScreen("setup-mfa") },
      { mfaSetupRequired: true, preauthSetupToken: "pre-1" },
    );
    fireEvent.click(await screen.findByRole("button", { name: "setup-mfa" }));

    await expectReplacedWith("/a/settings?tab=2");
    screen.getByTestId("protected");
  });

  test("a loginUrl builder returning an invalid URL falls back to the login screen", async () => {
    window.history.replaceState(null, "", "/a/settings");
    mockBackend({ signedIn: false });
    const errorSpy = spyOn(console, "error").mockImplementation(() => {});

    renderGate({ loginUrl: () => "javascript:alert(1)" });

    await waitFor(() => screen.getByLabelText(/password/i));
    expect(replaceMock).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  test("a successful login ignores an open-redirect next", async () => {
    await signInAt("/login?next=%2F%2Fevil.example", { loginUrl: "/login" });

    await act(async () => {});
    expect(replaceMock).not.toHaveBeenCalled();
  });
});

describe("login on a deep link without loginUrl", () => {
  const loginBody = { token: "t", user, landingPath: "/home" };

  test("on /members the page is kept after login", async () => {
    await signInAt("/members", {}, loginBody);

    await waitFor(() => screen.getByTestId("protected"));
    expect(replaceMock).not.toHaveBeenCalled();
  });

  test.each([
    ["on /members a next in the URL still wins", "/members?next=%2Fmembers%2F7", "/members/7"],
    ["on / the postAuthLanding wins", "/", "/home"],
    ["on the built-in login route the postAuthLanding wins", "/login", "/home"],
  ])("%s", async (_, currentUrl, target) => {
    await signInAt(currentUrl, {}, loginBody);

    await expectReplacedWith(target);
  });

  test("a successful MFA verify on /members keeps the page", async () => {
    await signInAt(
      "/members",
      {
        mfaVerifyScreen: ({ onSuccess }) => (
          <button type="button" onClick={() => onSuccess?.("/home")}>
            verify-mfa
          </button>
        ),
      },
      { mfaRequired: true, challengeToken: "ch-1" },
    );
    fireEvent.click(await screen.findByRole("button", { name: "verify-mfa" }));

    await act(async () => {});
    expect(replaceMock).not.toHaveBeenCalled();
  });
});

describe("logout target", () => {
  async function signInAndLogout(options: SessionAuthGateOptions): Promise<void> {
    setCsrfCookie("logout-test-token");
    mockBackend({ signedIn: true });
    renderGate(options);
    await waitFor(() => screen.getByTestId("protected"));
    fireEvent.click(screen.getByRole("button", { name: "sign-out" }));
  }

  test("postLogoutUrl navigates there without reload and without racing the login redirect", async () => {
    await signInAndLogout({ postLogoutUrl: "https://example.com/bye", loginUrl: "/login" });

    await waitFor(() => expect(assignMock).toHaveBeenCalledWith("https://example.com/bye"));
    expect(reloadMock).not.toHaveBeenCalled();
    expect(replaceMock).not.toHaveBeenCalled();
  });

  test("without postLogoutUrl logout still reloads", async () => {
    await signInAndLogout({});

    await waitFor(() => expect(reloadMock).toHaveBeenCalledTimes(1));
    expect(assignMock).not.toHaveBeenCalled();
  });

  test("a loginUrl gate does not redirect while logout reloads", async () => {
    await signInAndLogout({ loginUrl: "/login" });

    await waitFor(() => expect(reloadMock).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(reloadMock).toHaveBeenCalledTimes(1);
    expect(assignMock).not.toHaveBeenCalled();
    expect(replaceMock).not.toHaveBeenCalled();
    screen.getByTestId("protected");
  });
});
