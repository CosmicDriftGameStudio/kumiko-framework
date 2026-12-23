import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import {
  createStaticLocaleResolver,
  LocaleProvider,
  PrimitivesProvider,
} from "@cosmicdrift/kumiko-renderer";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { createLoginRoute, isDeepLinkPath, makeAuthGate } from "../auth-gate.tsx";
import { defaultTranslations } from "../i18n.ts";
import { type SessionApi, SessionProvider, type SessionState } from "../session.tsx";
import {
  clearCsrfCookie,
  makeSessionApi,
  renderWithProviders,
  setCsrfCookie,
} from "./test-utils.tsx";

function CustomLogin(): ReactNode {
  return <div data-testid="custom-login">custom-login</div>;
}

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

const protectedChild = <div data-testid="protected">secret</div>;

describe("makeAuthGate", () => {
  function renderGate(session: SessionApi) {
    const Gate = makeAuthGate({ loginScreen: CustomLogin });
    return renderWithProviders(<Gate>{protectedChild}</Gate>, { session });
  }

  test("loading → renders placeholder, not children, not login", () => {
    const { container } = renderGate(makeSessionApi({ status: "loading", user: null }));
    expect(screen.queryByTestId("protected")).toBeNull();
    expect(screen.queryByTestId("custom-login")).toBeNull();
    // The placeholder is rendered as a non-empty tree.
    expect(container.firstChild).not.toBeNull();
  });

  test("unauthenticated → renders LoginComponent, not children", () => {
    renderGate(makeSessionApi({ status: "unauthenticated", user: null }));
    screen.getByTestId("custom-login");
    expect(screen.queryByTestId("protected")).toBeNull();
  });

  test("authenticated → renders children, not login", () => {
    renderGate(makeSessionApi());
    screen.getByTestId("protected");
    expect(screen.queryByTestId("custom-login")).toBeNull();
  });
});

function LoginWithMfaTrigger({
  onMfaChallenge,
}: {
  readonly onMfaChallenge?: (challengeToken: string) => void;
}): ReactNode {
  return (
    <button type="button" data-testid="trigger-mfa" onClick={() => onMfaChallenge?.("token-123")}>
      trigger
    </button>
  );
}

function CustomMfaVerify({ challengeToken }: { readonly challengeToken: string }): ReactNode {
  return <div data-testid="mfa-verify">{challengeToken}</div>;
}

function LoginWithMfaSetupTrigger({
  onMfaSetupRequired,
}: {
  readonly onMfaSetupRequired?: (preauthSetupToken: string, accountLabel: string) => void;
}): ReactNode {
  return (
    <button
      type="button"
      data-testid="trigger-mfa-setup"
      onClick={() => onMfaSetupRequired?.("setup-token-123", "user@example.com")}
    >
      trigger
    </button>
  );
}

function CustomMfaSetup({
  preauthSetupToken,
  accountLabel,
  onSuccess,
}: {
  readonly preauthSetupToken: string;
  readonly accountLabel: string;
  readonly onSuccess?: () => void;
}): ReactNode {
  return (
    <div data-testid="mfa-setup">
      <span data-testid="mfa-setup-info">
        {preauthSetupToken}:{accountLabel}
      </span>
      <button type="button" data-testid="complete-mfa-setup" onClick={() => onSuccess?.()}>
        complete
      </button>
    </div>
  );
}

type LoginRouteOptions = Parameters<typeof createLoginRoute>[0];

function renderLoginRoute(options: LoginRouteOptions, status: SessionState["status"]) {
  const LoginRoute = createLoginRoute(options);
  const session = makeSessionApi({ status });
  return { ...renderWithProviders(<LoginRoute />, { session }), session };
}

// makeAuthGate delegates the MFA screen wiring to createLoginRoute, so both mounts must behave alike.
const mounts: ReadonlyArray<readonly [string, (options: LoginRouteOptions) => void]> = [
  ["createLoginRoute", (options) => void renderLoginRoute(options, "unauthenticated")],
  [
    "makeAuthGate",
    (options) => {
      const Gate = makeAuthGate(options);
      const session = makeSessionApi({ status: "unauthenticated" });
      renderWithProviders(<Gate>{protectedChild}</Gate>, { session });
    },
  ],
];

const mfaVerify = { loginScreen: LoginWithMfaTrigger, mfaVerifyScreen: CustomMfaVerify };
const mfaSetup = { loginScreen: LoginWithMfaSetupTrigger, mfaSetupScreen: CustomMfaSetup };

