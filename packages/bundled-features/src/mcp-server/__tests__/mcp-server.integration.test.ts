// Real HTTP against the full stack: PAT resolver, guards, audit log, the /api/mcp route. The
// official MCP SDK client is the protocol reference, raw JSON-RPC covers what a client never sends.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createInMemoryLoginRateLimiter } from "@cosmicdrift/kumiko-framework/api";
import { fetchOne, insertOne, selectMany, updateMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createDerivedField,
  createEntity,
  createMultiSelectField,
  createSelectField,
  createTextField,
  defineFeature,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { getTemporal } from "@cosmicdrift/kumiko-framework/time";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import * as z from "zod";
import { createAgentToolsFeature } from "../../agent-tools/index.ts";
import { accessLogTable } from "../../audit/access-log.ts";
import { createAuditFeature } from "../../audit/feature.ts";
import { createTokenAudit } from "../../audit/index.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { createAuthFoundationFeature, resolveTokenVerifier } from "../../auth-foundation/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createPersonalAccessTokensFeature } from "../../personal-access-tokens/feature.ts";
import { hashPatToken, mintPatToken } from "../../personal-access-tokens/hash.ts";
import { apiTokenEntity, apiTokenTable } from "../../personal-access-tokens/schema/api-token.ts";
import { PatHandlers } from "../../personal-access-tokens/web/constants.ts";
import { makeSessionHelpers } from "../../sessions/__tests__/test-helpers.ts";
import { createSessionsFeature } from "../../sessions/feature.ts";
import { userSessionEntity } from "../../sessions/schema/user-session.ts";
import { createTenantFeature } from "../../tenant/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantEntity } from "../../tenant/schema/tenant.ts";
import { createUserFeature } from "../../user/feature.ts";
import { userEntity } from "../../user/schema/user.ts";
import { createMcpServerFeature } from "../feature.ts";

const TENANT_A: TenantId = testTenantId(41);
const TENANT_B: TenantId = testTenantId(42);
const TENANT_OFF: TenantId = testTenantId(43);
const TENANT_NO_AUDIT: TenantId = testTenantId(44);

const ticketEntity = createEntity({
  name: "ticket",
  table: "mcp_it_tickets",
  fields: {
    title: createTextField({
      required: true,
      searchable: true,
      filterable: true,
      personal: false,
      reason: "technical_reference",
    }),
    status: createSelectField({ options: ["open", "closed"] as const, filterable: true }),
    contactEmail: createTextField({ filterable: true, personal: "self", find: "exact" }),
  },
  derivedFields: {
    // Both read the personal contactEmail, so neither may leave over MCP.
    contactDomain: createDerivedField({
      valueType: "text",
      derive: (row) => String(row["contactEmail"] ?? "").split("@")[1] ?? "",
    }),
    shownContact: createDerivedField({
      valueType: "text",
      sql: { kind: "coalesce", fields: ["contactEmail", "title"] },
    }),
    // Reads only a non-personal field, so it stays visible.
    shownTitle: createDerivedField({
      valueType: "text",
      sql: { kind: "coalesce", fields: ["title"] },
    }),
  },
});

const suggestionEntity = createEntity({
  name: "suggestion",
  table: "mcp_it_suggestions",
  fields: {
    text: createTextField({ required: true, personal: false, reason: "technical_reference" }),
    tags: createMultiSelectField({ options: ["a", "b", "c", "d", "e"] as const }),
  },
});

// A write that outlives the call deadline: the test opens the gate after the timeout answer.
const slowWriteGate = (() => {
  let open: () => void = () => {};
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
})();

const crm = defineFeature("crm", (r) => {
  r.crud(ticketEntity, {
    write: { access: { roles: ["User"] } },
    read: { access: { roles: ["User"] } },
  });
  r.crud(suggestionEntity, {
    write: { access: { roles: ["User"] } },
    read: { access: { roles: ["User"] } },
  });
  r.writeHandler({
    name: "ticket:suggest-reply",
    schema: z.object({ text: z.string() }),
    handler: async (event, ctx) =>
      ctx.dispatch.write("crm:write:suggestion:create", { text: event.payload.text }),
    access: { roles: ["User"] },
    description: "Suggest a reply a person still approves.",
    agent: { risk: "low", effect: "proposal" },
  });
  r.writeHandler({
    name: "ticket:slow-suggest",
    schema: z.object({ text: z.string() }),
    handler: async (event, ctx) => {
      await slowWriteGate.promise;
      return ctx.dispatch.write("crm:write:suggestion:create", { text: event.payload.text });
    },
    access: { roles: ["User"] },
    description: "Suggest a reply, but only after a long wait.",
    agent: { risk: "low", effect: "proposal" },
  });
  // The record read back holds an array: counted as rows, it would not fit a nearly used budget.
  r.writeHandler({
    name: "suggestion:suggest-tags",
    schema: z.object({}),
    handler: async (_event, ctx) =>
      ctx.dispatch.write("crm:write:suggestion:create", {
        text: "tagged",
        tags: ["a", "b", "c", "d", "e"],
      }),
    access: { roles: ["User"] },
    description: "Suggest tags for a ticket.",
    agent: { risk: "low", effect: "proposal" },
  });
  r.writeHandler({
    name: "ticket:close-all",
    schema: z.object({}),
    handler: async () => ({ isSuccess: true as const, data: {} }),
    access: { roles: ["User"] },
    description: "Close every ticket.",
    agent: { risk: "high" },
  });
  r.queryHandler({
    name: "ticket:slow",
    schema: z.object({}),
    handler: async () => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      return { done: true };
    },
    access: { roles: ["User"] },
    description: "Answers after a long wait.",
  });
  r.queryHandler({
    name: "ticket:big",
    schema: z.object({}),
    handler: async () => ({ blob: "x".repeat(6000) }),
    access: { roles: ["User"] },
    description: "Returns a large payload.",
  });
  // Its rows sit in arrays below the top level, more than the 200 a raw query reserves.
  r.queryHandler({
    name: "ticket:many",
    schema: z.object({ first: z.number().int().min(0).max(300) }),
    handler: async (query) => ({
      groups: { a: Array.from({ length: query.payload.first }, (_, i) => i) },
    }),
    access: { roles: ["User"] },
    description: "Returns as many numbers as asked, nested one level down.",
  });
  r.queryHandler({
    name: "ticket:unlisted",
    schema: z.object({}),
    handler: async () => ({ ok: true }),
    access: { roles: ["User"] },
    description: "An own query the app never allowlisted.",
  });
});

