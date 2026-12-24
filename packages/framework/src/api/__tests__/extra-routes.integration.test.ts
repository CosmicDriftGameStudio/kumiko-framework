// The declarative extraRoutes API over real HTTP: every `entry` kind gets its own guard and its
// own deps from buildServer.

import { beforeEach, describe, expect, test } from "bun:test";
import { createHash, createHmac } from "node:crypto";
import { probeWriteHandler, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { setupTestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createRegistry, defineFeature } from "../../engine/index.ts";
import { createInMemoryFileProvider } from "../../files/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import {
  type AnonymousExtraRoute,
  binaryBodySignatureRoute,
  type ExtraRouteDefinition,
  ExtraRouteRejection,
  signatureRoute,
  type UserExtraRoute,
} from "../extra-route.ts";
import { buildServer } from "../server.ts";
import {
  ACCESS_DENIED,
  type ApiCall,
  answerOf,
  OTHER_TENANT,
  okBody,
  probeQueryHandler,
  refusalOf,
  send,
  TENANT,
} from "./api-stage.ts";

const ONE_AND_A_HALF_MIB = 1_572_864;
const UNSIGNED = "401 extra_route_signature_invalid";
const TOO_LARGE = "413 Payload Too Large";

const { admin, user } = TestUsers;
const notePayload = z.object({ note: z.string() });

/** What the probe write handlers stored, as "<tenant> <note>". */
const storedNotes: string[] = [];
beforeEach(() => void storedNotes.splice(0));

const noteHandler = (name: string, role: string) =>
  probeWriteHandler(
    name,
    notePayload,
    async (_ctx, { note }, { id, tenantId }) => {
      storedNotes.push(`${tenantId} ${note}`);
      return { note, tenantId, userId: id };
    },
    [role],
  );

const probe = defineFeature("probe", (r) => {
  r.queryHandler(probeQueryHandler("tenant", ["anonymous"], ({ tenantId }) => ({ tenantId })));
  r.queryHandler(probeQueryHandler("for-admins", ["Admin"]));
  r.writeHandler(noteHandler("anonymous-note", "anonymous"));
  r.writeHandler(noteHandler("user-note", "User"));
  r.writeHandler(noteHandler("admin-note", "Admin"));
  r.writeHandler(noteHandler("system-note", "SystemAdmin"));
});

const anonymousRoute = (
  method: AnonymousExtraRoute["method"],
  path: string,
  handler: AnonymousExtraRoute["handler"],
): AnonymousExtraRoute => ({ method, path, entry: "anonymous", handler });

const userRoute = (
  method: UserExtraRoute["method"],
  path: string,
  handler: UserExtraRoute["handler"],
): UserExtraRoute => ({ method, path, entry: "user", handler });

const anonymousWrite = (path: string, handler: string) =>
  anonymousRoute("POST", path, (_c, deps) =>
    answerOf(() => deps.write(`probe:write:${handler}`, { note: "from-route" })),
  );
const anonymousQuery = (path: string, handler: string) =>
  anonymousRoute("POST", path, (_c, deps) =>
    answerOf(() => deps.query(`probe:query:${handler}`, {})),
  );
const userWrite = (path: string, handler: string) =>
  userRoute("POST", path, async (_c, deps) => {
    const result = await deps.write(`probe:write:${handler}`, { note: "from-route" });
    return Response.json({ ...result, depsUserId: deps.user.id });
  });

const apiPing = anonymousRoute("GET", "/api/public-ping", (c) => c.json({ pong: true }));
const clientIp = anonymousRoute("GET", "/public/client-ip", (c, deps) => c.text(deps.clientIp));

const hmacOf = (rawBody: string) =>
  createHmac("sha256", "shared-hmac-key").update(rawBody).digest("hex");

const rejections: Readonly<Record<string, Error>> = {
  "unknown provider": new ExtraRouteRejection(404, { error: "unknown-provider" }),
  "not ready": new ExtraRouteRejection(503, { error: "not-ready" }),
  "not ready, retry": new ExtraRouteRejection(503, { error: "not-ready" }, undefined, {
    retryAfterSeconds: 30,
  }),
  "database down": new Error("connect ECONNREFUSED secrets-db.internal:5432"),
};

let verifyRuns = 0;
let uploadHandlerRuns = 0;