describe("createLoginRoute", () => {
  test("authenticated + onAuthenticated → renders nothing, fires onAuthenticated exactly once", () => {
    const onAuthenticated = mock(() => {});
    const options = { loginScreen: CustomLogin, onAuthenticated };
    const { container } = renderLoginRoute(options, "authenticated");
    expect(container.firstChild).toBeNull();
    expect(onAuthenticated).toHaveBeenCalledTimes(1);
  });

  test("authenticated without onAuthenticated → LoginComponent (standalone mount)", () => {
    renderLoginRoute({ loginScreen: CustomLogin }, "authenticated");
    screen.getByTestId("custom-login");
  });

  test.each(mounts)("%s: onMfaChallenge → MfaVerifyComponent with the token", (_name, mount) => {
    mount(mfaVerify);
    fireEvent.click(screen.getByTestId("trigger-mfa"));
    expect(screen.getByTestId("mfa-verify").textContent).toBe("token-123");
  });

  // An app that wires its own onMfaChallenge but forgets mfaVerifyScreen still gets the callback;
  // a refactor of that ternary must not swap the fallback direction.
  test("without mfaVerifyScreen → loginScreenProps.onMfaChallenge gets the token", () => {
    const onMfaChallenge = mock<(challengeToken: string) => void>();
    renderLoginRoute(
      { loginScreen: LoginWithMfaTrigger, loginScreenProps: { onMfaChallenge } },
      "unauthenticated",
    );
    fireEvent.click(screen.getByTestId("trigger-mfa"));
    expect(onMfaChallenge).toHaveBeenCalledWith("token-123");
    expect(screen.queryByTestId("mfa-verify")).toBeNull();
  });

  test.each(mounts)("%s: onMfaSetupRequired → setup screen with token + label", (_name, mount) => {
    mount(mfaSetup);
    fireEvent.click(screen.getByTestId("trigger-mfa-setup"));
    expect(screen.getByTestId("mfa-setup-info").textContent).toBe(
      "setup-token-123:user@example.com",
    );
  });

  test("MfaSetupComponent onSuccess → clears the request and refreshes the session", async () => {
    const { session } = renderLoginRoute(mfaSetup, "unauthenticated");
    fireEvent.click(screen.getByTestId("trigger-mfa-setup"));
    screen.getByTestId("mfa-setup");
    fireEvent.click(screen.getByTestId("complete-mfa-setup"));
    expect(session.refresh).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.queryByTestId("mfa-setup")).toBeNull();
    });
  });
});

// Real SessionProvider (no mocked SessionContext) — proves the actual
// bootstrap-failure wiring end to end: hasLikelyAuthSession → fetchTenants
// throws → doRefresh catches → "error" status → SessionBootstrapErrorScreen.
// Uses makeAuthGate + SessionProvider directly instead of makeSessionAuthGate:
// client-plugin.test.tsx mocks makeSessionAuthGate process-wide via bun:test's
// shared module registry, which would silently no-op it here too.
describe("makeSessionAuthGate — session bootstrap failure", () => {
  const resolver = createStaticLocaleResolver({ locale: "en" });
  const originalFetch = globalThis.fetch;

  function renderRealSession(ui: ReactNode) {
    return render(
      <PrimitivesProvider value={defaultPrimitives}>
        <LocaleProvider resolver={resolver} fallbackBundles={[defaultTranslations]}>
          <SessionProvider>{ui}</SessionProvider>
        </LocaleProvider>
      </PrimitivesProvider>,
    );
  }

  beforeEach(() => {
    setCsrfCookie("gate-test-token");
  });

  afterEach(() => {
    clearCsrfCookie();
    globalThis.fetch = originalFetch;
  });

  const tenantsOk = () =>
    new Response(JSON.stringify({ tenants: [], activeTenantId: "t1" }), { status: 200 });

  function stubFetch(routes: Record<string, () => Response>) {
    globalThis.fetch = mock(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      return routes[url]?.() ?? new Response(null, { status: 404 });
    }) as unknown as typeof fetch;
  }

  function renderGatedApp() {
    const Gate = makeAuthGate();
    renderRealSession(<Gate>{protectedChild}</Gate>);
  }

  async function expectErrorScreen(httpStatus: string) {
    const errorScreen = await waitFor(() => screen.getByTestId("session-bootstrap-error"));
    expect(errorScreen.getAttribute("data-http-status")).toBe(httpStatus);
    expect(screen.queryByTestId("protected")).toBeNull();
  }

  test("429 on GET /auth/tenants → error screen with status 429; retry recovers", async () => {
    let tenantsCalls = 0;
    const user = { id: "u1", email: "u@example.com", displayName: "U", roles: "[]" };
    stubFetch({
      "/api/auth/tenants": () => {
        tenantsCalls++;
        return tenantsCalls === 1 ? new Response(null, { status: 429 }) : tenantsOk();
      },
      "/api/query": () => new Response(JSON.stringify({ data: user }), { status: 200 }),
    });
    renderGatedApp();
    await expectErrorScreen("429");

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => {
      screen.getByTestId("protected");
    });
    expect(tenantsCalls).toBe(2);
  });

  test("500 on POST /api/query (user:me) → error screen with status 500", async () => {
    stubFetch({
      "/api/auth/tenants": tenantsOk,
      "/api/query": () => new Response(null, { status: 500 }),
    });
    renderGatedApp();
    await expectErrorScreen("500");
  });

  test("network failure on GET /auth/tenants → error screen with status network", async () => {
    globalThis.fetch = mock(async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    renderGatedApp();
    await expectErrorScreen("network");
  });

  test("permanent 500 → Sign out button posts /api/auth/logout", async () => {
    const logoutCalls: string[] = [];
    stubFetch({
      "/api/auth/logout": () => {
        logoutCalls.push("/api/auth/logout");
        return new Response(null, { status: 200 });
      },
      "/api/auth/tenants": tenantsOk,
      "/api/query": () => new Response(null, { status: 500 }),
    });
    renderGatedApp();

    await waitFor(() => screen.getByTestId("session-bootstrap-error"));
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => {
      expect(logoutCalls).toEqual(["/api/auth/logout"]);
    });
  });
});
