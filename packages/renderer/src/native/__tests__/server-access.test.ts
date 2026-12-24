import { describe, expect, mock, test } from "bun:test";
import type { FetchLike } from "../../live/index.ts";
import { fakeDisk, fakeFileStore } from "../outbox/__tests__/fake-file-store.ts";
import {
  createBearerFetch,
  fetchNativeAppSchema,
  loadNativeAppSchema,
  removeCachedAppSchema,
} from "../server-access.ts";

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

  test("a broken answer or a server error is a failure, not a throw", async () => {
    expect(
      await fetchNativeAppSchema({
        serverUrl: "http://srv",
        fetchWithToken: replying(200, { features: "nope" }),
      }),
    ).toEqual({ kind: "failed" });
    expect(
      await fetchNativeAppSchema({ serverUrl: "http://srv", fetchWithToken: replying(500, null) }),
    ).toEqual({ kind: "failed" });
  });

  test("a request that never reaches the server is unreachable", async () => {
    expect(
      await fetchNativeAppSchema({
        serverUrl: "http://srv",
        fetchWithToken: async () => {
          throw new TypeError("Network request failed");
        },
      }),
    ).toEqual({ kind: "unreachable" });
  });
});

const offline: FetchLike = async () => {
  throw new TypeError("Network request failed");
};

describe("loadNativeAppSchema", () => {
  const A = "https://a.example";
  type Who = { readonly userId?: string; readonly tenantId?: string; readonly serverUrl?: string };

  function loader(fileStore: ReturnType<typeof fakeFileStore>) {
    return (fetchWithToken: FetchLike, who: Who = {}) =>
      loadNativeAppSchema({
        serverUrl: who.serverUrl ?? A,
        fetchWithToken,
        fileStore,
        userId: who.userId ?? "user-1",
        tenantId: who.tenantId ?? "tenant-1",
      });
  }

  test("a load fills the cache, an unreachable server opens it", async () => {
    const load = loader(fakeFileStore(fakeDisk()));
    expect((await load(replying(200, SCHEMA))).kind).toBe("loaded");
    expect(await load(offline)).toEqual({ kind: "cached", app: SCHEMA });
  });

  test("the cache belongs to one server, one user and one tenant", async () => {
    const load = loader(fakeFileStore(fakeDisk()));
    await load(replying(200, SCHEMA));
    expect(await load(offline, { userId: "user-2" })).toEqual({ kind: "unreachable" });
    expect(await load(offline, { tenantId: "tenant-2" })).toEqual({ kind: "unreachable" });
    expect(await load(offline, { serverUrl: "https://b.example" })).toEqual({
      kind: "unreachable",
    });
  });

  test("401, 403 and a server error never fall back to the cache", async () => {
    const load = loader(fakeFileStore(fakeDisk()));
    await load(replying(200, SCHEMA));
    expect(await load(replying(401, null))).toEqual({ kind: "session-ended" });
    expect(await load(replying(403, null))).toEqual({ kind: "unauthorized" });
    expect(await load(replying(500, null))).toEqual({ kind: "failed" });
  });

  test("sign-out removes the cache, and a damaged cache counts as none", async () => {
    const disk = fakeDisk();
    const fileStore = fakeFileStore(disk);
    const load = loader(fileStore);
    await load(replying(200, SCHEMA));
    await removeCachedAppSchema(fileStore, A, "user-1", "tenant-1");
    expect(await load(offline)).toEqual({ kind: "unreachable" });

    await load(replying(200, SCHEMA));
    for (const name of disk.files.keys()) disk.files.set(name, "{not json");
    expect(await load(offline)).toEqual({ kind: "unreachable" });
  });

  describe("on a slow connection", () => {
    function slowServer() {
      let answer: (response: Response) => void = () => undefined;
      const fetchWithToken: FetchLike = () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        });
      return {
        fetchWithToken,
        answer: (status: number, body: unknown) =>
          answer(new Response(JSON.stringify(body), { status })),
      };
    }
    function manualWait() {
      const runs: (() => void)[] = [];
      const delays: number[] = [];
      return {
        delays,
        wait: (run: () => void, ms: number) => {
          delays.push(ms);
          runs.push(run);
          return () => {
            runs.length = 0;
          };
        },
        elapse: () => {
          for (const run of runs.splice(0)) run();
        },
      };
    }
    const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

    async function cachedStore() {
      const fileStore = fakeFileStore(fakeDisk());
      await loader(fileStore)(replying(200, SCHEMA));
      return fileStore;
    }

    test("shows the cached schema once after 3 s while the request goes on", async () => {
      const fileStore = await cachedStore();
      const server = slowServer();
      const timer = manualWait();
      const shown: unknown[] = [];
      const loading = loadNativeAppSchema({
        serverUrl: A,
        fetchWithToken: server.fetchWithToken,
        fileStore,
        userId: "user-1",
        tenantId: "tenant-1",
        showCached: (app) => shown.push(app),
        wait: timer.wait,
      });
      expect(timer.delays).toEqual([3_000]);
      timer.elapse();
      await flush();
      expect(shown).toEqual([SCHEMA]);

      server.answer(200, SCHEMA);
      expect((await loading).kind).toBe("loaded");
      expect(shown).toHaveLength(1);
    });

    test("an answer within 3 s or an abort never shows the cache", async () => {
      const fileStore = await cachedStore();
      const shown: unknown[] = [];
      const fast = manualWait();
      const fastServer = slowServer();
      const quick = loadNativeAppSchema({
        serverUrl: A,
        fetchWithToken: fastServer.fetchWithToken,
        fileStore,
        userId: "user-1",
        tenantId: "tenant-1",
        showCached: (app) => shown.push(app),
        wait: fast.wait,
      });
      fastServer.answer(200, SCHEMA);
      await quick;
      fast.elapse();

      const controller = new AbortController();
      const aborted = manualWait();
      void loadNativeAppSchema({
        serverUrl: A,
        fetchWithToken: slowServer().fetchWithToken,
        signal: controller.signal,
        fileStore,
        userId: "user-1",
        tenantId: "tenant-1",
        showCached: (app) => shown.push(app),
        wait: aborted.wait,
      });
      controller.abort();
      aborted.elapse();
      await flush();
      expect(shown).toStrictEqual([]);
    });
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