const ALL_FEATURES = [
  "config",
  "user",
  "tenant",
  "auth-email-password",
  "sessions",
  "personal-access-tokens",
  "auth-foundation",
  "agent-tools",
  "audit",
  "crm",
  "mcp-server",
];

const featuresOf = (tenantId: TenantId) =>
  new Set(
    tenantId === TENANT_OFF
      ? ALL_FEATURES.filter((f) => f !== "mcp-server")
      : tenantId === TENANT_NO_AUDIT
        ? ALL_FEATURES.filter((f) => f !== "audit")
        : ALL_FEATURES,
  );

const SCOPES = {
  tickets: { label: "Tickets", read: ["crm:query:ticket:*"] },
  suggest: {
    label: "Suggest",
    read: ["crm:query:suggestion:*"],
    write: [
      "crm:write:ticket:suggest-reply",
      "crm:write:ticket:slow-suggest",
      "crm:write:suggestion:suggest-tags",
    ],
  },
  nothing: { label: "Nothing", read: ["crm:query:nothing:*"] },
};

let stack: TestStack;
let helpersA: ReturnType<typeof makeSessionHelpers>;
let helpersB: ReturnType<typeof makeSessionHelpers>;
let helpersOff: ReturnType<typeof makeSessionHelpers>;
let helpersNoAudit: ReturnType<typeof makeSessionHelpers>;
const rejected: string[] = [];

async function mint(
  helpers: typeof helpersA,
  tenantId: TenantId,
  email: string,
  scopes: string[],
  kind: "api" | "mcp" = "mcp",
): Promise<{ token: string; actor: SessionUser }> {
  const { userId } = await helpers.seedUser(email, "pw");
  const actor: SessionUser = {
    id: userId,
    tenantId,
    roles: ["User"],
    signedInAt: Math.floor(Date.now() / 1000),
  };
  const res = await stack.http.writeOk<{ token: string }>(
    PatHandlers.create,
    { name: "t", scopes, kind },
    actor,
  );
  return { token: res.token, actor };
}

async function mintWithId(
  email: string,
): Promise<{ token: string; id: string; actor: SessionUser }> {
  const { userId } = await helpersA.seedUser(email, "pw");
  const actor: SessionUser = {
    id: userId,
    tenantId: TENANT_A,
    roles: ["User"],
    signedInAt: Math.floor(Date.now() / 1000),
  };
  const res = await stack.http.writeOk<{ token: string; id: string }>(
    PatHandlers.create,
    { name: "t", scopes: ["tickets:read"], kind: "mcp" },
    actor,
  );
  return { ...res, actor };
}

// Create refuses an MCP token while the feature is off, so a token for the off tenant is stored directly.
async function seedMcpTokenDirect(
  helpers: typeof helpersA,
  tenantId: TenantId,
  email: string,
  scopes: string[],
): Promise<string> {
  const { userId } = await helpers.seedUser(email, "pw");
  const { raw, hash, prefix } = mintPatToken("mcp");
  await insertOne(stack.db, apiTokenTable, {
    id: generateId(),
    userId,
    tenantId,
    name: "t",
    tokenHash: hash,
    prefix,
    scopes: JSON.stringify(scopes),
    createdAt: getTemporal().Now.instant(),
    kind: "mcp",
    expiresAt: getTemporal().Now.instant().add({ hours: 24 }),
    revokedAt: null,
    lastUsedAt: null,
  });
  return raw;
}

type RpcJson = {
  error: { code: number; message: string; data: { code: string } };
  result: {
    isError?: boolean;
    protocolVersion: string;
    tools: { name: string }[];
    content: { text: string }[];
    contents: { text: string }[];
  };
};

type Rpc = { jsonrpc: "2.0"; id?: number | string; method: string; params?: unknown };

async function post(
  token: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return await stack.app.request("/api/mcp", {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

async function rpc(token: string, body: Rpc, headers: Record<string, string> = {}) {
  const res = await post(token, body, headers);
  return { status: res.status, json: (await res.json()) as RpcJson };
}

const initialize: Rpc = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "t", version: "1" },
  },
};

async function toolNames(token: string): Promise<string[]> {
  const { json } = await rpc(token, { jsonrpc: "2.0", id: 2, method: "tools/list" });
  return (json["result"].tools as { name: string }[]).map((tool) => tool.name);
}

