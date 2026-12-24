import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import {
  createRedisSseBroker,
  ExtraRouteRejection,
  NO_ROUTE_MATCH_HEADER_NAME,
  signatureRoute,
} from "@cosmicdrift/kumiko-framework/api";
import { asRawClient, rowLevelSecurityModeOf } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature, tenantChannel } from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { getSetCookieValue, readSseFrames, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { Redis } from "ioredis";
import type {
  CreateKumikoServerOptions,
  DevHostDispatchResult,
  KumikoServerHandle,
} from "../create-kumiko-server.ts";
import { devServers, get, probeFeature, seen, TENANT_ID } from "./dev-server-stage.ts";

const { boot, folder, stopLater, stopNow } = devServers();

const HTML = "text/html; charset=utf-8";
const JAVASCRIPT = "application/javascript; charset=utf-8";

// "/probe/missing" answers 404 on purpose, which must stay distinguishable from "no such route".
const routeFeature = defineFeature("dev-server-probe-http-route", (r) => {
  r.httpRoute({
    method: "GET",
    path: "/probe/:id",
    anonymous: true,
    handler: async (c) => {
      const id = c.req.param("id");
      return id === "missing" ? c.text("not found", 404) : c.text(`probe:${id}`, 200);
    },
  });
});

describe("createKumikoServer without a client entry", () => {
  const suite = devServers(afterAll);
  let server: KumikoServerHandle;
  beforeAll(async () => {
    server = await suite.boot({ features: [probeFeature, routeFeature] });
  });

  test("creates the feature tables and listens", async () => {
    const rows = await asRawClient(server.stack.db).unsafe(
      `SELECT to_regclass('public.kumiko_server_probe') IS NOT NULL AS "exists"`,
    );
    expect(rows).toEqual([{ exists: true }]);
    expect(server.server?.port).toBeGreaterThan(0);
  });

  test("runs its enforced pool as a non-superuser role by default", async () => {
    expect(rowLevelSecurityModeOf(server.stack.unscopedDb)).toBe("on");
    const rows = await asRawClient(server.stack.unscopedDb).unsafe(
      "SELECT current_user AS role, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user",
    );
    expect(rows).toEqual([{ role: "kumiko_app", rolsuper: false, rolbypassrls: false }]);
  });

  test("GET / mints the session cookies and serves the default shell", async () => {
    const response = await get(server, "/");
    expect(getSetCookieValue(response, "kumiko_auth")).toMatch(/./);
    expect(getSetCookieValue(response, "kumiko_csrf")).toMatch(/./);

    const { body, ...head } = await seen(response);
    expect(head).toEqual({ status: 200, type: HTML });
    expect(body).toContain('<div id="root">');
    expect(body).toContain('EventSource("/_reload")');
    // As a classic script the bundle's top-level declarations become window properties: a
    // dependency exporting `function history()` then replaces window.history and pushState throws.
    expect(body).toContain('<script type="module" src="/client.js"></script>');
    expect(body).not.toContain("kumiko-page-head");
  });

  test("GET /_reload opens an event stream", async () => {
    const response = await get(server, "/_reload");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toMatch(/text\/event-stream/);
    const reader = response.body?.getReader();
    const first = await reader?.read();
    await reader?.cancel();
    expect(new TextDecoder().decode(first?.value)).toContain("connected");
  });

  test.each([
    ["/client.js", 404],
    ["/client.js.map", 404],
    ["/api/ghost", 401],
  ])("%s is answered by the API stack with %i, not by the shell", async (path, status) => {
    const answer = await seen(get(server, path));
    expect(answer.status).toBe(status);
    expect(answer.type ?? "").not.toMatch(/text\/(html|event-stream)/);
  });

  test("a route of a feature keeps its own 404, every other path gets the shell", async () => {
    const denied = await get(server, "/probe/missing");
    const spaRoute = await get(server, "/some/client-side/route");
    // The internal "no route matched" marker must not reach the client.
    expect(denied.headers.has(NO_ROUTE_MATCH_HEADER_NAME)).toBe(false);
    expect(spaRoute.headers.has(NO_ROUTE_MATCH_HEADER_NAME)).toBe(false);

    const text = "text/plain; charset=UTF-8";
    expect(await seen(denied)).toEqual({ status: 404, type: text, body: "not found" });
    expect(await seen(get(server, "/probe/exists"))).toEqual({
      status: 200,
      type: text,
      body: "probe:exists",
    });
    expect(await seen(spaRoute)).toEqual({
      status: 200,
      type: HTML,
      body: expect.stringContaining('<div id="root">'),
    });
  });
});

describe("createKumikoServer with several client entries", () => {
  // The bundles carry their entry's file name, so a mix-up between entries shows.
  function bootEntries(hostDispatch: NonNullable<CreateKumikoServerOptions["hostDispatch"]>) {
    const page = (name: string) =>
      `<!doctype html><html><body><div id="root"></div><script src="/client-${name}.js"></script>${name}-html</body></html>`;
    const dir = folder({
      "public.tsx": "",
      "admin.tsx": "",
      "public.html": page("public"),
      "admin.html": page("admin"),
    });
    return boot({
      clientEntries: ["public", "admin"].map((name) => ({
        name,
        sourceFile: join(dir, `${name}.tsx`),
        htmlPath: join(dir, `${name}.html`),
      })),
      _buildBundle: async (sourceFile) => ({ js: sourceFile.slice(dir.length + 1), map: "" }),
      stylesheet: false,
      hostDispatch,
    });
  }

  const dispatchByHost = (req: Request): DevHostDispatchResult => {
    const { hostname } = new URL(req.url);
    if (hostname === "old.test") return { kind: "redirect", to: "https://new.test/" };
    return { kind: "html", entryName: hostname.startsWith("admin.") ? "admin" : "public" };
  };

  test("each host gets its own page, each entry its own bundle", async () => {
    const server = await bootEntries(dispatchByHost);
    const pageOf = async (host: string) =>
      (await seen(get(server, `http://${host}/`))).body.match(/\w+-html/g);
    expect(await pageOf("status.localhost")).toEqual(["public-html"]);
    expect(await pageOf("admin.localhost")).toEqual(["admin-html"]);

    const bundle = (body: string) => ({ status: 200, type: JAVASCRIPT, body });
    expect(await seen(get(server, "/client-public.js"))).toEqual(bundle("public.tsx"));
    expect(await seen(get(server, "/client-admin.js"))).toEqual(bundle("admin.tsx"));
    // The single-entry path is no asset path here.
    expect((await get(server, "/client.js")).status).toBe(404);

    const redirect = await get(server, "http://old.test/");
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get("location")).toBe("https://new.test/");
  });

  test("the HTML never carries the schema; GET /api/schema needs the minted cookie", async () => {
    const server = await bootEntries(dispatchByHost);
    const publicPage = await get(server, "http://status.localhost/");
    const adminPage = await get(server, "http://admin.localhost/");
    const cookie = `kumiko_auth=${getSetCookieValue(adminPage, "kumiko_auth")}`;
    expect(await publicPage.text()).not.toContain("__KUMIKO_SCHEMA__");
    expect(await adminPage.text()).not.toContain("__KUMIKO_SCHEMA__");

    const schemaUrl = "http://admin.localhost/api/schema";
    expect((await get(server, schemaUrl)).status).toBe(401);
    const schema = await get(server, schemaUrl, { headers: { cookie } });
    expect(schema.status).toBe(200);
    const { features } = await schema.json();
    expect(features.length).toBeGreaterThan(0);
    // The dev stack always has a search adapter, and the flag must say so.
    expect(features).not.toContainEqual(expect.objectContaining({ searchAdapterMissing: true }));
  });

  const notFound = { status: 404, type: HTML };
  test.each<[string, DevHostDispatchResult, Awaited<ReturnType<typeof seen>>]>([
    [
      "not-found with a file: that page",
      { kind: "not-found", file: "gone.html" },
      { ...notFound, body: expect.stringContaining("unknown tenant") },
    ],
    [
      "not-found with an entry: that entry's shell",
      { kind: "not-found", entryName: "public" },
      { ...notFound, body: expect.stringContaining("public-html") },
    ],
    [
      "not-found alone: plain text",
      { kind: "not-found" },
      { status: 404, type: null, body: "Not Found" },
    ],
    [
      "not-found with a missing file: 500 that names it",
      { kind: "not-found", file: "/nonexistent/page.html" },
      {
        status: 500,
        type: null,
        body: "hostDispatch: file not found: /nonexistent/page.html",
      },
    ],
  ])("hostDispatch %s", async (_name, result, answer) => {
    folder({ "gone.html": "<html><body>unknown tenant</body></html>" }, { cwd: true });
    const server = await bootEntries(() => result);
    expect(await seen(get(server, "/"))).toEqual(answer);
  });

  test("hostDispatch static-html serves the file verbatim: no snippet, no cookies", async () => {
    const page = "<html><body>marketing</body></html>";
    const file = join(folder({ "page.html": page }), "page.html");
    const response = await get(await bootEntries(() => ({ kind: "static-html", file })), "/");
    expect(response.headers.get("set-cookie")).toBeNull();
    expect(await seen(response)).toEqual({ status: 200, type: HTML, body: page });
  });

  test("an async hostDispatch queries the stack as the anonymous role", async () => {
    let answer: unknown;
    const server = await bootEntries(async (_req, { systemQuery }) => {
      answer = await systemQuery("dev-server-probe:query:ping", {}, TENANT_ID);
      return { kind: "not-found" };
    });
    expect((await get(server, "/")).status).toBe(404);
    expect(answer).toEqual({ pong: true });
  });
});

