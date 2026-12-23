// The generic HTTP entry (/api/write, /api/batch, /api/command, /api/query) is the trust boundary
// for client dispatches. It hides dispatchOnly handlers behind the 404 of an unknown handler and refuses an
// anonymous write under SYSTEM_TENANT_ID unless the handler declares tenantlessAnonymous.
// The gates sit in routes.ts, not the dispatcher, because ctx.dispatch must still reach both.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { defineFeature } from "../../engine/index.ts";
import { SYSTEM_TENANT_ID } from "../../engine/types/identifiers.ts";
import { createTestUser } from "../../seeding/seed-users.ts";
import { AUTH_COOKIE_BASE } from "../session-cookies.ts";

const RECORD_STEP = "entry-gates:write:record-step";
const RUN_FLOW = "entry-gates:write:run-flow";
const OPEN_INTAKE = "entry-gates:write:open-intake";
const SYSTEM_INTAKE = "entry-gates:write:system-intake";
const LOOKUP_SECRET = "entry-gates:query:lookup-secret";
const SHOW_LOOKUP = "entry-gates:query:show-lookup";
const OPEN_LOOKUP = "entry-gates:query:open-lookup";
const SYSTEM_LOOKUP = "entry-gates:query:system-lookup";

const NoteSchema = z.object({ note: z.string() });

const anonymous = {
  schema: z.object({}),
  access: { roles: ["anonymous"] },
  rateLimit: { per: "ip", limit: 50, windowSeconds: 60 },
} as const;
const userAccess = { roles: ["User"] };

const gatesFeature = defineFeature("entry-gates", (r) => {
  r.writeHandler({
    name: "record-step",
    schema: NoteSchema,
    access: userAccess,
    dispatchOnly: true,
    handler: async (event) => ({ isSuccess: true as const, data: { by: event.user.id } }),
  });
  r.writeHandler({
    name: "run-flow",
    schema: NoteSchema,
    access: userAccess,
    handler: async (event, ctx) => ctx.dispatch.write(RECORD_STEP, { note: event.payload.note }),
  });
  const accept = async () => ({ isSuccess: true as const, data: {} });
  r.writeHandler({ ...anonymous, name: "open-intake", handler: accept });
  r.writeHandler({
    ...anonymous,
    name: "system-intake",
    tenantlessAnonymous: true,
    handler: accept,
  });
  const lookup = async () => ({ ok: true });
  r.queryHandler({ ...anonymous, name: "open-lookup", handler: lookup });
  r.queryHandler({
    ...anonymous,
    name: "system-lookup",
    tenantlessAnonymous: true,
    handler: lookup,
  });
  r.queryHandler({
    name: "lookup-secret",
    schema: z.object({}),
    access: userAccess,
    dispatchOnly: true,
    handler: async (query) => ({ by: query.user.id }),
  });
  r.queryHandler({
    name: "show-lookup",
    schema: z.object({}),
    access: userAccess,
    handler: async (_query, ctx) => ctx.dispatch.query(LOOKUP_SECRET, {}),
  });
});

const user = createTestUser({ id: 2, roles: ["User"] });
let stack: TestStack;
let noTenantStack: TestStack;
let goneTenantStack: TestStack;
let ipCounter = 0;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [gatesFeature],
    anonymousAccess: { defaultTenantId: SYSTEM_TENANT_ID },
  });
  noTenantStack = await setupTestStack({ features: [gatesFeature], anonymousAccess: {} });
  goneTenantStack = await setupTestStack({
    features: [gatesFeature],
    anonymousAccess: { tenantExists: async () => false },
  });
});

afterAll(async () => {
  await stack.cleanup();
  await noTenantStack.cleanup();
  await goneTenantStack.cleanup();
});

function nextClientIp(): string {
  ipCounter += 1;
  return `10.8.${Math.floor(ipCounter / 250)}.${(ipCounter % 250) + 1}`;
}

async function postAnonymous(
  path: string,
  body: unknown,
  options: { readonly target?: TestStack; readonly headers?: Record<string, string> } = {},
): Promise<Response> {
  return (options.target ?? stack).app.request(
    path,
    {
      method: "POST",
      headers: { "content-type": "application/json", ...options.headers },
      body: JSON.stringify(body),
    },
    nextClientIp(),
  );
}

type PostOptions = Parameters<typeof postAnonymous>[2];
const postQuery = (type: string, options?: PostOptions) =>
  postAnonymous("/api/query", { type, payload: {} }, options);
const postWrite = (type: string, options?: PostOptions, payload: object = {}) =>
  postAnonymous("/api/write", { type, payload }, options);

async function expectError(res: Response, status: number, code: string): Promise<void> {
  expect(res.status).toBe(status);
  const body = (await res.json()) as { error: { code: string } };
  expect(body.error.code).toBe(code);
}

type WireError = { readonly code: string; readonly httpStatus: number };

function expectHiddenLikeUnknown(hidden: WireError, unknown: WireError): void {
  expect(hidden.code).toBe("not_found");
  expect(hidden.httpStatus).toBe(404);
  expect(hidden.code).toBe(unknown.code);
}