function call(
  token: string,
  name: string,
  args: unknown = {},
  headers: Record<string, string> = {},
) {
  return rpc(
    token,
    { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
    headers,
  );
}

type ResultBody = { code?: string; rows?: { id: string }[] };

function resultText(json: RpcJson): ResultBody {
  const text = json["result"].content[0]?.text ?? "";
  return JSON.parse(text);
}

let readToken: string;
let suggestToken: string;
let emptyToken: string;
let tokenB: string;
let offToken: string;
let noAuditToken: string;
let apiToken: string;
let actorA: SessionUser;

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createAuthEmailPasswordFeature(),
      createSessionsFeature(),
      createPersonalAccessTokensFeature({ scopes: SCOPES, kinds: ["api", "mcp"] }),
      createAuthFoundationFeature(),
      createAgentToolsFeature(),
      createAuditFeature(),
      crm,
      createMcpServerFeature({
        writeAllowlist: [
          "crm:write:ticket:suggest-reply",
          "crm:write:ticket:slow-suggest",
          "crm:write:suggestion:suggest-tags",
        ],
        queryAllowlist: ["crm:query:ticket:slow", "crm:query:ticket:big", "crm:query:ticket:many"],
        originAllowlist: ["https://app.example.com"],
        limits: { callDeadlineMs: 400, maxResultBytes: 2000 },
      }),
    ],
    extraContext: {
      configResolver: createConfigResolver({ cipher: encryption }),
      configEncryption: encryption,
    },
    effectiveFeatures: featuresOf,
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: "auth-email-password:write:login",
      tokenVerifier: (raw: string) =>
        resolveTokenVerifier(
          {
            db: stack.db,
            redis: stack.redis.redis,
            registry: stack.registry,
            effectiveFeatures: featuresOf,
            onTokenRefused: (info) =>
              createTokenAudit({
                db: stack.unscopedDb,
                redis: stack.redis.redis,
                meter: stack.observability.meter,
              }).logTokenRefusal(info),
          },
          raw,
        ),
      patRateLimiter: createInMemoryLoginRateLimiter(120, 60_000),
      onPatRejected: ({ reason }) => {
        rejected.push(reason);
      },
    },
  });
  for (const entity of [
    userEntity,
    tenantEntity,
    userSessionEntity,
    apiTokenEntity,
    ticketEntity,
    suggestionEntity,
  ]) {
    await unsafeCreateEntityTable(stack.db, entity);
  }
  await unsafePushTables(stack.db, { configValuesTable, tenantMembershipsTable, accessLogTable });
  helpersA = makeSessionHelpers(stack, TENANT_A);
  helpersB = makeSessionHelpers(stack, TENANT_B);
  helpersOff = makeSessionHelpers(stack, TENANT_OFF);
  helpersNoAudit = makeSessionHelpers(stack, TENANT_NO_AUDIT);

  const read = await mint(helpersA, TENANT_A, "read@a.test", ["tickets:read"]);
  readToken = read.token;
  actorA = read.actor;
  suggestToken = (await mint(helpersA, TENANT_A, "sug@a.test", ["suggest:write", "tickets:read"]))
    .token;
  emptyToken = (await mint(helpersA, TENANT_A, "empty@a.test", ["nothing:read"])).token;
  tokenB = (await mint(helpersB, TENANT_B, "read@b.test", ["tickets:read"])).token;
  offToken = await seedMcpTokenDirect(helpersOff, TENANT_OFF, "off@off.test", ["tickets:read"]);
  noAuditToken = await seedMcpTokenDirect(helpersNoAudit, TENANT_NO_AUDIT, "noaudit@off.test", [
    "tickets:read",
  ]);
  apiToken = (await mint(helpersA, TENANT_A, "api@a.test", ["tickets:read"], "api")).token;
});

afterAll(async () => {
  await stack.cleanup();
});

describe("official SDK client", () => {
  test("initialize, tools/list and tools/call complete", async () => {
    const client = new Client({ name: "sdk-test", version: "1" });
    const transport = new StreamableHTTPClientTransport(new URL("http://localhost/api/mcp"), {
      fetch: async (url, init) => await stack.app.request(String(url), init),
      requestInit: { headers: { authorization: `Bearer ${readToken}` } },
    });
    await client.connect(transport);
    const listed = await client.listTools();
    expect(listed.tools.map((tool) => tool.name)).toContain("list_ticket");
    const result = await client.callTool({ name: "list_ticket", arguments: {} });
    expect(result.isError).toBeFalsy();
    await client.close();
  });
});

describe("creating a token where MCP is switched off", () => {
  test("an mcp token is refused before the sign-in check, an api token still works", async () => {
    const { userId } = await helpersOff.seedUser("create-off@off.test", "pw");
    const actor: SessionUser = { id: userId, tenantId: TENANT_OFF, roles: ["User"] };
    const refused = await stack.http.writeErr(
      PatHandlers.create,
      { name: "t", scopes: ["tickets:read"], kind: "mcp" },
      actor,
    );
    expect(refused.httpStatus).toBe(422);
    expect(refused.details).toMatchObject({ reason: "mcp_not_enabled" });
    const api = await stack.http.writeOk<{ token: string }>(
      PatHandlers.create,
      { name: "t", scopes: ["tickets:read"], kind: "api" },
      { ...actor, signedInAt: Math.floor(Date.now() / 1000) },
    );
    expect(api.token.length).toBeGreaterThan(0);
  });

  test("an mcp token is refused as well where only audit is switched off", async () => {
    const { userId } = await helpersNoAudit.seedUser("create-noaudit@off.test", "pw");
    const refused = await stack.http.writeErr(
      PatHandlers.create,
      { name: "t", scopes: ["tickets:read"], kind: "mcp" },
      { id: userId, tenantId: TENANT_NO_AUDIT, roles: ["User"] },
    );
    expect(refused.httpStatus).toBe(422);
    expect(refused.details).toMatchObject({ reason: "mcp_not_enabled" });
  });
});

