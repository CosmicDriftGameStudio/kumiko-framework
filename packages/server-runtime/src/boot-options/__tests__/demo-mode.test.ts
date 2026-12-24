import { describe, expect, test } from "bun:test";
import {
  buildDemoModePayload,
  DEMO_READ_ONLY_ERROR_CODE,
  type DemoModeOption,
  withDemoReadOnlyFetch,
} from "../demo-mode.ts";

const ENV = {
  DEMO_ADMIN_EMAIL: "host@demo.example",
  DEMO_ADMIN_PASSWORD: "host-password-1234",
  DEMO_SYSADMIN_EMAIL: "sys@demo.example",
  DEMO_SYSADMIN_PASSWORD: "sys-password-12345",
};

function demoFetch(options: Partial<DemoModeOption> = {}) {
  const seen: (string | undefined)[] = [];
  const handler = async (_req: Request, socketAddress?: string): Promise<Response> => {
    seen.push(socketAddress);
    return new Response("passed");
  };
  const fetch = withDemoReadOnlyFetch(handler, { readOnly: true, ...options });
  return {
    seen,
    handler,
    fetch,
    request: (method: string, path: string, socketAddress?: string) =>
      fetch(new Request(`http://demo.test${path}`, { method }), socketAddress),
    upgrade: () =>
      fetch(new Request("http://demo.test/api/ws/live", { headers: { upgrade: "websocket" } })),
  };
}

describe("withDemoReadOnlyFetch", () => {
  test("read-only blocks a write with 403 demo_read_only", async () => {
    const demo = demoFetch();
    const res = await demo.request("POST", "/api/write", "1.2.3.4");
    expect(res.status).toBe(403);
    const body: unknown = await res.json();
    expect(body).toMatchObject({ isSuccess: false, error: { code: DEMO_READ_ONLY_ERROR_CODE } });
    expect(demo.seen).toStrictEqual([]);
  });

  test("queries, login and GETs pass, with the socket address forwarded", async () => {
    const demo = demoFetch();
    await demo.request("POST", "/api/query", "1.2.3.4");
    await demo.request("POST", "/api/auth/login", "5.6.7.8");
    await demo.request("GET", "/anything", "9.9.9.9");
    expect(demo.seen).toStrictEqual(["1.2.3.4", "5.6.7.8", "9.9.9.9"]);
  });

  test.each([
    ["POST", "/upload"],
    ["PUT", "/files/abc"],
    ["DELETE", "/api/anything"],
    ["POST", "/unsubscribe"],
    ["POST", "/api/query/"],
    ["POST", "/api/auth/login/"],
  ])("%s %s is blocked, only the exact allowlist paths pass", async (method, path) => {
    const demo = demoFetch();
    expect((await demo.request(method, path)).status).toBe(403);
    expect(demo.seen).toStrictEqual([]);
  });

  test("a WebSocket upgrade is blocked, because the socket writes after the upgrade", async () => {
    const demo = demoFetch();
    const res = await demo.upgrade();
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: { code: "demo_read_only" } });
    expect(demo.seen).toStrictEqual([]);
  });

  test("allowedWritePaths opens an extra path and a WebSocket route", async () => {
    const demo = demoFetch({ allowedWritePaths: ["/api/auth/signup", "/api/ws/live"] });
    expect((await demo.request("POST", "/api/auth/signup")).status).toBe(200);
    expect((await demo.upgrade()).status).toBe(200);
  });

  test("readOnly false keeps the handler untouched", () => {
    const demo = demoFetch({ readOnly: false });
    expect(demo.fetch).toBe(demo.handler);
  });
});

describe("buildDemoModePayload", () => {
  const admin = { role: "admin", email: ENV.DEMO_ADMIN_EMAIL, password: ENV.DEMO_ADMIN_PASSWORD };
  const sysadmin = {
    role: "sysadmin",
    email: ENV.DEMO_SYSADMIN_EMAIL,
    password: ENV.DEMO_SYSADMIN_PASSWORD,
  };
  const label = { de: "Verwalter", en: "Property manager" };

  test.each<[string, DemoModeOption, Record<string, unknown>[]]>([
    ["no account unless the notice lists it", { readOnly: true }, []],
    ["only the listed account", { readOnly: true, notice: { accounts: ["admin"] } }, [admin]],
    ["no account while writable", { readOnly: false, notice: { accounts: ["admin"] } }, []],
    [
      "the label of an account entry",
      { readOnly: true, notice: { accounts: [{ role: "admin", label }, "sysadmin"] } },
      [{ ...admin, label }, sysadmin],
    ],
  ])("publishes %s", (_case, option, accounts) => {
    const published: unknown = buildDemoModePayload(option, ENV).notice.accounts;
    expect(published).toEqual(accounts);
  });

  test("passes text and links through", () => {
    const notice = {
      text: { en: "Read-only demo" },
      links: [{ label: { en: "Docs" }, href: "https://docs.example" }],
    };
    expect(buildDemoModePayload({ readOnly: true, notice }, {})).toEqual({
      readOnly: true,
      notice: { ...notice, accounts: [] },
    });
  });
});