describe("createKumikoServer extension points", () => {
  test("wire gets the registry, a signature route writes as SystemAdmin of its tenant", async () => {
    const tenantId = testTenantId(42);
    let wiredFeatures: readonly string[] = [];
    const server = await boot({
      wire: ({ registry }) => {
        wiredFeatures = [...registry.features.keys()];
      },
      extraRoutes: [
        signatureRoute({
          method: "POST",
          path: "/webhook-probe",
          entry: "signature",
          verify: async (req) => {
            if (req.headers["x-probe-signature"] !== "test-secret") {
              throw new ExtraRouteRejection(401, { error: "bad-signature" });
            }
          },
          handler: async (c, _verified, { dispatchSystemWrite }) =>
            c.json(
              await dispatchSystemWrite({
                handlerQn: "dev-server-probe:write:probe-write",
                payload: { note: "from-webhook" },
                tenantId,
              }),
            ),
        }),
      ],
    });
    expect(wiredFeatures).toContain("dev-server-probe");

    const response = await get(server, "/webhook-probe", {
      method: "POST",
      headers: { "x-probe-signature": "test-secret" },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      isSuccess: true,
      data: { tenantSeen: tenantId, roles: ["system", "SystemAdmin"] },
    });
  });

  // Hono builds its matcher on the first dispatch; a route registered after that would throw.
  test("extra routes are registered before onAfterSetup sends its first request", async () => {
    const server = await boot({
      extraRoutes: [
        {
          method: "GET",
          path: "/probe",
          entry: "anonymous",
          handler: (c) => c.json({ ok: true }),
        },
      ],
      onAfterSetup: async ({ http }) => {
        await http.writeOk(
          "dev-server-probe:write:probe-write",
          { note: "onAfterSetup" },
          TestUsers.systemAdmin,
        );
      },
    });
    expect((await get(server, "/probe")).status).toBe(200);
  });

  // runProdApp shares resolveAndInjectPageHead; its timeout is covered by that function's own test.
  test("resolvePageHead puts its tags into the shell once and in this order", async () => {
    const server = await boot({
      resolvePageHead: async () => ({
        title: "Vehicle X",
        description: "A car",
        ogImage: "https://x/i.png",
      }),
    });
    const { status, body } = await seen(get(server, "/"));
    expect(status).toBe(200);
    expect(body.match(/kumiko-page-head/g)).toHaveLength(1);
    const headTags = /<title>.*?<\/title>|<meta (?:name="description"|property="og:)[^>]*>/g;
    expect(body.match(headTags)).toEqual([
      "<title>Vehicle X</title>",
      '<meta name="description" content="A car" />',
      '<meta property="og:title" content="Vehicle X" />',
      '<meta property="og:description" content="A car" />',
      '<meta property="og:type" content="website" />',
      '<meta property="og:image" content="https://x/i.png" />',
    ]);
  });

  test.each([
    [
      "throws",
      async () => {
        throw new Error("boom");
      },
    ],
    ["returns null", async () => null],
  ])("a resolvePageHead that %s leaves the shell unchanged", async (_name, resolvePageHead) => {
    const { status, body } = await seen(get(await boot({ resolvePageHead }), "/"));
    expect(status).toBe(200);
    expect(body).not.toContain("kumiko-page-head");
    expect(body).toContain('<div id="root">');
  });
});

describe("createKumikoServer on the shared Redis and the network", () => {
  // Only this boot's prefix: parallel test files run dev servers on the same Redis.
  async function queueKeys(prefix: string): Promise<readonly string[]> {
    const redis = new Redis(process.env["REDIS_URL"] ?? "");
    try {
      const keys: string[] = [];
      for await (const batch of redis.scanStream({ match: `bull:${prefix}-*`, count: 500 })) {
        keys.push(...batch);
      }
      return keys;
    } finally {
      redis.disconnect();
    }
  }

  test("stop() removes the job queues of this boot", async () => {
    const jobFeature = defineFeature("dev-server-probe-job", (r) => {
      const trigger = { manual: true } as const;
      r.job({ name: "probe-job", trigger, runIn: "worker", handler: async () => {} });
    });
    const server = await boot({ features: [probeFeature, jobFeature] });
    expect(server.jobQueueNamePrefix).toStartWith("kumiko-dev-");
    expect(await queueKeys(server.jobQueueNamePrefix)).not.toBeEmpty();

    await stopNow(server);
    expect(await queueKeys(server.jobQueueNamePrefix)).toEqual([]);
  });

  // client-ip.ts falls back to "unknown" instead of throwing, and `handle.fetch` has no socket:
  // only a request over the wire shows a lost address.
  test("a real connection resolves to its socket address", async () => {
    const { server } = await boot({ anonymousAccess: { defaultTenantId: TENANT_ID } });
    const response = await fetch(`http://127.0.0.1:${server?.port}/api/query`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "dev-server-probe:query:whoami", payload: {} }),
    });
    const answer = await seen(response);
    expect(answer).toMatchObject({ status: 200 });
    // IPv4 or IPv4-mapped IPv6, depending on the platform.
    expect(JSON.parse(answer.body).data.ip).toMatch(/^(::ffff:)?127\.0\.0\.1$/);
  });

  test("a live signal from a worker process arrives, one with a foreign prefix does not", async () => {
    // Without REDIS_URL the server silently uses an in-memory broker.
    expect(process.env["REDIS_URL"]).toMatch(/^redis/);
    const server = await boot();
    const workerWith = (channelPrefix: string) => {
      const { redisUrl } = server.stack.redis;
      const broker = createRedisSseBroker({ redisUrl, channelPrefix });
      stopLater({ stop: async () => broker.close() });
      return async (type: string) =>
        broker.pushToChannel(tenantChannel(TestUsers.user.tenantId), {
          type,
          data: { userId: TestUsers.user.id },
        });
    };
    const signalFromWorker = workerWith(`${server.sseChannelPrefix}:`);

    const authorization = `Bearer ${await server.stack.jwt.sign(TestUsers.user)}`;
    const stream = await get(server, "/api/sse", { headers: { authorization } });
    expect(stream.status).toBe(200);
    const arrived = new Set<string | undefined>();
    const allFrames = readSseFrames(stream, {
      until: ({ event }) => arrived.add(event).has("probe:last"),
    });
    allFrames.catch(() => {});

    // Pub/Sub does not buffer until the server's subscription stands. The foreign signals follow
    // only then, and before the last one: a delivered one would be among the frames.
    await waitFor(async () => {
      await signalFromWorker("probe:worker");
      return arrived.has("probe:worker");
    });
    await workerWith("another-dev-server:")("probe:foreign");
    await workerWith("")("probe:foreign");
    await signalFromWorker("probe:last");
    await allFrames;
    expect([...arrived]).toStrictEqual(["probe:worker", "probe:last"]);
  });
});