describe("what a token sees", () => {
  test("mid and high risk, navigation and unscoped writes are absent", async () => {
    const names = await toolNames(readToken);
    expect(names).toContain("list_ticket");
    expect(names).not.toContain("navigate");
    expect(names).not.toContain("ask_user");
    expect(names.some((name) => name.includes("close_all"))).toBe(false);
    expect(names.some((name) => name.includes("suggest_reply"))).toBe(false);
    expect(await toolNames(suggestToken)).toContain(
      (await toolNames(suggestToken)).find((name) => name.includes("suggest_reply")) ?? "missing",
    );
  });

  test("an own query is a tool only when the app allowlisted it", async () => {
    const names = await toolNames(readToken);
    expect(names.some((n) => n.includes("many"))).toBe(true);
    expect(names.some((n) => n.includes("unlisted"))).toBe(false);
    const { json } = await call(readToken, "crm_query_ticket_unlisted");
    expect(json["error"]?.data.code).toBe("unknown_tool");
  });

  test("a token without a matching scope sees nothing", async () => {
    expect(await toolNames(emptyToken)).toEqual([]);
  });

  test("a hidden tool answers unknown_tool, like one that never existed", async () => {
    const hidden = await call(readToken, "list_suggestion");
    const never = await call(readToken, "no_such_tool");
    expect(hidden.json["error"].data.code).toBe("unknown_tool");
    expect(never.json["error"].data.code).toBe("unknown_tool");
    expect(hidden.json["error"].code).toBe(never.json["error"].code);
    // The admin's token log names the tool a refused call asked for, for the hidden tool only.
    const refused = await selectMany<{ details: { tool?: string } }>(stack.db, accessLogTable, {
      subjectType: "api-token",
      action: "rejected",
    });
    const tools = refused.map((row) => row.details.tool);
    expect(tools).toContain("list_suggestion");
    expect(tools).not.toContain("no_such_tool");
  });

  test("pii: no find tool, no filter, no value", async () => {
    const names = await toolNames(readToken);
    expect(names).not.toContain("find_ticket_by_email");
    expect(names.some((name) => name.includes("contact_email"))).toBe(false);
    await stack.http.writeOk(
      "crm:write:ticket:create",
      { title: "pii row", contactEmail: "a@b.c" },
      actorA,
    );
    const filtered = await call(readToken, "list_ticket", { filters: { contactEmail: "a@b.c" } });
    expect(filtered.json["result"]?.isError).toBe(true);
    const listed = await call(readToken, "list_ticket", {});
    expect(JSON.stringify(listed.json)).not.toContain("a@b.c");
  });

  test("pii: a derived field computed from a personal field is cut, one from plain fields stays", async () => {
    await stack.http.writeOk(
      "crm:write:ticket:create",
      { title: "derive-probe", contactEmail: "someone@derived-leak.example" },
      actorA,
    );
    const direct = await stack.http.queryOk<{ rows: Record<string, unknown>[] }>(
      "crm:query:ticket:list",
      {},
      actorA,
    );
    const probe = direct.rows.find((row) => row["title"] === "derive-probe");
    // Guards the test itself: the derived values exist on the plain query route.
    expect(probe?.["contactDomain"]).toBe("derived-leak.example");
    const listed = await call(readToken, "list_ticket", {});
    const text = JSON.stringify(listed.json);
    expect(text).toContain("derive-probe");
    expect(text).not.toContain("derived-leak.example");
    expect(text).not.toContain("contactDomain");
    expect(text).not.toContain("shownContact");
    expect(text).toContain("shownTitle");
  });

  test("tenant A cannot read tenant B", async () => {
    const response = await call(tokenB, "list_ticket", {});
    expect(JSON.stringify(response.json)).not.toContain("pii row");
    expect(response.json["result"]).toBeDefined();
  });
});