describe("dispatchOnly handlers behind the HTTP entry", () => {
  test("/api/write answers a dispatchOnly handler like an unknown one", async () => {
    const missing = "entry-gates:write:does-not-exist";
    expectHiddenLikeUnknown(
      await stack.http.writeErr(RECORD_STEP, { note: "x" }, user),
      await stack.http.writeErr(missing, { note: "x" }, user),
    );
  });

  test.each([
    ["/api/batch", () => stack.http.batch([{ type: RECORD_STEP, payload: { note: "x" } }], user)],
    ["/api/command", () => stack.http.command(RECORD_STEP, { note: "x" }, user)],
  ])("%s answers 404", async (_path, send) => {
    expect((await send()).status).toBe(404);
  });

  test("ctx.dispatch still reaches it with the calling user", async () => {
    const data = await stack.http.writeOk<{ by: string }>(RUN_FLOW, { note: "x" }, user);
    expect(data.by).toBe(user.id);
  });

  test("/api/query answers a dispatchOnly query like an unknown one", async () => {
    expectHiddenLikeUnknown(
      await stack.http.queryErr(LOOKUP_SECRET, {}, user),
      await stack.http.queryErr("entry-gates:query:does-not-exist", {}, user),
    );
  });

  test("ctx.dispatch.query still reaches a dispatchOnly query with the calling user", async () => {
    const data = await stack.http.queryOk<{ by: string }>(SHOW_LOOKUP, {}, user);
    expect(data.by).toBe(user.id);
  });
});

describe("anonymous writes under SYSTEM_TENANT_ID", () => {
  test("a handler without tenantlessAnonymous fails with 422 tenant_required", async () => {
    const res = await postWrite(OPEN_INTAKE);
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { details: { reason: string } } };
    expect(body.error.details.reason).toBe("tenant_required");
  });

  test.each<[string, string, object, number]>([
    ["a tenantlessAnonymous handler runs", SYSTEM_INTAKE, {}, 200],
    ["a handler the anonymous role cannot call keeps its 401", RUN_FLOW, { note: "x" }, 401],
    ["an unknown handler stays 404, not 422", "entry-gates:write:missing", {}, 404],
  ])("%s", async (_case, type, payload, status) => {
    expect((await postWrite(type, {}, payload)).status).toBe(status);
  });

  test("/api/batch applies the same gate", async () => {
    const commands = [{ type: OPEN_INTAKE, payload: {} }];
    expect((await postAnonymous("/api/batch", { commands })).status).toBe(422);
  });
});

describe("anonymous queries on an app anchored at SYSTEM_TENANT_ID by defaultTenantId", () => {
  test.each([OPEN_LOOKUP, SYSTEM_LOOKUP])("%s runs, flagged or not", async (type) => {
    expect((await postQuery(type)).status).toBe(200);
  });

  test("a client-named tenant gets no exemption", async () => {
    const res = await postQuery(SYSTEM_LOOKUP, {
      headers: { "X-Tenant": crypto.randomUUID() },
    });
    await expectError(res, 400, "tenant_mismatch");
  });
});

describe("anonymous queries on a host that resolves no tenant", () => {
  test("a tenantlessAnonymous query runs under the system tenant", async () => {
    expect((await postQuery(SYSTEM_LOOKUP, { target: noTenantStack })).status).toBe(200);
  });

  test("any other anonymous query keeps 400 tenant_required", async () => {
    const res = await postQuery(OPEN_LOOKUP, { target: noTenantStack });
    await expectError(res, 400, "tenant_required");
  });

  test("/api/query-batch gets no exemption", async () => {
    const res = await postAnonymous(
      "/api/query-batch",
      { queries: [{ type: SYSTEM_LOOKUP, payload: {} }] },
      { target: noTenantStack },
    );
    expect(res.status).toBe(400);
  });

  describe("with a stale auth cookie", () => {
    const staleCookie = { Cookie: `${AUTH_COOKIE_BASE}=not-a-valid-jwt` };
    const stale = () => ({ target: noTenantStack, headers: staleCookie });
    const staleNaming = (target: TestStack, tenant: string) => ({
      target,
      headers: { ...staleCookie, "X-Tenant": tenant },
    });

    test("a flagged query still runs", async () => {
      expect((await postQuery(SYSTEM_LOOKUP, stale())).status).toBe(200);
    });

    // The page stays open with its unsaved input and still names the tenant of its dead session.
    test.each([
      ["a host that resolves no tenant", () => noTenantStack],
      ["an app anchored at another tenant", () => stack],
      ["a host whose tenant is gone", () => goneTenantStack],
    ])("the tenant of the dead session does not stop a flagged query on %s", async (_, target) => {
      const junk = await postQuery(SYSTEM_LOOKUP, staleNaming(target(), "not-a-tenant"));
      expect(junk.status).toBe(401);
      const named = staleNaming(target(), crypto.randomUUID());
      expect((await postQuery(SYSTEM_LOOKUP, named)).status).toBe(200);
    });

    test.each([
      ["an app anchored at another tenant", () => stack],
      ["a host whose tenant is gone", () => goneTenantStack],
    ])("a flagged write keeps the tenant it names and stays refused on %s", async (_, target) => {
      const res = await postWrite(SYSTEM_INTAKE, staleNaming(target(), crypto.randomUUID()));
      expect(res.status).toBe(401);
    });

    test.each([
      ["an unflagged query", () => postQuery(OPEN_LOOKUP, stale())],
      ["a flagged write", () => postWrite(SYSTEM_INTAKE, stale())],
    ])("%s keeps 401 invalid_token", async (_case, send) => {
      await expectError(await send(), 401, "invalid_token");
    });
  });
});
