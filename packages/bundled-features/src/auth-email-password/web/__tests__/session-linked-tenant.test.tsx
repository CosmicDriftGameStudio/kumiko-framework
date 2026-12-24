import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import {
  createStaticLocaleResolver,
  kumikoDefaultTranslations,
  LocaleProvider,
  PrimitivesProvider,
} from "@cosmicdrift/kumiko-renderer";
import { readActiveTenantId } from "@cosmicdrift/kumiko-renderer/live";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { type ReactNode, useEffect } from "react";
import {
  type MfaSetupComponentProps,
  type MfaVerifyComponentProps,
  makeSessionAuthGate,
  type SessionAuthGateOptions,
} from "../auth-gate.tsx";
import { defaultTranslations } from "../i18n.ts";
import { useSession } from "../session.tsx";
import { clearCsrfCookie, setCsrfCookie } from "./test-utils.tsx";

const HOME = "t-home";
const OFFICE = "t-office";
const HOME_NAME = "Home Ltd";
const OFFICE_NAME = "Office GmbH";

const originalFetch = globalThis.fetch;
const originalHref = window.location.href;
const originalReload = window.location.reload;
const originalReplace = window.location.replace;
const reloadMock = mock((): void => {});
const replaceMock = mock((_url: string | URL): void => {});

// What the app below the gate did: it must do nothing before the person chose.
const appMounts: (string | null)[] = [];
const appRequests: string[] = [];

function App(): ReactNode {
  useEffect(() => {
    appMounts.push(window.location.search);
    void fetch("/api/query", { method: "POST", body: JSON.stringify({ type: "app:query:data" }) });
  }, []);
  return <div data-testid="app">app</div>;
}

let acceptFactor = (): void => {};

// Like the real pages: the code page reads the session again before onSuccess, the setup page does not.
function CodePage({
  challengeToken,
  onSuccess,
  onCancel,
  cancelLabel,
}: MfaVerifyComponentProps): ReactNode {
  const { refresh } = useSession();
  const confirm = async (): Promise<void> => {
    acceptFactor();
    await refresh();
    onSuccess?.();
  };
  return (
    <>
      <p>{`code ${challengeToken}`}</p>
      <button type="button" onClick={() => void confirm()}>
        Confirm
      </button>
      <button type="button" onClick={() => onCancel?.()}>
        {cancelLabel}
      </button>
    </>
  );
}
function SetupPage({
  preauthSetupToken,
  onSuccess,
  onCancel,
  cancelLabel,
}: MfaSetupComponentProps): ReactNode {
  return (
    <>
      <p>{`setup ${preauthSetupToken}`}</p>
      <button type="button" onClick={() => onSuccess?.()}>
        Confirm
      </button>
      <button type="button" onClick={() => onCancel?.()}>
        {cancelLabel}
      </button>
    </>
  );
}
const factorScreens: SessionAuthGateOptions = {
  mfaVerifyScreen: CodePage,
  mfaSetupScreen: SetupPage,
};