describe("changedSince", () => {
  test("returns the changed row and a new never-changed row, not the untouched old one", async () => {
    const old = await stack.http.writeOk<{ id: string }>(
      "crm:write:ticket:create",
      { title: "old" },
      actorA,
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    const since = new Date().toISOString();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const fresh = await stack.http.writeOk<{ id: string }>(
      "crm:write:ticket:create",
      { title: "fresh" },
      actorA,
    );
    const changing = await stack.http.writeOk<{ id: string }>(
      "crm:write:ticket:create",
      { title: "to-change" },
      actorA,
    );
    const stored = await stack.http.queryOk<{ version: number }>(
      "crm:query:ticket:detail",
      { id: changing.id },
      actorA,
    );
    await stack.http.writeOk(
      "crm:write:ticket:update",
      { id: changing.id, version: stored.version, changes: { status: "closed" } },
      actorA,
    );
    const response = await call(readToken, "list_ticket", { changedSince: since });
    if (!response.json["result"]) throw new Error(JSON.stringify(response.json));
    const listed = resultText(response.json);
    const ids = (listed.rows ?? []).map((row) => row.id);
    expect(ids).toContain(fresh.id);
    expect(ids).toContain(changing.id);
    expect(ids).not.toContain(old.id);
  });
});

describe("incremental reading", () => {
  const LIST = "crm:query:ticket:list";
  type Page = { rows: { id: string; title: string }[]; nextCursor: string | null };

  async function readAll(since: string, limit: number): Promise<string[]> {
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const res = await stack.http.queryOk<Page>(
        LIST,
        { changedSince: since, limit, ...(cursor !== undefined && { cursor }) },
        actorA,
      );
      seen.push(...res.rows.map((row) => row.id));
      if (res.nextCursor === null) return seen;
      cursor = res.nextCursor;
    }
    throw new Error("cursor never ended");
  }

  test("500 changed rows come back over several pages, none lost, an old row just changed included", async () => {
    const old = await stack.http.writeOk<{ id: string }>(
      "crm:write:ticket:create",
      { title: "old-then-changed" },
      actorA,
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    const since = new Date().toISOString();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const created: string[] = [];
    for (let batch = 0; batch < 25; batch++) {
      const made = await Promise.all(
        Array.from({ length: 20 }, (_, i) =>
          stack.http.writeOk<{ id: string }>(
            "crm:write:ticket:create",
            { title: `bulk-${batch}-${i}` },
            actorA,
          ),
        ),
      );
      created.push(...made.map((row) => row.id));
    }
    const stored = await stack.http.queryOk<{ version: number }>(
      "crm:query:ticket:detail",
      { id: old.id },
      actorA,
    );
    await stack.http.writeOk(
      "crm:write:ticket:update",
      { id: old.id, version: stored.version, changes: { status: "closed" } },
      actorA,
    );
    const seen = await readAll(since, 200);
    expect(new Set(seen).size).toBe(seen.length);
    expect(seen).toContain(old.id);
    for (const id of created) expect(seen).toContain(id);
    expect(seen.length).toBe(created.length + 1);
  });

  test("the list tool pages with cursor and nextCursor", async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
    const since = new Date().toISOString();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) {
      ids.push(
        (
          await stack.http.writeOk<{ id: string }>(
            "crm:write:ticket:create",
            { title: `tool-page-${i}` },
            actorA,
          )
        ).id,
      );
    }
    const seen: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 5; page++) {
      const { json } = await call(readToken, "list_ticket", {
        changedSince: since,
        limit: 3,
        ...(cursor !== undefined && { cursor }),
      });
      const body = resultText(json) as { rows: { id: string }[]; nextCursor: string | null };
      seen.push(...body.rows.map((row) => row.id));
      if (body.nextCursor === null) break;
      cursor = body.nextCursor;
    }
    expect(seen).toEqual(ids);
  });

  test("a changedSince without an offset, and a limit that is not an integer, are invalid tool calls", async () => {
    for (const args of [
      { changedSince: "2026-12-13T10:00:00" },
      { changedSince: "yesterday" },
      { limit: 2.5 },
      { limit: "3" },
    ]) {
      const { json } = await call(readToken, "list_ticket", args);
      expect(json["result"].isError).toBe(true);
      expect(resultText(json).code).toBe("invalid_tool_call");
    }
  });

  test("changedSince together with sort is refused on both routes", async () => {
    const since = new Date().toISOString();
    const viaQuery = await stack.http.query(LIST, { changedSince: since, sort: "title" }, actorA);
    expect(viaQuery.status).toBe(400);
    const { json } = await call(readToken, "list_ticket", { changedSince: since, sort: "title" });
    expect(json["result"].isError).toBe(true);
    expect(resultText(json).code).toBe("invalid_tool_call");
  });

  test("an invalid changedSince is a 400 on the query route too", async () => {
    const res = await stack.http.query(LIST, { changedSince: "2026-12-13T10:00:00" }, actorA);
    expect(res.status).toBe(400);
  });
});

describe("row count of own queries", () => {
  test("rows at any depth are counted, a result over the reservation and the rest of the budget is a tool error", async () => {
    const audit = createTokenAudit({
      db: stack.unscopedDb,
      redis: stack.redis.redis,
      meter: stack.observability.meter,
    });
    const { token, id, actor } = await mintWithId("rows@a.test");
    const name = (await toolNames(token)).find((n) => n.includes("many")) ?? "";
    // 9,790 of 10,000 used: the 200-row reservation fits, 250 returned rows do not.
    await audit.recordTokenAccess({
      tenantId: TENANT_A,
      userId: actor.id,
      tokenId: id,
      action: "earlier",
      argKeys: [],
      rowCount: 9_790,
      durationMs: 1,
      outcome: "ok",
    });
    const refused = await call(token, name, { first: 250 });
    expect(refused.json["result"].isError).toBe(true);
    expect(resultText(refused.json).code).toBe("budget_exceeded");
    expect(refused.json["result"].content[0]?.text).not.toContain("[0,1,2");
    const fits = await call(token, name, { first: 150 });
    expect(fits.json["result"].isError).toBe(false);
    const logged = await selectMany<{ details: { rowCount?: number } }>(stack.db, accessLogTable, {
      subjectId: id,
      action: "crm:query:ticket:many",
    });
    expect(logged.map((row) => row.details.rowCount).sort()).toEqual([0, 150]);
  });

  test("a write that committed is never turned into an error by the budget, and answers only id and version", async () => {
    const { userId } = await helpersA.seedUser("write-budget@a.test", "pw");
    const actor: SessionUser = {
      id: userId,
      tenantId: TENANT_A,
      roles: ["User"],
      signedInAt: Math.floor(Date.now() / 1000),
    };
    const minted = await stack.http.writeOk<{ token: string; id: string }>(
      PatHandlers.create,
      { name: "t", scopes: ["suggest:write", "tickets:read"], kind: "mcp" },
      actor,
    );
    const audit = createTokenAudit({
      db: stack.unscopedDb,
      redis: stack.redis.redis,
      meter: stack.observability.meter,
    });
    // One row of the 10,000 left: the write's single reserved row fits, its five tags would not.
    await audit.recordTokenAccess({
      tenantId: TENANT_A,
      userId,
      tokenId: minted.id,
      action: "earlier",
      argKeys: [],
      rowCount: 9_999,
      durationMs: 1,
      outcome: "ok",
    });
    const name = (await toolNames(minted.token)).find((n) => n.includes("suggest_tags")) ?? "";
    const { json } = await call(minted.token, name, {});
    expect(json["result"].isError).toBe(false);
    const answer = JSON.parse(json["result"].content[0]?.text ?? "");
    expect(Object.keys(answer).sort()).toEqual(["id", "version"]);
    const logged = await selectMany<{ details: { outcome?: string } }>(stack.db, accessLogTable, {
      subjectId: minted.id,
      action: "crm:write:suggestion:suggest-tags",
    });
    expect(logged.map((row) => row.details.outcome)).toEqual(["ok"]);
  });

  test("with room left in the budget a result over the reservation is returned and counted in full", async () => {
    const { token, id } = await mintWithId("rows2@a.test");
    const name = (await toolNames(token)).find((n) => n.includes("many")) ?? "";
    const { json } = await call(token, name, { first: 250 });
    expect(json["result"].isError).toBe(false);
    const logged = await selectMany<{ details: { rowCount?: number } }>(stack.db, accessLogTable, {
      subjectId: id,
    });
    expect(logged[0]?.details.rowCount).toBe(250);
  });
});

