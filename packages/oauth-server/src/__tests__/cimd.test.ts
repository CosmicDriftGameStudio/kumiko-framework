import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createServer, type Server, type Socket } from "node:net";
import { BlockedHostError, HostResolutionError } from "@cosmicdrift/kumiko-framework/http";
import { clearClientMetadataCache, resolveClientMetadata } from "../cimd.ts";

const CLIENT_URL = "https://app.example.com/client.json";

const validDocument = {
  client_id: CLIENT_URL,
  client_name: "Example App",
  redirect_uris: ["https://app.example.com/callback"],
};

function jsonResponse(body: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(body), init);
}

type FetchFn = typeof fetch;

function fetchReturning(make: () => Response): { fetch: FetchFn; calls: () => number } {
  let count = 0;
  const mock = (async () => {
    count += 1;
    return make();
  }) as unknown as FetchFn;
  return { fetch: mock, calls: () => count };
}

beforeEach(() => clearClientMetadataCache());

describe("resolveClientMetadata", () => {
  test("accepts a valid document", async () => {
    const { fetch: mock } = fetchReturning(() => jsonResponse(validDocument));
    const result = await resolveClientMetadata(CLIENT_URL, {
      fetch: mock,
    });
    expect(result).toEqual({
      ok: true,
      clientId: CLIENT_URL,
      clientName: "Example App",
      redirectUris: ["https://app.example.com/callback"],
    });
  });

  test("truncates client_name to 100 characters", async () => {
    const { fetch: mock } = fetchReturning(() =>
      jsonResponse({
        ...validDocument,
        client_name: "x".repeat(300),
      }),
    );
    const result = await resolveClientMetadata(CLIENT_URL, {
      fetch: mock,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.clientName).toHaveLength(100);
    }
  });

  test.each([
    ["http scheme", "http://app.example.com/client.json"],
    ["custom port", "https://app.example.com:8443/client.json"],
    ["userinfo", "https://user:pw@app.example.com/client.json"],
    ["fragment", "https://app.example.com/client.json#frag"],
    ["no path", "https://app.example.com"],
    ["root path only", "https://app.example.com/"],
    ["not a url", "nonsense"],
  ])("rejects %s as not_https without fetching", async (_label, url) => {
    const { fetch: mock, calls } = fetchReturning(() => jsonResponse(validDocument));
    const result = await resolveClientMetadata(url, { fetch: mock });
    expect(result).toEqual({ ok: false, reason: "not_https" });
    expect(calls()).toBe(0);
  });

  test("accepts explicit port 443", async () => {
    const url = "https://app.example.com:443/c443.json";
    const { fetch: mock } = fetchReturning(() =>
      jsonResponse({ ...validDocument, client_id: url }),
    );
    const result = await resolveClientMetadata(url, { fetch: mock });
    expect(result.ok).toBe(true);
  });

  test.each([
    "https://127.0.0.1/c.json",
    "https://10.0.0.5/c.json",
    "https://192.168.1.1/c.json",
    "https://172.16.0.1/c.json",
    "https://169.254.169.254/c.json",
    "https://100.64.0.1/c.json",
    "https://0.0.0.0/c.json",
    "https://[::1]/c.json",
    "https://[fe80::1]/c.json",
    "https://[2001::1]/c.json",
    "https://[3fff::1]/c.json",
    "https://[fd00::1]/c.json",
    "https://[::ffff:127.0.0.1]/c.json",
    "https://[::ffff:10.0.0.1]/c.json",
    "https://2130706433/c.json",
    "https://localhost/c.json",
    "https://api.localhost/c.json",
  ])("rejects literal or local host %s as private_address", async (url) => {
    const result = await resolveClientMetadata(url);
    expect(result).toEqual({ ok: false, reason: "private_address" });
  });

  test("does not follow redirects", async () => {
    let seenRedirect: RequestRedirect | undefined;
    const mock = (async (_input: unknown, init?: RequestInit) => {
      seenRedirect = init?.redirect;
      return new Response(null, { status: 302, headers: { location: "https://10.0.0.1/" } });
    }) as unknown as FetchFn;
    const result = await resolveClientMetadata(CLIENT_URL, {
      fetch: mock,
    });
    expect(seenRedirect).toBe("manual");
    expect(result).toEqual({ ok: false, reason: "fetch_failed" });
  });

  test("non-200 status is fetch_failed", async () => {
    const { fetch: mock } = fetchReturning(() => new Response("nope", { status: 404 }));
    const result = await resolveClientMetadata(CLIENT_URL, {
      fetch: mock,
    });
    expect(result).toEqual({ ok: false, reason: "fetch_failed" });
  });

  test("aborts bodies larger than 64 KiB even without Content-Length", async () => {
    let cancelled = false;
    const chunk = new Uint8Array(40 * 1024).fill(32);
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(chunk);
      },
      cancel() {
        cancelled = true;
      },
    });
    const { fetch: mock } = fetchReturning(() => new Response(stream));
    const result = await resolveClientMetadata(CLIENT_URL, {
      fetch: mock,
    });
    expect(result).toEqual({ ok: false, reason: "too_large" });
    expect(cancelled).toBe(true);
  });

  test("an announced length above the cap is refused without reading the body", async () => {
    const { fetch: mock } = fetchReturning(() =>
      jsonResponse(validDocument, { headers: { "content-length": String(1024 * 1024) } }),
    );
    const result = await resolveClientMetadata(CLIENT_URL, { fetch: mock });
    expect(result).toEqual({ ok: false, reason: "too_large" });
  });

  test("fetch timeout is reported as timeout", async () => {
    const mock = (async () => {
      throw new DOMException("The operation timed out.", "TimeoutError");
    }) as unknown as FetchFn;
    const result = await resolveClientMetadata(CLIENT_URL, {
      fetch: mock,
    });
    expect(result).toEqual({ ok: false, reason: "timeout" });
  });

  test("timeout while reading the body is reported as timeout", async () => {
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new DOMException("The operation timed out.", "TimeoutError"));
      },
    });
    const { fetch: mock } = fetchReturning(() => new Response(stream));
    const result = await resolveClientMetadata(CLIENT_URL, {
      fetch: mock,
    });
    expect(result).toEqual({ ok: false, reason: "timeout" });
  });

  test("passes an abort signal to fetch", async () => {
    let signal: AbortSignal | null | undefined;
    const mock = (async (_input: unknown, init?: RequestInit) => {
      signal = init?.signal;
      return jsonResponse(validDocument);
    }) as unknown as FetchFn;
    await resolveClientMetadata(CLIENT_URL, { fetch: mock });
    expect(signal).toBeInstanceOf(AbortSignal);
  });

  test("rejects non-JSON bodies", async () => {
    const { fetch: mock } = fetchReturning(() => new Response("<html>"));
    const result = await resolveClientMetadata(CLIENT_URL, {
      fetch: mock,
    });
    expect(result).toEqual({ ok: false, reason: "invalid_document" });
  });

  test.each([
    ["missing client_name", { ...validDocument, client_name: undefined }],
    ["empty redirect_uris", { ...validDocument, redirect_uris: [] }],
    ["relative redirect uri", { ...validDocument, redirect_uris: ["/callback"] }],
    ["array instead of object", []],
  ])("rejects invalid document: %s", async (_label, body) => {
    const { fetch: mock } = fetchReturning(() => jsonResponse(body));
    const result = await resolveClientMetadata(CLIENT_URL, {
      fetch: mock,
    });
    expect(result).toEqual({ ok: false, reason: "invalid_document" });
  });

  test("rejects a client_id that differs from the fetched URL", async () => {
    const { fetch: mock } = fetchReturning(() =>
      jsonResponse({ ...validDocument, client_id: "https://evil.example.com/client.json" }),
    );
    const result = await resolveClientMetadata(CLIENT_URL, {
      fetch: mock,
    });
    expect(result).toEqual({ ok: false, reason: "client_id_mismatch" });
  });

  describe("cache", () => {
    test("serves a hit within 10 minutes without refetching, expires afterwards", async () => {
      let time = 1_000_000;
      const { fetch: mock, calls } = fetchReturning(() => jsonResponse(validDocument));
      const deps = { fetch: mock, now: () => time };

      await resolveClientMetadata(CLIENT_URL, deps);
      time += 9 * 60 * 1000;
      const hit = await resolveClientMetadata(CLIENT_URL, deps);
      expect(hit.ok).toBe(true);
      expect(calls()).toBe(1);

      time += 2 * 60 * 1000;
      await resolveClientMetadata(CLIENT_URL, deps);
      expect(calls()).toBe(2);
    });

    test("does not cache failures", async () => {
      const { fetch: mock, calls } = fetchReturning(() => new Response("x", { status: 500 }));
      const deps = { fetch: mock, now: () => 0 };
      await resolveClientMetadata(CLIENT_URL, deps);
      await resolveClientMetadata(CLIENT_URL, deps);
      expect(calls()).toBe(2);
    });

    test("evicts the oldest entry beyond 500 entries", async () => {
      const deps = {
        fetch: (async (input: unknown) =>
          jsonResponse({ ...validDocument, client_id: String(input) })) as unknown as FetchFn,
        now: () => 0,
      };
      const urlFor = (index: number): string => `https://app.example.com/c/${index}.json`;
      for (let index = 0; index <= 500; index += 1) {
        await resolveClientMetadata(urlFor(index), deps);
      }
      let refetched = 0;
      const counting = {
        ...deps,
        fetch: (async (input: unknown) => {
          refetched += 1;
          return jsonResponse({ ...validDocument, client_id: String(input) });
        }) as unknown as FetchFn,
      };
      await resolveClientMetadata(urlFor(500), counting);
      expect(refetched).toBe(0);
      await resolveClientMetadata(urlFor(0), counting);
      expect(refetched).toBe(1);
    });
  });
});