function verifyHmac(request: {
  readonly rawBody: string;
  readonly headers: Readonly<Record<string, string>>;
}) {
  verifyRuns += 1;
  const rejection = rejections[request.headers["x-reject"] ?? ""];
  if (rejection) throw rejection;
  if (request.headers["x-hmac"] !== hmacOf(request.rawBody)) throw new Error("signature mismatch");
}

const sha256Of = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const UPLOAD_MAX_BYTES = 3 * 1024 * 1024;

const signatureRoutes = [
  signatureRoute({
    method: "POST",
    path: "/webhooks/note",
    entry: "signature",
    verify: async (request) => {
      verifyHmac(request);
      return notePayload.parse(JSON.parse(request.rawBody));
    },
    handler: async (c, payload, deps) => {
      const handlerQn = "probe:write:system-note";
      return c.json(await deps.dispatchSystemWrite({ handlerQn, payload, tenantId: TENANT }));
    },
  }),
  signatureRoute({
    method: "POST",
    path: "/api/webhooks/:provider",
    entry: "signature",
    verify: async (request) => {
      verifyHmac(request);
      return request.params["provider"];
    },
    handler: (c, provider) => c.json({ provider }),
  }),
  signatureRoute({
    method: "GET",
    path: "/webhooks/raw-url",
    entry: "signature",
    verify: async (request) => request.rawUrl,
    handler: (c, rawUrl) => c.text(rawUrl),
  }),
  binaryBodySignatureRoute({
    method: "POST",
    path: "/binary/upload",
    entry: "signature",
    binaryBody: { maxBytes: UPLOAD_MAX_BYTES },
    verify: async (request) => {
      if (request.headers["x-allow"] !== "yes") {
        throw new ExtraRouteRejection(401, { error: "invalid_token" });
      }
    },
    handler: async (c) => {
      uploadHandlerRuns += 1;
      const bytes = new Uint8Array(await c.req.arrayBuffer());
      return c.json({ size: bytes.byteLength, sha256: sha256Of(bytes) });
    },
  }),
];

// Without anonymousAccess, and behind one trusted proxy.
const stack = setupTestStackForSuite(() => ({
  features: [probe],
  trustedProxyHops: 1,
  extraRoutes: [
    anonymousRoute("GET", "/public/ping", async (_c, deps) =>
      answerOf(() => deps.systemQuery("probe:query:tenant", {}, TENANT)),
    ),
    anonymousRoute("POST", "/public/form", async (c) => c.text(await c.req.text())),
    apiPing,
    clientIp,
    userWrite("/api/user-note", "user-note"),
    userWrite("/api/admin-note", "admin-note"),
    ...signatureRoutes,
  ],
}));

// Without a default tenant, X-Tenant picks the tenant of each request.
const tenantStack = setupTestStackForSuite(() => ({
  features: [probe],
  anonymousAccess: { tenantExists: async (id) => id === TENANT || id === OTHER_TENANT },
  extraRoutes: [
    clientIp,
    anonymousWrite("/api/anonymous-note", "anonymous-note"),
    anonymousWrite("/api/admin-note", "admin-note"),
    anonymousWrite("/public/anonymous-note", "anonymous-note"),
    anonymousQuery("/api/tenant", "tenant"),
    anonymousQuery("/api/for-admins", "for-admins"),
    anonymousQuery("/public/tenant", "tenant"),
  ],
}));

const defaultTenantStack = setupTestStackForSuite(() => ({
  features: [probe],
  anonymousAccess: { defaultTenantId: TENANT },
  extraRoutes: [
    apiPing,
    anonymousRoute("POST", "/api/mcp", (c) => c.json({ servedBy: "app" })),
    userWrite("/api/user-note", "user-note"),
  ],
}));

const inTenant = (tenantId: string): ApiCall => ({ headers: { "x-tenant": tenantId } });

