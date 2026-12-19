import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { registerUnsavedInputSource } from "@cosmicdrift/kumiko-renderer";
import {
  type NotificationTenantSwitch,
  NotificationTenantSwitchContext,
} from "@cosmicdrift/kumiko-renderer/web";
import { render, waitFor } from "@testing-library/react";
import { type ReactNode, useContext } from "react";
import { SessionProvider } from "../session.tsx";
import { clearCsrfCookie, setCsrfCookie } from "./test-utils.tsx";

type Switch = NotificationTenantSwitch;

function Capture({ into }: { readonly into: { current: Switch | null } }): ReactNode {
  into.current = useContext(NotificationTenantSwitchContext);
  return null;
}

describe("SessionProvider offers the notification list a tenant switch", () => {
  const originalFetch = globalThis.fetch;
  const originalAssign = window.location.assign;
  const events: string[] = [];

  beforeEach(() => {
    events.length = 0;
    setCsrfCookie("switch-test-token");
    globalThis.fetch = mock(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === "/api/auth/tenants") {
        return new Response(JSON.stringify({ tenants: [], activeTenantId: "t1" }), { status: 200 });
      }
      if (url === "/api/auth/switch-tenant") {
        events.push("server-switch");
        return new Response(switchAnswer, { status: switchStatus });
      }
      return new Response(null, { status: 401 });
    }) as unknown as typeof fetch;
    window.location.assign = ((href: string) => {
      events.push(`load:${href}`);
    }) as typeof window.location.assign;
  });

  afterEach(() => {
    clearCsrfCookie();
    globalThis.fetch = originalFetch;
    window.location.assign = originalAssign;
    switchStatus = 200;
    switchAnswer = null;
  });

  let switchStatus = 200;
  let switchAnswer: string | null = null;

  async function mountSwitch(): Promise<{ current: Switch | null }> {
    const into: { current: Switch | null } = { current: null };
    render(
      <SessionProvider>
        <Capture into={into} />
      </SessionProvider>,
    );
    await waitFor(() => expect(into.current).not.toBeNull());
    return into;
  }

  test("switches at the server first and only then loads the target in the new tenant", async () => {
    const into = await mountSwitch();
    const outcome = await into.current?.switchTo("t2", "/reminders/r-1");
    expect(outcome).toBe("switched");
    expect(events).toEqual(["server-switch", "load:/reminders/r-1"]);
  });

  test("a refused switch throws and loads nothing", async () => {
    switchStatus = 403;
    const into = await mountSwitch();
    await expect(into.current?.switchTo("t2", "/reminders/r-1")).rejects.toThrow();
    expect(events).toEqual(["server-switch"]);
  });

  test("a tenant that asks for a second factor is opened with the question, not silently skipped", async () => {
    switchAnswer = JSON.stringify({ isSuccess: true, mfaRequired: true, challengeToken: "c" });
    const into = await mountSwitch();
    await into.current?.switchTo("t2", "/reminders/r-1");
    const target = `${window.location.origin}/reminders/r-1?notificationTenant=t2`;
    expect(events).toEqual(["server-switch", `load:${target}`]);
  });

  test("unsaved input stops the switch before the server is touched", async () => {
    const unregister = registerUnsavedInputSource(() => true);
    try {
      const into = await mountSwitch();
      const outcome = await into.current?.switchTo("t2", "/reminders/r-1");
      expect(outcome).toBe("unsaved-input");
      expect(events).toEqual([]);
    } finally {
      unregister();
    }
  });
});