describe("protocol", () => {
  test("a batch is -32600", async () => {
    const res = await post(readToken, [{ jsonrpc: "2.0", id: 1, method: "ping" }]);
    expect(res.status).toBe(400);
    expect(((await res.json()) as RpcJson)["error"].code).toBe(-32600);
  });

  test("protocol version: unknown in initialize negotiates, unknown header 400, missing header ok", async () => {
    const negotiated = await rpc(readToken, {
      ...initialize,
      params: { ...(initialize.params as object), protocolVersion: "1999-01-01" },
    });
    expect(negotiated.status).toBe(200);
    expect(typeof negotiated.json["result"].protocolVersion).toBe("string");
    const bad = await post(
      readToken,
      { jsonrpc: "2.0", id: 1, method: "ping" },
      { "mcp-protocol-version": "1999-01-01" },
    );
    expect(bad.status).toBe(400);
    const missing = await post(readToken, { jsonrpc: "2.0", id: 1, method: "ping" });
    expect(missing.status).toBe(200);
  });

  test("GET is 405", async () => {
    const res = await stack.app.request("/api/mcp", {
      headers: { authorization: `Bearer ${readToken}` },
    });
    expect(res.status).toBe(405);
  });

  test("a foreign Origin is 403, a missing Origin passes", async () => {
    const foreign = await post(
      readToken,
      { jsonrpc: "2.0", id: 1, method: "ping" },
      { origin: "https://evil.example" },
    );
    expect(foreign.status).toBe(403);
    const allowed = await post(
      readToken,
      { jsonrpc: "2.0", id: 1, method: "ping" },
      { origin: "https://app.example.com" },
    );
    expect(allowed.status).toBe(200);
    const none = await post(readToken, { jsonrpc: "2.0", id: 1, method: "ping" });
    expect(none.status).toBe(200);
  });

  test("unknown method is -32601", async () => {
    const { json } = await rpc(readToken, { jsonrpc: "2.0", id: 1, method: "nope" });
    expect(json["error"].code).toBe(-32601);
  });

  test("resources/read returns a manifest without pii fields", async () => {
    const { json } = await rpc(readToken, {
      jsonrpc: "2.0",
      id: 1,
      method: "resources/read",
      params: { uri: "kumiko://manifest" },
    });
    const text = json["result"].contents[0]?.text ?? "";
    expect(text).toContain("ticket");
    expect(text).not.toContain("contactEmail");
  });

  test("an Accept-Language the app has no translation for gives the default-locale manifest", async () => {
    const read = async (headers: Record<string, string>) => {
      const { json } = await rpc(
        readToken,
        { jsonrpc: "2.0", id: 1, method: "resources/read", params: { uri: "kumiko://manifest" } },
        headers,
      );
      return json["result"].contents[0]?.text ?? "";
    };
    const fallback = await read({});
    expect(await read({ "accept-language": "xx-YY" })).toBe(fallback);
    expect(await read({ "accept-language": "zz" })).toBe(fallback);
  });
});

