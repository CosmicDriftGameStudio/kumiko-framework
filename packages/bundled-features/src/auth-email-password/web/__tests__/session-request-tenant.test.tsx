import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { createLiveDispatcher } from "@cosmicdrift/kumiko-renderer/live";
import { render, screen, waitFor } from "@testing-library/react";
import { type ReactNode, useEffect } from "react";
import { SessionProvider, useSession } from "../session.tsx";
import { clearCsrfCookie, setCsrfCookie } from "./test-utils.tsx";

const HOME = "t-home";

const originalFetch = globalThis.fetch;
const originalReload = window.location.reload;
const reloadMock = mock((): void => {});

function recordingDispatcherFetch(): {
  readonly fetch: typeof fetch;
  readonly requestHeaders: Record<string, string>[];
} {
  const requestHeaders: Record<string, string>[] = [];
  const fetchMock = mock(async (_url: string, init: RequestInit) => {
    requestHeaders.push({ ...(init.headers as Record<string, string>) });
    return new Response(JSON.stringify({ isSuccess: true, data: {} }), { status: 200 });
  });
  return { fetch: fetchMock as unknown as typeof fetch, requestHeaders };
}

let signOut: () => Promise<void> = async () => {};
let switchTo: (tenantId: string) => Promise<void> = async () => {};

function Page(): ReactNode {
  const { logout, status, switchTenant } = useSession();
  useEffect(() => {
    signOut = logout;
    switchTo = switchTenant;
  }, [logout, switchTenant]);
  if (status !== "authenticated") return null;
  return <div data-testid="page">page</div>;
}

describe("the session tells the dispatcher which administration the page belongs to", () => {
  const dispatcherCalls = recordingDispatcherFetch();
  let sendFromPage: () => Promise<void> = async () => {};

  beforeEach(() => {
    dispatcherCalls.requestHeaders.length = 0;
    reloadMock.mockClear();
    const dispatcher = createLiveDispatcher({ fetch: dispatcherCalls.fetch });
    sendFromPage = async () => {
      await dispatcher.write("app:write:x:create", {});
    };
    window.location.reload = reloadMock as typeof window.location.reload;
    setCsrfCookie("request-tenant-test-token");
    globalThis.fetch = mock(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/tenants") {
        const tenants = [{ tenantId: HOME, roles: [] }];
        return new Response(JSON.stringify({ tenants, activeTenantId: HOME }), { status: 200 });
      }
      if (url === "/api/query") {
        const data = { id: "u1", email: "ines@example.com", displayName: "Ines", roles: "[]" };
        return new Response(JSON.stringify({ data }), { status: 200 });
      }
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    clearCsrfCookie();
    globalThis.fetch = originalFetch;
    window.location.reload = originalReload;
  });

  test("a loaded session names its administration, a signed-out one names none", async () => {
    render(
      <SessionProvider>
        <Page />
      </SessionProvider>,
    );
    await screen.findByTestId("page");

    await sendFromPage();
    await signOut();
    await waitFor(() => expect(reloadMock).toHaveBeenCalled());
    await sendFromPage();

    expect(dispatcherCalls.requestHeaders[0]?.["X-Tenant"]).toBe(HOME);
    expect("X-Tenant" in (dispatcherCalls.requestHeaders[1] ?? {})).toBe(false);
  });

  test("a public page reached without a page load names none", async () => {
    const { unmount } = render(
      <SessionProvider>
        <Page />
      </SessionProvider>,
    );
    await screen.findByTestId("page");
    unmount();
    await sendFromPage();
    expect("X-Tenant" in (dispatcherCalls.requestHeaders[0] ?? {})).toBe(false);
  });

  test("after a switch the old page keeps naming its own administration until it reloads", async () => {
    render(
      <SessionProvider>
        <Page />
      </SessionProvider>,
    );
    await screen.findByTestId("page");

    await switchTo("t-office");
    await sendFromPage();

    expect(dispatcherCalls.requestHeaders[0]?.["X-Tenant"]).toBe(HOME);
  });
});