describe("entry anonymous", () => {
  test("is reachable without a session outside /api and queries as the system", async () => {
    expect(await okBody(await send(stack, "GET /public/ping"))).toEqual({ tenantId: TENANT });
  });

  test("an oversized body is refused outside /api too", async () => {
    const body = "x".repeat(ONE_AND_A_HALF_MIB);
    const headers = { "content-type": "text/plain", "content-length": String(body.length) };
    expect(await refusalOf(await send(stack, "POST /public/form", { headers, body }))).toBe(
      TOO_LARGE,
    );
    const small = await send(stack, "POST /public/form", { body: "small" });
    expect(await small.text()).toBe("small");
  });

  test("under /api it needs anonymousAccess: without it the session guard refuses", async () => {
    expect(await refusalOf(await send(stack, "GET /api/public-ping"))).toBe(
      "401 missing_token auth.errors.missingToken",
    );
    const wired = await send(defaultTenantStack, "GET /api/public-ping");
    expect(await okBody(wired)).toEqual({ pong: true });
  });

  test("without the mcp-server feature an app may serve its own POST /api/mcp", async () => {
    const body = { jsonrpc: "2.0", id: 1, method: "ping" };
    const answer = await send(defaultTenantStack, "POST /api/mcp", { body });
    expect(await okBody(answer)).toEqual({ servedBy: "app" });
  });

  test("the client address is the socket's unless a proxy is trusted", async () => {
    const call = { forwardedFor: "192.0.2.1, 203.0.113.10", socketIp: "198.51.100.9" };
    const untrusted = await send(tenantStack, "GET /public/client-ip", call);
    expect(await untrusted.text()).toBe("198.51.100.9");
    const trusted = await send(stack, "GET /public/client-ip", call);
    expect(await trusted.text()).toBe("203.0.113.10");
  });
});

describe("entry anonymous: deps.write and deps.query", () => {
  test.each([TENANT, OTHER_TENANT])("both run in the tenant of the request: %s", async (id) => {
    const written = await send(tenantStack, "POST /api/anonymous-note", inTenant(id));
    expect(await okBody(written)).toMatchObject({ isSuccess: true, data: { tenantId: id } });
    expect(storedNotes).toEqual([`${id} from-route`]);
    const queried = await send(tenantStack, "POST /api/tenant", inTenant(id));
    expect(await okBody(queried)).toEqual({ tenantId: id });
  });

  test("a handler for admins refuses the visitor and lets a signed-in admin through", async () => {
    const visitor = inTenant(TENANT);
    expect(await refusalOf(await send(tenantStack, "POST /api/admin-note", visitor))).toBe(
      "200 unauthenticated auth.errors.missingToken",
    );
    expect(await refusalOf(await send(tenantStack, "POST /api/for-admins", visitor))).toBe(
      "401 unauthenticated",
    );
    expect(storedNotes).toEqual([]);

    const written = await send(tenantStack, "POST /api/admin-note", { as: admin });
    expect(await okBody(written)).toMatchObject({ isSuccess: true, data: { userId: admin.id } });
    const queried = await send(tenantStack, "POST /api/for-admins", { as: admin });
    expect(await okBody(queried)).toEqual({ ok: true });
  });

  test.each([
    ["deps.write", "/public/anonymous-note"],
    ["deps.query", "/public/tenant"],
  ])("outside /api %s throws and names what is missing", async (name, path) => {
    const answer = await send(tenantStack, `POST ${path}`);
    expect(answer.status).toBe(500);
    const { error } = z
      .object({ error: z.object({ message: z.string() }) })
      .parse(await answer.json());
    expect(error.message).toContain(name);
    expect(error.message).toMatch(/mounted\s+under\s+"\/api\/"\s+with\s+anonymousAccess/);
    expect(storedNotes).toEqual([]);
  });
});

describe("entry user", () => {
  test("needs a real session, also where visitors become an anonymous user", async () => {
    expect(await refusalOf(await send(stack, "POST /api/user-note"))).toBe(
      "401 missing_token auth.errors.missingToken",
    );
    expect(await refusalOf(await send(defaultTenantStack, "POST /api/user-note"))).toBe(
      "401 unauthenticated auth.errors.missingToken",
    );
    expect(storedNotes).toEqual([]);
  });

  test.each([
    ["/api/user-note", user],
    ["/api/admin-note", admin],
  ])("%s writes as the signed-in user", async (path, as) => {
    const answer = await okBody(await send(stack, `POST ${path}`, { as }));
    expect(answer).toMatchObject({
      isSuccess: true,
      depsUserId: as.id,
      data: { userId: as.id },
    });
    expect(storedNotes).toEqual([`${TENANT} from-route`]);
  });

  test("deps.write refuses a user the handler's own access rule refuses", async () => {
    const answer = await send(stack, "POST /api/admin-note", { as: user });
    expect(await refusalOf(answer)).toBe(ACCESS_DENIED.replace("403", "200"));
    expect(storedNotes).toEqual([]);
  });
});