describe("a link from a mail into another administration asks before it switches", () => {
  const switches: unknown[] = [];
  let activeTenantId = HOME;
  let switchStatus = 200;
  let sessionEnded = false;
  let pendingFactor: Record<string, unknown> | null = null;
  let tenantNames = true;
  let landingPath: string | undefined;
  let membership = [HOME, OFFICE];

  function mockBackend(): void {
    globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/tenants") {
        if (sessionEnded) return new Response(null, { status: 401 });
        const tenants = membership.map((tenantId) => ({
          tenantId,
          roles: [],
          ...(tenantNames && { name: tenantId === HOME ? HOME_NAME : OFFICE_NAME }),
        }));
        return new Response(JSON.stringify({ tenants, activeTenantId }), { status: 200 });
      }
      if (url === "/api/auth/switch-tenant") {
        const { tenantId } = JSON.parse(String(init?.body));
        switches.push(tenantId);
        if (pendingFactor !== null) {
          return new Response(JSON.stringify({ isSuccess: true, ...pendingFactor }), {
            status: 200,
          });
        }
        if (switchStatus === 200) activeTenantId = tenantId;
        return new Response("{}", { status: switchStatus });
      }
      if (url === "/api/auth/login") {
        setCsrfCookie("linked-tenant-after-login");
        const user = { id: "u1", tenantId: HOME, roles: [] };
        return new Response(JSON.stringify({ isSuccess: true, token: "t", user, landingPath }), {
          status: 200,
        });
      }
      if (url === "/api/query") {
        const type = JSON.parse(String(init?.body)).type;
        if (type === "app:query:data") {
          appRequests.push(type);
          return new Response(JSON.stringify({ data: {} }), { status: 200 });
        }
        const data = { id: "u1", email: "ines@example.com", displayName: "Ines", roles: "[]" };
        return new Response(JSON.stringify({ data }), { status: 200 });
      }
      return new Response(null, { status: 404 });
    }) as unknown as typeof fetch;
  }

  beforeEach(() => {
    appMounts.length = 0;
    appRequests.length = 0;
    switches.length = 0;
    activeTenantId = HOME;
    switchStatus = 200;
    sessionEnded = false;
    pendingFactor = null;
    acceptFactor = () => {
      activeTenantId = OFFICE;
    };
    tenantNames = true;
    landingPath = undefined;
    membership = [HOME, OFFICE];
    reloadMock.mockClear();
    replaceMock.mockClear();
    window.location.reload = reloadMock as typeof window.location.reload;
    window.location.replace = replaceMock as typeof window.location.replace;
    setCsrfCookie("linked-tenant-test-token");
    mockBackend();
  });

  afterEach(() => {
    // The preload's cleanup runs after this hook: an App effect flushed by that unmount would hit the real fetch.
    cleanup();
    clearCsrfCookie();
    globalThis.fetch = originalFetch;
    window.location.reload = originalReload;
    window.location.replace = originalReplace;
    window.history.replaceState(null, "", originalHref);
  });

  function open(search: string, gateOptions: SessionAuthGateOptions = {}, path = "/credit"): void {
    window.history.replaceState({ keep: "state" }, "", `${path}${search}`);
    const Gate = makeSessionAuthGate(gateOptions);
    render(
      <PrimitivesProvider value={defaultPrimitives}>
        <LocaleProvider
          resolver={createStaticLocaleResolver({ locale: "en" })}
          fallbackBundles={[defaultTranslations, kumikoDefaultTranslations]}
        >
          <Gate>
            <App />
          </Gate>
        </LocaleProvider>
      </PrimitivesProvider>,
    );
  }

  const STAY_BUTTON = /^Stay/;

  async function openAndWaitForQuestion(options: SessionAuthGateOptions = {}): Promise<void> {
    open(`?id=c-1&notificationTenant=${OFFICE}`, options);
    await screen.findByRole("button", { name: STAY_BUTTON });
  }

  test("names both administrations and keeps the app unmounted and silent", async () => {
    await openAndWaitForQuestion();
    screen.getByText(`This page belongs to ${OFFICE_NAME}`);
    screen.getByText(`You are currently working in ${HOME_NAME}. To open it, switch workspaces.`);
    screen.getByRole("button", { name: `Switch to ${OFFICE_NAME}` });
    screen.getByRole("button", { name: `Stay in ${HOME_NAME}` });
    expect(appMounts).toEqual([]);
    expect(appRequests).toEqual([]);
    expect(switches).toStrictEqual([]);
    // Kept until the person chose: a reload of the open question asks again.
    expect(window.location.search).toBe(`?id=c-1&notificationTenant=${OFFICE}`);
  });

  test("switching changes the administration, then loads the link's address", async () => {
    await openAndWaitForQuestion();
    fireEvent.click(screen.getByRole("button", { name: `Switch to ${OFFICE_NAME}` }));
    await waitFor(() => expect(reloadMock).toHaveBeenCalledTimes(1));
    expect(switches).toEqual([OFFICE]);
    expect(window.location.search).toBe("?id=c-1");
    expect(appMounts).toEqual([]);
    expect(appRequests).toEqual([]);
    // Until the reload the page belongs to the administration it was opened in: the server refuses it.
    expect(readActiveTenantId()).toBe(HOME);
  });

  test("staying shows the app in the administration the person is in", async () => {
    await openAndWaitForQuestion();
    fireEvent.click(screen.getByRole("button", { name: `Stay in ${HOME_NAME}` }));
    await screen.findByTestId("app");
    expect(screen.queryByRole("button", { name: STAY_BUTTON })).toBeNull();
    expect(switches).toStrictEqual([]);
    expect(window.location.search).toBe("?id=c-1");
    expect(window.history.state).toEqual({ keep: "state" });
    expect(reloadMock).not.toHaveBeenCalled();
    expect(readActiveTenantId()).toBe(HOME);
  });

  test("a refused switch says so on the page and leaves both buttons", async () => {
    switchStatus = 403;
    await openAndWaitForQuestion();
    fireEvent.click(screen.getByRole("button", { name: `Switch to ${OFFICE_NAME}` }));
    await screen.findByText("The switch did not work. Please try again.");
    expect(switches).toEqual([OFFICE]);
    expect(reloadMock).not.toHaveBeenCalled();
    expect(appMounts).toEqual([]);
    screen.getByRole("button", { name: `Switch to ${OFFICE_NAME}` });
    fireEvent.click(screen.getByRole("button", { name: `Stay in ${HOME_NAME}` }));
    await screen.findByTestId("app");
  });

  test("another tab switched there first: the page loads instead of reporting a failure", async () => {
    await openAndWaitForQuestion();
    activeTenantId = OFFICE;
    switchStatus = 400;
    fireEvent.click(screen.getByRole("button", { name: `Switch to ${OFFICE_NAME}` }));
    await waitFor(() => expect(reloadMock).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("The switch did not work. Please try again.")).toBeNull();
  });

  test("a session that ended under the question leads to the sign-in and keeps the link", async () => {
    await openAndWaitForQuestion();
    sessionEnded = true;
    switchStatus = 401;
    fireEvent.click(screen.getByRole("button", { name: `Switch to ${OFFICE_NAME}` }));
    await waitFor(() => expect(reloadMock).toHaveBeenCalledTimes(1));
    expect(window.location.search).toBe(`?id=c-1&notificationTenant=${OFFICE}`);
    expect(screen.queryByText("The switch did not work. Please try again.")).toBeNull();
  });

  test.each([
    ["a code", { mfaRequired: true, challengeToken: "c" }, "code c"],
    ["a factor to set up", { mfaSetupRequired: true, preauthSetupToken: "p" }, "setup p"],
  ])(
    "an administration that asks for %s gets it before the page opens",
    async (_case, factor, step) => {
      pendingFactor = factor;
      await openAndWaitForQuestion(factorScreens);
      fireEvent.click(screen.getByRole("button", { name: `Switch to ${OFFICE_NAME}` }));
      await screen.findByText(step);
      expect(reloadMock).not.toHaveBeenCalled();
      expect(appMounts).toEqual([]);

      fireEvent.click(screen.getByRole("button", { name: "Back" }));
      fireEvent.click(screen.getByRole("button", { name: `Switch to ${OFFICE_NAME}` }));
      await screen.findByText(step);
      fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
      await waitFor(() => expect(reloadMock).toHaveBeenCalled());
      expect(appMounts).toEqual([]);
      expect(appRequests).toEqual([]);
    },
  );

  test.each([
    ["an app without a page for the second factor", { mfaRequired: true, challengeToken: "c" }],
    ["an answer that asks for a factor but brings no token", { mfaSetupRequired: true }],
  ])("%s says the switch failed", async (_name, factor) => {
    pendingFactor = factor;
    await openAndWaitForQuestion();
    fireEvent.click(screen.getByRole("button", { name: `Switch to ${OFFICE_NAME}` }));
    await screen.findByText("The switch did not work. Please try again.");
    expect(reloadMock).not.toHaveBeenCalled();
  });

  test("without names the texts say so and never show an id", async () => {
    tenantNames = false;
    await openAndWaitForQuestion();
    screen.getByText("This page belongs to another workspace");
    screen.getByRole("button", { name: "Switch workspace" });
    screen.getByRole("button", { name: "Stay here" });
    expect(document.body.textContent).not.toContain(OFFICE);
    expect(document.body.textContent).not.toContain(HOME);
  });

  test.each([
    ["the administration is already active", HOME, [HOME, OFFICE]],
    ["the person does not belong to it", "t-foreign", [HOME, OFFICE]],
  ])("asks nothing when %s, and still cleans the address", async (_case, linked, members) => {
    membership = members;
    open(`?id=c-1&notificationTenant=${linked}`);
    await screen.findByTestId("app");
    expect(screen.queryByRole("button", { name: STAY_BUTTON })).toBeNull();
    expect(switches).toStrictEqual([]);
    expect(window.location.search).toBe("?id=c-1");
  });

  test("a person with one administration meets no question", async () => {
    membership = [HOME];
    open(`?id=c-1&notificationTenant=${OFFICE}`);
    await screen.findByTestId("app");
    expect(switches).toStrictEqual([]);
  });

  test.each([
    ["a page", "/credit"],
    ["the app root, despite a landing page", "/"],
  ])(
    "a link to %s opened with an ended session keeps its parameter through the sign-in, then asks",
    async (_name, path) => {
      clearCsrfCookie();
      landingPath = "/dashboard";
      open(`?id=c-1&notificationTenant=${OFFICE}`, {}, path);
      await screen.findByLabelText(/^Email/);
      expect(window.location.search).toBe(`?id=c-1&notificationTenant=${OFFICE}`);
      expect(appMounts).toEqual([]);

      fireEvent.change(screen.getByLabelText(/^Email/), { target: { value: "ines@example.com" } });
      fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: "pw-1234567" } });
      fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

      await screen.findByRole("button", { name: STAY_BUTTON });
      expect(appMounts).toEqual([]);
      expect(appRequests).toEqual([]);
      expect(replaceMock).not.toHaveBeenCalled();
    },
  );

  test("a gate that sends the visitor to a login page hands the parameter over in next", async () => {
    clearCsrfCookie();
    open(`?id=c-1&notificationTenant=${OFFICE}`, { loginUrl: "https://example.com/login" });
    await waitFor(() => expect(replaceMock).toHaveBeenCalledTimes(1));
    const target = new URL(String(replaceMock.mock.calls[0]?.[0]));
    const next = target.searchParams.get("next") ?? "";
    expect(next).toBe(`/credit?id=c-1&notificationTenant=${OFFICE}`);
  });
});