describe("token kinds", () => {
  test("an MCP token is refused on /api/query and /api/write", async () => {
    for (const [path, body] of [
      ["/api/query", { type: "crm:query:ticket:list", payload: {} }],
      ["/api/write", { type: "crm:write:ticket:create", payload: { title: "x" } }],
    ] as const) {
      const res = await stack.app.request(path, {
        method: "POST",
        headers: { authorization: `Bearer ${readToken}`, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(403);
    }
    expect(rejected).toContain("pat_mcp_only");
  });

  test("an MCP token can neither mint nor revoke tokens, over HTTP or as a tool", async () => {
    for (const [type, payload] of [
      ["personal-access-tokens:write:create", { name: "x" }],
      ["personal-access-tokens:write:revoke", { id: "00000000-0000-4000-8000-000000000000" }],
      ["personal-access-tokens:write:admin-revoke-all", {}],
    ] as const) {
      const res = await stack.app.request("/api/write", {
        method: "POST",
        headers: { authorization: `Bearer ${readToken}`, "content-type": "application/json" },
        body: JSON.stringify({ type, payload }),
      });
      expect(res.status).toBe(403);
    }
    const { json } = await rpc(readToken, { jsonrpc: "2.0", id: 1, method: "tools/list" });
    const names: string[] = (json["result"].tools as Array<{ name: string }>).map((t) => t.name);
    expect(names.filter((name) => /token|revoke/i.test(name))).toEqual([]);
  });

  test("a browser session without a token is refused with 403, not 401", async () => {
    const jwt = await stack.jwt.sign({
      id: "00000000-0000-4000-8000-0000000000aa",
      tenantId: TENANT_A,
      roles: ["User"],
      signedInAt: Math.floor(Date.now() / 1000),
    });
    const res = await post(jwt, { jsonrpc: "2.0", id: 1, method: "ping" });
    expect(res.status).toBe(403);
  });

  test("an API token is refused on /api/mcp", async () => {
    const res = await post(apiToken, { jsonrpc: "2.0", id: 1, method: "ping" });
    expect(res.status).toBe(403);
    expect(rejected).toContain("pat_not_mcp");
  });
});

describe("writes", () => {
  test("two writes with the same JSON-RPC id both run; the same Idempotency-Key runs once", async () => {
    const before = await stack.http.queryOk<{ rows: unknown[] }>(
      "crm:query:suggestion:list",
      {},
      actorA,
    );
    const name = (await toolNames(suggestToken)).find((n) => n.includes("suggest_reply")) ?? "";
    expect((await call(suggestToken, name, { text: "one" })).status).toBe(200);
    expect((await call(suggestToken, name, { text: "two" })).status).toBe(200);
    const keyed = { "idempotency-key": "same-key-1" };
    await call(suggestToken, name, { text: "three" }, keyed);
    await call(suggestToken, name, { text: "three" }, keyed);
    const after = await stack.http.queryOk<{ rows: unknown[] }>(
      "crm:query:suggestion:list",
      {},
      actorA,
    );
    expect(after.rows.length - before.rows.length).toBe(3);
  });

  test("a reused Idempotency-Key with other arguments runs the new call, only an identical retry is skipped", async () => {
    const list = async () =>
      (await stack.http.queryOk<{ rows: unknown[] }>("crm:query:suggestion:list", {}, actorA)).rows;
    const before = (await list()).length;
    const name = (await toolNames(suggestToken)).find((n) => n.includes("suggest_reply")) ?? "";
    const keyed = { "idempotency-key": "reused-key-1" };
    await call(suggestToken, name, { text: "first" }, keyed);
    await call(suggestToken, name, { text: "second" }, keyed);
    await call(suggestToken, name, { text: "second" }, keyed);
    expect((await list()).length - before).toBe(2);
  });
});

describe("event metadata", () => {
  test("an MCP write records channel mcp and the patId of its token", async () => {
    const name = (await toolNames(suggestToken)).find((n) => n.includes("suggest_reply")) ?? "";
    expect((await call(suggestToken, name, { text: "channel-probe" })).status).toBe(200);
    const tokenRow = await fetchOne<{ id: string }>(stack.db, apiTokenTable, {
      tokenHash: hashPatToken(suggestToken),
    });
    const events = await selectMany(stack.db, eventsTable, { aggregateType: "suggestion" });
    const probe = events.find((event) =>
      JSON.stringify(event["payload"]).includes("channel-probe"),
    );
    const metadata = probe?.["metadata"];
    expect(metadata).toMatchObject({ channel: "mcp", patId: tokenRow?.id });
    expect(tokenRow?.id).toBeDefined();
  });
});

describe("limits", () => {
  test("a slow call hits the deadline", async () => {
    const name = (await toolNames(readToken)).find((n) => n.includes("slow")) ?? "";
    const { json } = await call(readToken, name);
    expect(json["error"].data.code).toBe("timeout");
  });

  test("a write over the deadline says the outcome is unknown; a retry with the same key adds no second event", async () => {
    const name = (await toolNames(suggestToken)).find((n) => n.includes("slow_suggest")) ?? "";
    const suggestions = async () =>
      (
        await stack.http.queryOk<{ rows: { text: string }[] }>(
          "crm:query:suggestion:list",
          {},
          actorA,
        )
      ).rows;

    const keyless = await call(suggestToken, name, { text: "slow-keyless" });
    expect(keyless.json["error"].data.code).toBe("timeout");
    expect(keyless.json["error"].message).toContain("outcome is unknown");

    const keyed = { "idempotency-key": "slow-key-1" };
    const first = await call(suggestToken, name, { text: "slow-keyed" }, keyed);
    expect(first.json["error"].data.code).toBe("timeout");
    expect(first.json["error"].message).not.toContain("outcome is unknown");

    slowWriteGate.open();
    const retry = await call(suggestToken, name, { text: "slow-keyed" }, keyed);
    expect(retry.status).toBe(200);
    expect((await suggestions()).filter((row) => row.text === "slow-keyed")).toHaveLength(1);
  });

  test("an oversized result is result_too_large with a hint", async () => {
    const name = (await toolNames(readToken)).find((n) => n.includes("big")) ?? "";
    const { json } = await call(readToken, name);
    expect(json["result"].isError).toBe(true);
    expect(resultText(json).code).toBe("result_too_large");
  });
});

describe("feature switch", () => {
  test("a tenant without mcp-server gets 403 feature_disabled", async () => {
    const res = await post(offToken, { jsonrpc: "2.0", id: 1, method: "ping" });
    expect(res.status).toBe(403);
    expect(((await res.json()) as RpcJson)["error"].data.code).toBe("feature_disabled");
  });

  test("a tenant without audit gets 403 feature_disabled, MCP never runs without its log", async () => {
    const res = await post(noAuditToken, { jsonrpc: "2.0", id: 1, method: "ping" });
    expect(res.status).toBe(403);
    expect(((await res.json()) as RpcJson)["error"].data.code).toBe("feature_disabled");
  });
});

describe("rate limit", () => {
  test("the 121st call in a minute is 429 and reaches the rejection hook", async () => {
    const { token } = await mint(helpersA, TENANT_A, "rate@a.test", ["tickets:read"]);
    let last = 200;
    for (let index = 0; index < 121; index += 1) {
      last = (await post(token, { jsonrpc: "2.0", id: index, method: "ping" })).status;
    }
    expect(last).toBe(429);
    expect(rejected).toContain("rate_limit");
  });
});

describe("access log", () => {
  test("a call with a revoked or expired token is refused and shows in the token log with its reason, once a minute", async () => {
    const revoked = await mintWithId("revoked@a.test");
    const expired = await mintWithId("expired@a.test");
    await stack.http.writeOk(PatHandlers.revoke, { id: revoked.id }, revoked.actor);
    await updateMany(
      stack.db,
      apiTokenTable,
      { expiresAt: Temporal.Now.instant().subtract({ hours: 1 }) },
      { id: expired.id },
    );
    for (const [label, token] of [
      ["revoked", revoked.token],
      ["revoked again", revoked.token],
      ["expired", expired.token],
    ] as const) {
      const res = await post(token, { jsonrpc: "2.0", id: 1, method: "ping" });
      expect([label, res.status]).toEqual([label, 401]);
    }
    const reasonsOf = async (tokenId: string) =>
      (
        await selectMany<{ details: { reason?: string } }>(stack.db, accessLogTable, {
          subjectId: tokenId,
          action: "rejected",
        })
      ).map((row) => row.details.reason);
    expect(await reasonsOf(revoked.id)).toEqual(["revoked"]);
    expect(await reasonsOf(expired.id)).toEqual(["expired"]);
  });

  test("overlong tool names and argument keys end cleanly", async () => {
    const longName = "x".repeat(500);
    expect((await call(readToken, longName)).json["error"].data.code).toBe("unknown_tool");
    const longKey = "k".repeat(500);
    const res = await call(readToken, "list_ticket", { [longKey]: 1 });
    expect(res.status).toBe(200);
  });
});

describe("token audit under parallel calls", () => {
  const newAudit = () =>
    createTokenAudit({
      db: stack.unscopedDb,
      redis: stack.redis.redis,
      meter: stack.observability.meter,
    });

  test("parallel reservations on a counter that has to be seeded from the access log never exceed the budget", async () => {
    const audit = newAudit();
    const userId = crypto.randomUUID();
    await audit.recordTokenAccess({
      tenantId: TENANT_A,
      userId,
      tokenId: crypto.randomUUID(),
      action: "earlier",
      argKeys: [],
      rowCount: 9_790,
      durationMs: 1,
      outcome: "ok",
    });
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        audit.checkTokenRowBudget({ tenantId: TENANT_A, userId, reserveRows: 100 }),
      ),
    );
    // 9,790 used of 10,000: two reservations of 100 fit, the others are refused.
    expect(results.filter((result) => result.ok)).toHaveLength(2);
  });

  test("a counter that expires right before the reservation is still seeded from the access log", async () => {
    // `exists` claims the key is there, as if it expired only after the check.
    const staleExists = new Proxy(stack.redis.redis, {
      get: (target, prop) =>
        prop === "exists" ? async () => 1 : Reflect.get(target, prop, target),
    });
    const audit = createTokenAudit({
      db: stack.unscopedDb,
      redis: staleExists,
      meter: stack.observability.meter,
    });
    const userId = crypto.randomUUID();
    await audit.recordTokenAccess({
      tenantId: TENANT_A,
      userId,
      tokenId: crypto.randomUUID(),
      action: "earlier",
      argKeys: [],
      rowCount: 9_950,
      durationMs: 1,
      outcome: "ok",
    });
    const refused = await audit.checkTokenRowBudget({
      tenantId: TENANT_A,
      userId,
      reserveRows: 100,
    });
    expect(refused.ok).toBe(false);
  });

  test("a PAT used on the wrong route or of the wrong kind is logged with its own reason", async () => {
    const audit = newAudit();
    const userId = crypto.randomUUID();
    const tokenId = crypto.randomUUID();
    for (const reason of ["pat_mcp_only", "pat_not_mcp"] as const) {
      await audit.logPatRejection({
        user: { id: userId, tenantId: TENANT_A, pat: { tokenId } },
        reason,
      });
    }
    const logged = await selectMany<{ details: { reason?: string } }>(stack.db, accessLogTable, {
      subjectId: tokenId,
    });
    expect(logged.map((row) => row.details.reason).sort()).toEqual(["wrong_kind", "wrong_route"]);
  });
});

describe("tool hints and discovery off", () => {
  test("every tool has a title and an explicit destructive hint; write tools are destructive, read tools read-only", async () => {
    const { json } = await rpc(suggestToken, { jsonrpc: "2.0", id: 2, method: "tools/list" });
    const tools = json["result"].tools as {
      name: string;
      title?: string;
      annotations: { title?: string; readOnlyHint: boolean; destructiveHint?: boolean };
    }[];
    expect(tools.length).toBeGreaterThan(0);
    for (const tool of tools) expect([tool.name, typeof tool.title]).toEqual([tool.name, "string"]);
    for (const tool of tools)
      expect([tool.name, tool.annotations.destructiveHint]).toEqual([
        tool.name,
        !tool.annotations.readOnlyHint,
      ]);
    const write = tools.find((tool) => tool.name.includes("suggest_reply"));
    expect(write?.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    const read = tools.find((tool) => tool.name === "list_ticket");
    expect(read?.annotations.readOnlyHint).toBe(true);
    expect(read?.annotations.title).toMatch(/\S/);
    expect(read?.annotations.destructiveHint).toBe(false);
  });

  test("without the oauth option a 401 has no WWW-Authenticate and no metadata is served", async () => {
    const res = await post("kmcp_unknown", { jsonrpc: "2.0", id: 1, method: "ping" });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBeNull();
    const doc = await stack.app.request("/.well-known/oauth-protected-resource/api/mcp");
    expect(doc.status).toBe(404);
  });
});