describe("entry signature", () => {
  const webhook = (
    headers: Record<string, string>,
    body = '{"note":"x"}',
    path = "/webhooks/note",
  ) => send(stack, `POST ${path}`, { headers, body });
  const signed = (body: string, path?: string) => webhook({ "x-hmac": hmacOf(body) }, body, path);

  test("the right signature writes as the system in the tenant the route names", async () => {
    const answer = await okBody(await signed('{"note":"from-webhook"}'));
    const data = { tenantId: TENANT, note: "from-webhook" };
    expect(answer).toMatchObject({ isSuccess: true, data });
    expect(storedNotes).toEqual([`${TENANT} from-webhook`]);
  });

  test("the wrong signature is refused and writes nothing", async () => {
    expect(await refusalOf(await webhook({ "x-hmac": "wrong" }))).toBe(UNSIGNED);
    expect(storedNotes).toEqual([]);
  });

  test("an infrastructure error in verify() stays out of the answer", async () => {
    const answer = await webhook({ "x-reject": "database down" });
    expect(answer.status).toBe(401);
    expect(await answer.json()).toEqual({
      error: {
        code: "extra_route_signature_invalid",
        message: "signature verification failed",
      },
    });
  });

  test("an oversized body is refused before verify() runs", async () => {
    verifyRuns = 0;
    const body = JSON.stringify({ note: "x".repeat(ONE_AND_A_HALF_MIB) });
    const headers = { "x-hmac": hmacOf(body), "content-length": String(body.length) };
    expect(await refusalOf(await webhook(headers, body))).toBe(TOO_LARGE);
    expect(verifyRuns).toBe(0);
  });

  test.each([
    ["unknown provider", 404, "unknown-provider", null],
    ["not ready", 503, "not-ready", null],
    ["not ready, retry", 503, "not-ready", "30"],
  ])("a rejection by verify() is answered as it is: %s", async (name, status, error, retry) => {
    const answer = await webhook({ "x-reject": name });
    expect(answer.status).toBe(status);
    expect(await answer.json()).toEqual({ error });
    expect(answer.headers.get("retry-after")).toBe(retry);
  });

  test("under /api it needs no session; verify() gets the :param and the raw body", async () => {
    const answer = await signed('{"event": "payment.succeeded"}', "/api/webhooks/stripe");
    expect(await okBody(answer)).toEqual({ provider: "stripe" });
  });

  test("verify() gets the query exactly as sent", async () => {
    const query = "?z=1&a=%3A%20b&custom_data=t%3Ac&signature=abc&key_id=1";
    const answer = await send(stack, `GET /webhooks/raw-url${query}`);
    expect(answer.status).toBe(200);
    expect(new URL(await answer.text()).search).toBe(query);
  });
});

describe("entry signature with binaryBody", () => {
  const notUtf8 = (size: number) =>
    Uint8Array.from({ length: size }, (_, index) => [0xff, 0xfe, 0x80][index % 3] ?? 0);
  const upload = (body: Uint8Array<ArrayBuffer>, headers: Record<string, string>) =>
    send(stack, "POST /binary/upload", {
      body,
      headers: { "content-type": "application/octet-stream", ...headers },
    });

  test("bytes that are no text arrive unchanged, also above the usual body limit", async () => {
    const bytes = notUtf8(2 * 1024 * 1024 + 7);
    expect(await okBody(await upload(bytes, { "x-allow": "yes" }))).toEqual({
      size: bytes.byteLength,
      sha256: sha256Of(bytes),
    });
  });

  test("a body over the route's own maxBytes is refused", async () => {
    const bytes = notUtf8(UPLOAD_MAX_BYTES + 1);
    const headers = { "x-allow": "yes", "content-length": String(bytes.byteLength) };
    expect(await refusalOf(await upload(bytes, headers))).toBe(TOO_LARGE);
  });

  test("a rejecting verify() keeps the handler from running", async () => {
    uploadHandlerRuns = 0;
    const answer = await upload(notUtf8(1024), {});
    expect(answer.status).toBe(401);
    expect(await answer.json()).toEqual({ error: "invalid_token" });
    expect(uploadHandlerRuns).toBe(0);
  });
});

