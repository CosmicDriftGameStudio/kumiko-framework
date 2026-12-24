// /api/write, /api/batch, /api/command, /api/query and /api/stream are the trust boundary for
// client dispatches. The gates sit in routes.ts, not in the dispatcher, because ctx.dispatch must
// still reach the handlers they hide.

import { beforeEach, describe, expect, test } from "bun:test";
import { probeWriteHandler, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import * as jose from "jose";
import * as z from "zod";
import { defineFeature, SYSTEM_TENANT_ID } from "../../engine/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { AUTH_COOKIE_BASE } from "../session-cookies.ts";
import {
  ACCESS_DENIED,
  type ApiCall,
  type DispatchEntry,
  dispatch,
  newClientIp,
  okBody,
  probeQueryHandler,
  refusalOf,
  send,
} from "./api-stage.ts";

const JWT_SECRET = "dispatch-entry-test-secret-minimum-32-chars";
const { admin, user } = TestUsers;

const NOT_FOUND = "404 not_found errors.notFound (handler_not_found)";
const UNAUTHENTICATED = "401 unauthenticated auth.errors.missingToken";
const INVALID_TOKEN = "401 invalid_token auth.errors.invalidToken";
const WRITE_NEEDS_TENANT = "422 unprocessable auth.errors.tenantRequired (tenant_required)";
const QUERY_NEEDS_TENANT = "400 tenant_required auth.errors.tenantRequired";

let intakeRuns = 0;
beforeEach(() => {
  intakeRuns = 0;
});

const forVisitors = {
  access: { roles: ["anonymous"] },
  rateLimit: { per: "ip", limit: 50, windowSeconds: 60 },
} as const;

const feature = defineFeature("entry", (r) => {
  const empty = z.object({});
  const intake = (name: string) => ({
    ...probeWriteHandler(name, empty, async () => {
      intakeRuns += 1;
    }),
    ...forVisitors,
  });
  r.writeHandler(intake("intake"));
  r.writeHandler({ ...intake("tenantless-intake"), tenantlessAnonymous: true });
  const lookup = (name: string) => ({ ...probeQueryHandler(name, []), ...forVisitors });
  r.queryHandler(lookup("lookup"));
  r.queryHandler({ ...lookup("tenantless-lookup"), tenantlessAnonymous: true });

  r.writeHandler({
    ...probeWriteHandler("hidden", empty, async (_ctx, _payload, { id }) => ({ by: id }), ["User"]),
    dispatchOnly: true,
  });
  r.queryHandler({
    ...probeQueryHandler("hidden", ["User"], ({ id }) => ({ by: id })),
    dispatchOnly: true,
  });
  r.writeHandler({
    name: "run-hidden",
    schema: empty,
    access: { roles: ["User"] },
    handler: async (_event, ctx) => ctx.dispatch.write("entry:write:hidden", {}),
  });
  r.queryHandler({
    name: "run-hidden",
    schema: empty,
    access: { roles: ["User"] },
    handler: async (_query, ctx) => ctx.dispatch.query("entry:query:hidden", {}),
  });

  r.queryHandler(probeQueryHandler("for-system", ["system"]));
  r.queryHandler(probeQueryHandler("for-admins", ["Admin"]));
});

// Visitors of this app belong to the system tenant.
const systemTenantStack = setupTestStackForSuite(() => ({
  features: [feature],
  jwtSecret: JWT_SECRET,
  anonymousAccess: { defaultTenantId: SYSTEM_TENANT_ID },
}));
const noTenantStack = setupTestStackForSuite(() => ({ features: [feature], anonymousAccess: {} }));
const goneTenantStack = setupTestStackForSuite(() => ({
  features: [feature],
  anonymousAccess: { tenantExists: async () => false },
}));

const visit = async (
  stack: TestStack,
  entry: DispatchEntry,
  handler: string,
  headers: ApiCall["headers"] = {},
) => {
  const kind = entry.startsWith("query") ? "query" : "write";
  const call = { headers, socketIp: newClientIp() };
  return refusalOf(await dispatch(stack, entry, `entry:${kind}:${handler}`, {}, call));
};

describe("a dispatchOnly handler", () => {
  test.each([
    ["write", "entry:write"],
    ["command", "entry:write"],
    ["batch", "entry:write"],
    ["query", "entry:query"],
  ] as const)("/api/%s answers it like an unknown one", async (entry, prefix) => {
    const call = { as: user };
    const hidden = await dispatch(systemTenantStack, entry, `${prefix}:hidden`, {}, call);
    const unknown = await dispatch(systemTenantStack, entry, `${prefix}:no-such`, {}, call);
    expect(await refusalOf(hidden)).toBe(NOT_FOUND);
    expect(await refusalOf(unknown)).toBe(NOT_FOUND);
  });

  test.each(["write", "query"] as const)(
    "ctx.dispatch.%s still reaches it as the calling user",
    async (entry) => {
      const type = `entry:${entry}:run-hidden`;
      const answer = await dispatch(systemTenantStack, entry, type, {}, { as: user });
      expect(await okBody(answer)).toMatchObject({ data: { by: user.id } });
    },
  );
});

describe("visitors of an app whose default tenant is the system tenant", () => {
  test.each<[DispatchEntry, string, string, number]>([
    ["write", "intake", WRITE_NEEDS_TENANT, 0],
    ["batch", "intake", WRITE_NEEDS_TENANT, 0],
    ["write", "tenantless-intake", "200", 1],
    ["write", "run-hidden", UNAUTHENTICATED, 0],
    ["write", "no-such", NOT_FOUND, 0],
  ])("/api/%s with %s: %s", async (entry, handler, answer, runs) => {
    expect(await visit(systemTenantStack, entry, handler)).toBe(answer);
    expect(intakeRuns).toBe(runs);
  });

  test("may query with or without tenantlessAnonymous, but not name another tenant", async () => {
    expect(await visit(systemTenantStack, "query", "lookup")).toBe("200");
    expect(await visit(systemTenantStack, "query", "tenantless-lookup")).toBe("200");
    const headers = { "x-tenant": crypto.randomUUID() };
    expect(await visit(systemTenantStack, "query", "tenantless-lookup", headers)).toBe(
      "400 tenant_mismatch auth.errors.tenantMismatch",
    );
  });
});

describe("visitors of a host without a tenant", () => {
  test.each<[DispatchEntry, string, string]>([
    ["query", "tenantless-lookup", "200"],
    ["query", "lookup", QUERY_NEEDS_TENANT],
    ["query-batch", "tenantless-lookup", QUERY_NEEDS_TENANT],
  ])("/api/%s with %s: %s", async (entry, handler, answer) => {
    expect(await visit(noTenantStack, entry, handler)).toBe(answer);
  });
});

describe("a page left open with a dead session cookie", () => {
  const cookie = `${AUTH_COOKIE_BASE}=not-a-valid-jwt`;

  test.each<[DispatchEntry, string, string]>([
    ["query", "tenantless-lookup", "200"],
    ["query", "lookup", INVALID_TOKEN],
    ["write", "tenantless-intake", INVALID_TOKEN],
  ])("/api/%s with %s: %s", async (entry, handler, answer) => {
    expect(await visit(noTenantStack, entry, handler, { cookie })).toBe(answer);
    expect(intakeRuns).toBe(0);
  });

  // The page still names the tenant of its dead session.
  test.each([
    ["no tenant", noTenantStack],
    ["another tenant", systemTenantStack],
    ["a tenant that is gone", goneTenantStack],
  ])("its tenant stops no tenantless query on a host of %s", async (_name, stack) => {
    const naming = (tenant: string) => ({ cookie, "x-tenant": tenant });
    const query = (tenant: string) => visit(stack, "query", "tenantless-lookup", naming(tenant));
    expect(await query("not-a-tenant")).toBe(INVALID_TOKEN);
    expect(await query(crypto.randomUUID())).toBe("200");
  });

  test.each([
    ["another tenant", systemTenantStack],
    ["a tenant that is gone", goneTenantStack],
  ])("a write that names its tenant stays refused on a host of %s", async (_name, stack) => {
    const headers = { cookie, "x-tenant": crypto.randomUUID() };
    expect(await visit(stack, "write", "tenantless-intake", headers)).toBe(INVALID_TOKEN);
    expect(intakeRuns).toBe(0);
  });
});

describe("a body no entry can use", () => {
  const unusable = ["{not json", "[1,2]"];
  const forOneHandler = [...unusable, "{}", '{"type":"entry:write:intake","requestId":{"a":1}}'];
  const forBatch = [
    ...unusable,
    '{"commands":[null]}',
    '{"commands":[{"type":1}]}',
    '{"commands":[{"type":""}]}',
    '{"commands":[{"type":"entry:write:intake"},"oops"]}',
    '{"commands":[],"requestId":5}',
  ];

  test.each([
    ["write", forOneHandler],
    ["query", forOneHandler],
    ["command", forOneHandler],
    ["stream", forOneHandler],
    ["batch", forBatch],
  ])("/api/%s answers 400, never 500", async (entry, bodies) => {
    for (const body of bodies) {
      const answer = await send(systemTenantStack, `POST /api/${entry}`, { as: admin, body });
      expect([body, await refusalOf(answer)]).toEqual([
        body,
        "400 validation_error errors.validation.failed",
      ]);
    }
    expect(intakeRuns).toBe(0);
  });
});

// A leaked or foreign signing key must not turn into the system's identity.
describe("a token somebody else signed with the server's key", () => {
  const queryWithRoles = async (handler: string, ...roles: string[]) => {
    const token = await new jose.SignJWT({ tenantId: admin.tenantId, roles })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(admin.id)
      .setIssuer("kumiko")
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode(JWT_SECRET));
    const type = `entry:query:${handler}`;
    return refusalOf(await dispatch(systemTenantStack, "query", type, {}, { token }));
  };

  test("is accepted with an ordinary role", async () => {
    expect(await queryWithRoles("for-admins", "Admin")).toBe("200");
  });

  test("loses the system role and keeps the others", async () => {
    expect(await queryWithRoles("for-system", "system")).toBe(ACCESS_DENIED);
    expect(await queryWithRoles("for-system", "system", "Admin")).toBe(ACCESS_DENIED);
    expect(await queryWithRoles("for-admins", "system", "Admin")).toBe("200");
  });
});
