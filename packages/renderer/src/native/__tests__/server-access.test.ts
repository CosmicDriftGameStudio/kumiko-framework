import { describe, expect, mock, test } from "bun:test";
import type { FetchLike } from "../../live/index.ts";
import { createBearerFetch, fetchNativeAppSchema } from "../server-access.ts";

function replying(status: number, body: unknown): FetchLike {
  return async () =>
    ({
      status,
      ok: status >= 200 && status < 300,
      json: async () => body,
    }) as unknown as Response;
}

const SCHEMA = {
  features: [{ featureName: "demo", entities: {}, screens: [] }],
};

describe("fetchNativeAppSchema", () => {
  test("a valid schema loads", async () => {
    const result = await fetchNativeAppSchema({
      serverUrl: "http://srv",
      fetchWithToken: replying(200, SCHEMA),
    });
    expect(result).toEqual({ kind: "loaded", app: SCHEMA });
  });

  test("asks GET /api/schema on the server", async () => {
    const calls: string[] = [];
    await fetchNativeAppSchema({
      serverUrl: "http://srv",
      fetchWithToken: async (input) => {
        calls.push(input);
        return replying(200, SCHEMA)(input);
      },
    });
    expect(calls).toEqual(["http://srv/api/schema"]);
  });

  test("401 means the session ended, 403 means not allowed", async () => {
    expect(
      await fetchNativeAppSchema({ serverUrl: "http://srv", fetchWithToken: replying(401, null) }),
    ).toEqual({ kind: "session-ended" });
    expect(
      await fetchNativeAppSchema({ serverUrl: "http://srv", fetchWithToken: replying(403, null) }),
    ).toEqual({ kind: "unauthorized" });
  });

  test("a broken answer or a network error is a failure, not a throw", async () => {
    expect(
      await fetchNativeAppSchema({
        serverUrl: "http://srv",
        fetchWithToken: replying(200, { features: "nope" }),
      }),
    ).toEqual({ kind: "failed" });
    expect(
      await fetchNativeAppSchema({ serverUrl: "http://srv", fetchWithToken: replying(500, null) }),
    ).toEqual({ kind: "failed" });
    expect(
      await fetchNativeAppSchema({
        serverUrl: "http://srv",
        fetchWithToken: async () => {
          throw new Error("offline");
        },
      }),
    ).toEqual({ kind: "failed" });
  });
});

describe("createBearerFetch", () => {
  test("sends the current token and omits cookies", async () => {
    let token: string | undefined = "t-1";
    const base = mock(async (_input: string, _init?: RequestInit) => ({}) as Response);
    const send = createBearerFetch(() => token, base);

    await send("http://srv/api/query", { method: "POST", headers: { Accept: "application/json" } });
    token = "t-2";
    await send("http://srv/api/query");

    const first = base.mock.calls[0]?.[1];
    expect(first?.credentials).toBe("omit");
    expect(new Headers(first?.headers).get("authorization")).toBe("Bearer t-1");
    expect(new Headers(first?.headers).get("accept")).toBe("application/json");
    expect(new Headers(base.mock.calls[1]?.[1]?.headers).get("authorization")).toBe("Bearer t-2");
  });

  test("sends no authorization header without a token", async () => {
    const base = mock(async (_input: string, _init?: RequestInit) => ({}) as Response);
    await createBearerFetch(() => undefined, base)("http://srv/x");
    expect(new Headers(base.mock.calls[0]?.[1]?.headers).has("authorization")).toBe(false);
  });

  test("carries the active locale in X-Locale and follows a change", async () => {
    let locale: string | undefined = "de";
    const base = mock(async (_input: string, _init?: RequestInit) => ({}) as Response);
    const send = createBearerFetch(
      () => "t-1",
      base,
      () => locale,
    );

    await send("http://srv/api/query");
    locale = "en";
    await send("http://srv/api/query");

    expect(new Headers(base.mock.calls[0]?.[1]?.headers).get("x-locale")).toBe("de");
    expect(new Headers(base.mock.calls[1]?.[1]?.headers).get("x-locale")).toBe("en");
  });

  test("sends no X-Locale before a locale is known", async () => {
    const base = mock(async (_input: string, _init?: RequestInit) => ({}) as Response);
    await createBearerFetch(
      () => "t-1",
      base,
      () => undefined,
    )("http://srv/x");
    expect(new Headers(base.mock.calls[0]?.[1]?.headers).has("x-locale")).toBe(false);
  });
});