describe("what the server refuses to start with", () => {
  const boot = (extraRoutes: readonly ExtraRouteDefinition[]) => () =>
    buildServer({
      registry: createRegistry([probe]),
      context: {},
      jwtSecret: "test-extra-routes-secret-32-chars-min!!",
      extraRoutes,
    });

  const signature = (method: "GET" | "POST", path: string, limit = 1) =>
    signatureRoute({
      method,
      path,
      entry: "signature",
      verify: async () => "caller",
      verifiedRateLimit: { key: (caller) => caller, limit, windowSeconds: 60 },
      handler: () => new Response(),
    });
  const binary = (path: string, maxBytes: number) =>
    binaryBodySignatureRoute({
      method: "POST",
      path,
      entry: "signature",
      binaryBody: { maxBytes },
      verify: async () => true,
      handler: () => new Response(),
    });
  const limitedToNone = { per: "ip", limit: 0, windowSeconds: 60 } as const;
  const hooksOfUser = userRoute("GET", "/api/hooks/me", () => new Response());
  const hookById = signature("GET", "/api/hooks/:id");
  // @cast-boundary simulates an untyped JS caller passing an unknown entry
  const unknownEntry = { ...clientIp, entry: "admin" } as unknown as ExtraRouteDefinition;

  const FRAMEWORK_PATH = /must not\s+match the framework path "\/api\/[a-z/-]+"/;
  const OVERLAP = /must not\s+overlap the route "GET \/api\/hooks\/me"/;
  const MAX_BYTES = /maxBytes must be a\s+safe integer >= 1/;

  test.each<[string, ExtraRouteDefinition[], RegExp]>([
    ["an unknown entry", [unknownEntry], /unknown entry/],
    [
      "a user route outside /api",
      [{ ...hooksOfUser, path: "/user-outside-api" }],
      /must be\s+mounted under "\/api\/"/,
    ],
    [
      "a wildcard under /api",
      [signature("POST", "/api/*")],
      /must not\s+use a wildcard under "\/api\/"/,
    ],
    ["a :param that covers /api/<x>", [signature("POST", "/api/:hook")], FRAMEWORK_PATH],
    ["a :param that covers /api", [signature("POST", "/:seg/write")], FRAMEWORK_PATH],
    ["a wildcard over everything", [signature("POST", "/*")], FRAMEWORK_PATH],
    ["a signature route over a user route", [hooksOfUser, hookById], OVERLAP],
    ["the same two in the other order", [hookById, hooksOfUser], OVERLAP],
    [
      "binaryBody under /api",
      [binary("/api/binary", 1024)],
      /must not\s+declare binaryBody under "\/api\/"/,
    ],
    ["a body limit of zero", [binary("/binary/zero", 0)], MAX_BYTES],
    ["a fractional body limit", [binary("/binary/frac", 1.5)], MAX_BYTES],
    [
      "a rate limit of zero",
      [{ ...clientIp, rateLimit: limitedToNone }],
      /rateLimit needs positive integer\s+limit and windowSeconds/,
    ],
    [
      "a verified rate limit of zero",
      [signature("POST", "/hooks/bad", 0)],
      /verifiedRateLimit needs positive integer\s+limit and windowSeconds/,
    ],
  ])("%s", (_name, routes, message) => {
    expect(boot(routes)).toThrow(message);
  });

  test("a signature route over a mounted framework route", async () => {
    const start = setupTestStack({
      features: [probe],
      files: { storageProvider: createInMemoryFileProvider() },
      extraRoutes: [signature("GET", "/api/files/:id")],
    });
    await expect(start).rejects.toThrow(
      /route "GET \/api\/files\/:id" must not overlap the route "GET \/api\/files\/meta"/,
    );
  });

  test.each<[string, ExtraRouteDefinition[]]>([
    ["a fixed prefix before the :param", [signature("POST", "/api/webhooks/:provider")]],
    ["the user route's path with another method", [hooksOfUser, signature("POST", hookById.path)]],
    ["binaryBody outside /api", [binary("/binary/ok", 1024)]],
  ])("but it starts with %s", (_name, routes) => {
    expect(boot(routes)).not.toThrow();
  });
});

// Checked by tsc alone: a directive that stops being needed fails the typecheck.
// @ts-expect-error entry is required.
const _withoutEntry: ExtraRouteDefinition = {
  method: "GET",
  path: "/x",
  handler: () => new Response(),
};
const _withoutSystemWrite = [
  anonymousRoute("GET", "/probe", (_c, deps) => {
    // @ts-expect-error anonymous deps have no dispatchSystemWrite.
    void deps.dispatchSystemWrite;
    return new Response();
  }),
  userRoute("GET", "/api/probe", (_c, deps) => {
    // @ts-expect-error user deps have no dispatchSystemWrite.
    void deps.dispatchSystemWrite;
    return new Response();
  }),
];