describe("egress error mapping", () => {
  test("BlockedHostError is private_address", async () => {
    const result = await resolveClientMetadata(CLIENT_URL, {
      fetch: async () => {
        throw new BlockedHostError("blocked");
      },
    });
    expect(result).toEqual({ ok: false, reason: "private_address" });
  });

  test("HostResolutionError is fetch_failed", async () => {
    const result = await resolveClientMetadata(CLIENT_URL, {
      fetch: async () => {
        throw new HostResolutionError("no such host");
      },
    });
    expect(result).toEqual({ ok: false, reason: "fetch_failed" });
  });
});

describe("out-of-range status codes", () => {
  let server: Server | undefined;
  const sockets: Socket[] = [];

  afterEach(async () => {
    const running = server;
    server = undefined;
    for (const socket of sockets.splice(0)) socket.destroy();
    if (running) await new Promise<void>((resolve) => running.close(() => resolve()));
  });

  test("a status 999 answer settles as fetch_failed", async () => {
    server = createServer((socket) => {
      sockets.push(socket);
      socket.on("error", () => undefined);
      socket.end("HTTP/1.1 999 X\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    });
    const listening = server;
    await new Promise<void>((resolve) => listening.listen(0, "127.0.0.1", resolve));
    const address = listening.address();
    if (address === null || typeof address === "string") throw new Error("no tcp address");
    const result = await resolveClientMetadata(CLIENT_URL, {
      fetch: (_url, init) => fetch(`http://127.0.0.1:${address.port}/c.json`, init),
    });
    expect(result).toEqual({ ok: false, reason: "fetch_failed" });
  });
});
