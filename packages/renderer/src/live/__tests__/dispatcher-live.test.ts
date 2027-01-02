import { describe, expect, mock, test } from "bun:test";
import { resetServerClock, serverNowMs } from "../../server-clock.ts";
import { createLiveDispatcher } from "../dispatcher-live.ts";

function fakeResponse(status: number, body: unknown, headers?: Record<string, string>): Response {
  return {
    ok: status < 400,
    status,
    headers: new Headers(headers),
    async json() {
      return body;
    },
  } as unknown as Response;
}

function fakeFetch(respond: (url: string, init: RequestInit) => Promise<Response>) {
  return mock(respond) as unknown as typeof globalThis.fetch;
}

function sseResponse(body: BodyInit): Response {
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

/** A dispatcher whose fetch always answers with `body`, plus the captured requests. */
function live({
  status = 200,
  body = { isSuccess: true, data: {} },
  baseUrl,
  csrf = "t",
}: {
  readonly status?: number;
  readonly body?: unknown;
  readonly baseUrl?: string;
  readonly csrf?: string | null;
} = {}) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetch = fakeFetch(async (url, init) => {
    calls.push({ url, init });
    return fakeResponse(status, body);
  });
  const disp = createLiveDispatcher({ baseUrl, fetch, readCsrf: () => csrf ?? undefined });
  const sent = (i = 0) => JSON.parse(calls[i]?.init.body as string);
  const headers = () => calls[0]?.init.headers as Record<string, string>;
  return { disp, calls, sent, headers };
}

function failingFetch(message: string) {
  return fakeFetch(async () => {
    throw new Error(message);
  });
}

function recordStatus(disp: ReturnType<typeof createLiveDispatcher>): string[] {
  const seen: string[] = [];
  disp.statusStore.subscribe(() => seen.push(disp.statusStore.getSnapshot()));
  return seen;
}

async function thrownBy(stream: AsyncIterable<unknown>): Promise<unknown> {
  try {
    for await (const _ of stream) {
      // no chunks expected
    }
  } catch (e) {
    return e;
  }
  return undefined;
}

const unauthenticated = {
  code: "unauthenticated",
  i18nKey: "errors.unauthenticated",
  message: "no session",
};

describe("createLiveDispatcher", () => {
  test("write: POSTs to /api/write with Content-Type, Accept, credentials, CSRF header", async () => {
    const { disp, calls, sent, headers } = live({
      body: { isSuccess: true, data: { id: "srv-1" } },
      csrf: "csrf-abc",
    });

    const result = await disp.write("app:write:task:create", { title: "hello" });

    expect(result).toMatchObject({ isSuccess: true, data: { id: "srv-1" } });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("/api/write");
    expect(calls[0]?.init.method).toBe("POST");
    expect(calls[0]?.init.credentials).toBe("include");
    expect(headers()["Content-Type"]).toBe("application/json");
    expect(headers()["X-CSRF-Token"]).toBe("csrf-abc");
    const body = sent();
    expect(body).toMatchObject({ type: "app:write:task:create", payload: { title: "hello" } });
    // Auto-generated idempotency key — always present.
    expect(typeof body.requestId).toBe("string");
    expect(body.requestId.length).toBeGreaterThan(8);
  });

  test("x-kumiko-now on an answer moves the server clock the dashboard reads", async () => {
    const fetch = fakeFetch(async () =>
      fakeResponse(200, { data: {} }, { "x-kumiko-now": "2031-05-06T07:08:09Z" }),
    );
    try {
      await createLiveDispatcher({ fetch, readCsrf: () => "t" }).query("app:query:x", {});
      expect(Math.abs(serverNowMs() - Date.parse("2031-05-06T07:08:09Z"))).toBeLessThan(2_000);
    } finally {
      resetServerClock();
    }
  });

  test("write: propagates requestId into body when provided", async () => {
    const { disp, sent } = live();
    await disp.write("app:write:x:create", { a: 1 }, { requestId: "idem-99" });
    expect(sent().requestId).toBe("idem-99");
  });

  test("write: generates a fresh requestId per invocation when none provided", async () => {
    const { disp, sent } = live();

    await disp.write("app:write:x:create", { a: 1 });
    await disp.write("app:write:x:create", { a: 1 });

    const first = sent(0).requestId;
    const second = sent(1).requestId;
    expect(typeof first).toBe("string");
    expect(typeof second).toBe("string");
    expect(first).not.toBe(second);
  });

  test("batch: generates one requestId for the whole batch when none provided", async () => {
    const { disp, sent } = live({ body: { isSuccess: true, results: [] } });
    await disp.batch([
      { type: "a", payload: {} },
      { type: "b", payload: {} },
    ]);
    expect(typeof sent().requestId).toBe("string");
  });

  test("batch: propagates an explicit requestId", async () => {
    const { disp, sent } = live({ body: { isSuccess: true, results: [] } });
    await disp.batch([{ type: "a", payload: {} }], { requestId: "batch-7" });
    expect(sent().requestId).toBe("batch-7");
  });

  test("write: no CSRF token → header omitted, request still fires (server will 401/csrf-mismatch)", async () => {
    const { disp, headers } = live({ csrf: null });
    await disp.write("x", {});
    expect("X-CSRF-Token" in headers()).toBe(false);
  });

  test("write: maps server-failure envelope to DispatcherError", async () => {
    const { disp } = live({
      status: 400,
      body: {
        isSuccess: false,
        error: {
          code: "validation_error",
          httpStatus: 400,
          i18nKey: "errors.validation.failed",
          message: "Validation failed",
          details: {
            fields: [{ path: "title", code: "too_small", i18nKey: "errors.validation.too_small" }],
          },
        },
      },
    });

    expect(await disp.write("x", {})).toMatchObject({
      isSuccess: false,
      error: { code: "validation_error", details: { fields: [{ path: "title" }] } },
    });
  });

  test("write: fills httpStatus from the response when the error body omits it", async () => {
    const { disp } = live({ status: 401, body: { isSuccess: false, error: unauthenticated } });
    expect(await disp.write("x", {})).toMatchObject({
      isSuccess: false,
      error: { httpStatus: 401 },
    });
  });

  test("batch: fills httpStatus from the response when the error body omits it", async () => {
    const { disp } = live({
      status: 401,
      body: { isSuccess: false, error: unauthenticated, failedIndex: 0, results: [] },
    });
    expect(await disp.batch([{ type: "x", payload: {} }])).toMatchObject({
      isSuccess: false,
      error: { httpStatus: 401 },
    });
  });

  test("query: POSTs to /api/query", async () => {
    const { disp, calls, sent } = live({ body: { isSuccess: true, data: [] } });
    await disp.query("app:query:task:list", { limit: 10 });
    expect(calls[0]?.url).toBe("/api/query");
    expect(sent()).toEqual({ type: "app:query:task:list", payload: { limit: 10 } });
  });

  test("batch: POSTs to /api/batch with commands array", async () => {
    const { disp, calls, sent } = live({ body: { isSuccess: true, results: [] } });
    const commands = [
      { type: "x:write:a:create", payload: { a: 1 } },
      { type: "x:write:b:create", payload: { b: 2 } },
    ];

    const result = await disp.batch(commands);

    expect(result.isSuccess).toBe(true);
    expect(calls[0]?.url).toBe("/api/batch");
    expect(sent().commands).toEqual(commands);
  });

  test("baseUrl prefix: full origin is prepended to path", async () => {
    const { disp, calls } = live({ baseUrl: "https://api.example.com" });
    await disp.write("x", {});
    expect(calls[0]?.url).toBe("https://api.example.com/api/write");
  });

  test("network error → failure with code='network_error', status flips offline", async () => {
    const disp = createLiveDispatcher({
      fetch: failingFetch("ECONNREFUSED"),
      readCsrf: () => "t",
    });
    const seen = recordStatus(disp);

    const result = await disp.write("x", {});

    expect(result).toMatchObject({ isSuccess: false, error: { code: "network_error" } });
    expect(disp.statusStore.getSnapshot()).toBe("offline");
    expect(seen).toEqual(["offline"]);
  });

  test("network recovery: after offline → successful call flips back to online", async () => {
    let failNext = true;
    const fetch = fakeFetch(async () => {
      if (failNext) {
        failNext = false;
        throw new Error("boom");
      }
      return fakeResponse(200, { isSuccess: true, data: {} });
    });
    const disp = createLiveDispatcher({ fetch, readCsrf: () => "t" });
    const seen = recordStatus(disp);

    await disp.write("x", {}); // offline
    await disp.write("x", {}); // online

    expect(seen).toEqual(["offline", "online"]);
    expect(disp.statusStore.getSnapshot()).toBe("online");
  });

  test("abort signal: request propagated + AbortError mapped to 'aborted'", async () => {
    const controller = new AbortController();
    // Like real fetch: throws AbortError when the signal is already aborted.
    const fetch = fakeFetch(async (_url, init) => {
      if (init.signal?.aborted) {
        const e = new Error("The operation was aborted.");
        e.name = "AbortError";
        throw e;
      }
      return fakeResponse(200, { isSuccess: true, data: {} });
    });
    const disp = createLiveDispatcher({ fetch, readCsrf: () => "t" });

    controller.abort();
    const result = await disp.write("x", {}, { signal: controller.signal });

    expect(result).toMatchObject({ isSuccess: false, error: { code: "aborted" } });
    // A user cancellation is not a network outage: cancelling a save must not show offline.
    expect(disp.statusStore.getSnapshot()).toBe("online");
  });

  test("non-JSON server response (HTML 502 page) maps to network_error", async () => {
    const fetch = fakeFetch(
      async () =>
        ({
          ok: false,
          headers: new Headers(),
          status: 502,
          async json() {
            throw new SyntaxError("Unexpected token < in JSON at position 0");
          },
        }) as unknown as Response,
    );
    const disp = createLiveDispatcher({ fetch, readCsrf: () => "t" });

    expect(await disp.write("x", {})).toMatchObject({
      isSuccess: false,
      error: { code: "network_error" },
    });
  });

  test("typed server failure (400) does NOT flip status to offline — server WAS reached", async () => {
    const { disp } = live({
      status: 400,
      body: {
        isSuccess: false,
        error: {
          code: "validation_error",
          httpStatus: 400,
          i18nKey: "errors.validation.failed",
          message: "nope",
        },
      },
    });
    const seen = recordStatus(disp);

    await disp.write("x", {});

    expect(disp.statusStore.getSnapshot()).toBe("online");
    expect(seen).toEqual([]); // no status flip
  });

  test("pendingWrites / pendingFiles always return empty arrays for live dispatcher", () => {
    const disp = createLiveDispatcher({ fetch: mock() as unknown as typeof globalThis.fetch });
    expect(disp.pendingWrites()).toEqual([]);
    expect(disp.pendingFiles()).toEqual([]);
  });

  test("stream: POSTs to /api/stream, yields chunk frames, stops on done", async () => {
    const frames = [
      ["chunk", '{"i":0}'],
      ["ping", ""],
      ["chunk", '{"i":1}'],
      ["done", ""],
    ];
    const sse = frames.map(([event, data]) => `event: ${event}\ndata: ${data}\n`).join("\n");
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetch = fakeFetch(async (url, init) => {
      calls.push({ url, init });
      return sseResponse(sse);
    });

    const disp = createLiveDispatcher({ fetch, readCsrf: () => "csrf-s" });
    const chunks: unknown[] = [];
    for await (const c of disp.stream("app:stream:x:tail", { n: 2 })) chunks.push(c);

    expect(chunks).toEqual([{ i: 0 }, { i: 1 }]);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("/api/stream");
    expect(calls[0]?.init.method).toBe("POST");
    const headers = calls[0]?.init.headers as Record<string, string>;
    expect(headers["Accept"]).toBe("text/event-stream");
    expect(headers["X-CSRF-Token"]).toBe("csrf-s");
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual({
      type: "app:stream:x:tail",
      payload: { n: 2 },
    });
  });

  test("stream: non-SSE JSON error envelope maps like query failures", async () => {
    const error = {
      code: "csrf_token_mismatch",
      httpStatus: 403,
      i18nKey: "errors.csrf",
      message: "csrf",
    };
    const fetch = fakeFetch(async () => Response.json({ error }, { status: 403 }));
    const disp = createLiveDispatcher({ fetch, readCsrf: () => undefined });

    const thrown = await thrownBy(disp.stream("app:stream:x:tail", {}));

    expect(thrown).toMatchObject({ code: "csrf_token_mismatch" });
  });

  test("stream: AbortError on fetch maps to code aborted", async () => {
    const fetch = fakeFetch(async (_url, init) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      throw new DOMException("The operation was aborted.", "AbortError");
    });
    const disp = createLiveDispatcher({ fetch, readCsrf: () => "t" });
    const { signal } = new AbortController();

    const thrown = await thrownBy(disp.stream("app:stream:x:tail", {}, { signal }));

    expect(thrown).toMatchObject({ code: "aborted" });
  });

  const busy = JSON.stringify({ code: "ai_provider_busy", i18nKey: "x", message: "busy" });
  const droppedBody = () =>
    new ReadableStream({ start: (body) => body.error(new TypeError("network error")) });
  test.each([
    ["an error frame", "online", () => sseResponse(`event: error\ndata: ${busy}\n\n`)],
    ["a dropped connection", "offline", () => sseResponse(droppedBody())],
  ] as const)("stream: after %s the app is %s", async (_case, status, respond) => {
    const disp = createLiveDispatcher({ fetch: fakeFetch(async () => respond()) });
    expect(await thrownBy(disp.stream("app:stream:x:tail", {}))).toBeDefined();
    expect(disp.statusStore.getSnapshot()).toBe(status);
  });

  test("subscribeStatus returns unsubscribe handle", async () => {
    let failNext = true;
    const fetch = fakeFetch(async () => {
      if (failNext) {
        failNext = false;
        throw new Error("boom");
      }
      return fakeResponse(200, { isSuccess: true, data: {} });
    });
    const disp = createLiveDispatcher({ fetch, readCsrf: () => "t" });
    const listener = mock();
    const unsub = disp.statusStore.subscribe(listener);
    await disp.write("x", {});
    expect(listener).toHaveBeenCalledTimes(1);

    unsub();
    await disp.write("x", {});
    expect(disp.statusStore.getSnapshot()).toBe("online");
    expect(listener).toHaveBeenCalledTimes(1);
  });

  describe("envelope validation", () => {
    const malformedError = { code: 42, i18nKey: "errors.x", message: "nope" };
    const malformed = { isSuccess: false, error: malformedError };
    const staleWrite = {
      code: "version_conflict",
      i18nKey: "errors.versionConflict",
      message: "stale",
      details: { reason: "stale_version" },
      requestId: "req-1",
      timestamp: "2026-10-15T10:00:00.000Z",
    };

    test.each<[string, "query" | "write", number, object, Record<string, unknown>]>([
      [
        "error with non-string code falls back to network_error",
        "query",
        400,
        { error: malformedError },
        { code: "network_error", httpStatus: 400 },
      ],
      [
        "serializer-shaped error with timestamp and requestId maps as before",
        "query",
        409,
        { error: staleWrite },
        { code: "version_conflict", httpStatus: 409, requestId: "req-1" },
      ],
      [
        "malformed failure envelope falls back to network_error",
        "write",
        400,
        malformed,
        { code: "network_error" },
      ],
      [
        "body without isSuccess falls back to network_error",
        "write",
        200,
        { data: {} },
        { code: "network_error" },
      ],
    ])("%s (%s)", async (_name, method, status, body, error) => {
      const { disp } = live({ status, body });
      expect(await disp[method]("x", {})).toMatchObject({ isSuccess: false, error });
    });

    test("query: valid error envelope still maps with the response status", async () => {
      const error = { code: "access_denied", i18nKey: "errors.access", message: "nope" };
      const { disp } = live({ status: 403, body: { error } });

      expect(await disp.query("x", {})).toEqual({
        isSuccess: false,
        error: { ...error, httpStatus: 403 },
      });
    });

    test("write: gate error without i18nKey keeps its code", async () => {
      const error = { code: "rate_limited", httpStatus: 429, message: "slow down" };
      const { disp } = live({ status: 429, body: { error } });

      expect(await disp.write("x", {})).toEqual({
        isSuccess: false,
        error: { ...error, i18nKey: "errors.unknown" },
      });
    });

    test("batch: bare gate error (csrf) keeps its code", async () => {
      const error = {
        code: "csrf_token_mismatch",
        httpStatus: 403,
        i18nKey: "auth.errors.csrfTokenMismatch",
        message: "csrf token missing or mismatch",
      };
      const { disp } = live({ status: 403, body: { error } });

      expect(await disp.batch([{ type: "x:write:a:create", payload: {} }])).toMatchObject({
        isSuccess: false,
        error: { code: "csrf_token_mismatch", httpStatus: 403 },
        failedIndex: -1,
      });
    });

    test("write: success without data (handler returned undefined) stays a success", async () => {
      const { disp } = live({ body: { isSuccess: true } });
      expect(await disp.write("x", {})).toEqual({ isSuccess: true, data: undefined });
    });

    test("batch: malformed envelope falls back with failedIndex -1", async () => {
      const { disp } = live({ body: { ...malformed, failedIndex: 0, results: [] } });
      expect(await disp.batch([{ type: "x:write:a:create", payload: {} }])).toMatchObject({
        isSuccess: false,
        error: { code: "network_error" },
        failedIndex: -1,
        results: [],
      });
    });

    test("batch: valid failure envelope maps error, failedIndex and per-item results", async () => {
      const error = { code: "validation_error", i18nKey: "errors.v", message: "bad" };
      const { disp } = live({
        status: 400,
        body: {
          isSuccess: false,
          error,
          failedIndex: 1,
          results: [
            { isSuccess: true, data: { id: "a" } },
            { isSuccess: false, error },
          ],
        },
      });

      const result = await disp.batch([]);

      expect(result.isSuccess).toBe(false);
      if (!result.isSuccess) {
        expect(result.error.httpStatus).toBe(400);
        expect(result.failedIndex).toBe(1);
        expect(result.results[0]).toEqual({ isSuccess: true, data: { id: "a" } });
      }
    });

    test("stream: non-SSE body with malformed error throws network_error", async () => {
      const fetch = fakeFetch(async () =>
        Response.json({ error: malformedError }, { status: 400 }),
      );
      const disp = createLiveDispatcher({ fetch, readCsrf: () => "t" });

      const thrown = await thrownBy(disp.stream("x", {}));

      expect(thrown).toMatchObject({ code: "network_error" });
    });
  });
});
