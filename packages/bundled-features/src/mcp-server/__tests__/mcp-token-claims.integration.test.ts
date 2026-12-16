// A token reads what its owner sees in the UI: the auth claims an ownership rule depends on are
// resolved live on every token request, over the real HTTP stack (/api/query and /api/mcp).
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { createInMemoryLoginRateLimiter } from "@cosmicdrift/kumiko-framework/api";
import {
  createEntity,
  createTextField,
  defineFeature,
  from,
  type SessionUser,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { createTestEnvelopeCipher } from "@cosmicdrift/kumiko-testing/helpers";
import {
  setupTestStack,
  type TestStack,
  unsafeCreateEntityTable,
  unsafePushTables,
} from "@cosmicdrift/kumiko-testing/stack";
import * as z from "zod";
import { createAgentToolsFeature } from "../../agent-tools/index.ts";
import { accessLogTable } from "../../audit/access-log.ts";
import { createAuditFeature } from "../../audit/feature.ts";
import { createAuthEmailPasswordFeature } from "../../auth-email-password/feature.ts";
import { AuthHandlers } from "../../auth-email-password/web/constants.ts";
import { createAuthFoundationFeature, resolveTokenVerifier } from "../../auth-foundation/index.ts";
import { createConfigFeature } from "../../config/index.ts";
import { createConfigResolver } from "../../config/resolver.ts";
import { configValuesTable } from "../../config/table.ts";
import { createPersonalAccessTokensFeature } from "../../personal-access-tokens/feature.ts";
import { apiTokenEntity } from "../../personal-access-tokens/schema/api-token.ts";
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

const TENANT: TenantId = testTenantId(51);
const GROUP_NORTH = "north";
const GROUP_SOUTH = "south";

const parcelEntity = createEntity({
  name: "parcel",
  table: "mcp_claims_parcels",
  fields: {
    groupId: createTextField({ personal: false, reason: "test_fixture", required: true }),
    title: createTextField({ personal: false, reason: "test_fixture", required: true }),
  },
  access: {
    read: { Admin: "all", User: from("claim:groups:groupId") },
    write: { Admin: "all" },
  },
});

// Group membership lives outside the token, so changing it must show on the very next token call.
const groupOfUser = new Map<string, string>();

// The lookup lives in a system-scope feature, like an app that keeps the assignment behind its own
// handler: a hook running under the token marker could not reach it. The token's scopes name only
// the parcels, so a hit proves the hook answers for the owner and not for the token. The implicit
// system-scope rate limit does not apply to a token request's own claim lookups; the stack here has
// no limiter, that is covered by rate-limit-default.integration.test.ts.
const groupLookupFeature = defineFeature("group-lookup", (r) => {
  r.systemScope();
  r.queryHandler({
    name: "group-of",
    schema: z.object({}),
    agent: { expose: false },
    access: { roles: ["Admin", "User"] },
    handler: async (query) => ({ groupId: groupOfUser.get(query.user.id) ?? null }),
  });
});

// Counts hook runs and can make the lookup fail, to prove when a request resolves claims and what
// a failing hook does to it.
const hook = { calls: 0, failing: false };
const TOKEN_LIMIT = 6;

const groupsFeature = defineFeature("groups", (r) => {
  r.claimKey({ name: "groupId", type: "string" });
  r.authClaims(async (user, ctx) => {
    hook.calls++;
    if (hook.failing) throw new Error("assignment store unreadable");
    const found = (await ctx.queryAs(user, "group-lookup:query:group-of", {})) as {
      groupId: string | null;
    };
    return found.groupId === null ? {} : { groupId: found.groupId };
  });
  r.crud(parcelEntity, {
    write: { access: { roles: ["Admin"] } },
    read: { access: { roles: ["Admin", "User"] } },
  });
});

const FEATURE_NAMES: ReadonlySet<string> = new Set([
  "config",
  "user",
  "tenant",
  "auth-email-password",
  "sessions",
  "personal-access-tokens",
  "auth-foundation",
  "agent-tools",
  "audit",
  "groups",
  "group-lookup",
  "mcp-server",
]);

const SCOPES = {
  parcels: { label: "Parcels", read: ["groups:query:parcel:*"] },
};

let stack: TestStack;
let helpers: ReturnType<typeof makeSessionHelpers>;
const admin: SessionUser = { ...TestUsers.admin, tenantId: TENANT };

// An MCP token only works on /api/mcp, an api token on /api/query: one person holds both.
type Person = { readonly actor: SessionUser; readonly apiToken: string; readonly mcpToken: string };

async function newPerson(email: string, groupId: string | undefined): Promise<Person> {
  const { userId } = await helpers.seedUser(email, "pw");
  if (groupId !== undefined) groupOfUser.set(userId, groupId);
  const actor: SessionUser = { id: userId, tenantId: TENANT, roles: ["User"] };
  const mintToken = async (kind: "api" | "mcp"): Promise<string> =>
    (
      await stack.http.writeOk<{ token: string }>(
        PatHandlers.create,
        { name: kind, scopes: ["parcels:read"], kind },
        { ...actor, signedInAt: Math.floor(Date.now() / 1000) },
      )
    ).token;
  return { actor, apiToken: await mintToken("api"), mcpToken: await mintToken("mcp") };
}

function sessionView(actor: SessionUser, groupId: string | undefined): SessionUser {
  return groupId === undefined ? actor : { ...actor, claims: { "groups:groupId": groupId } };
}

async function titlesViaSession(actor: SessionUser, groupId: string | undefined) {
  const res = await stack.http.queryOk<{ rows: { title: string }[] }>(
    "groups:query:parcel:list",
    {},
    sessionView(actor, groupId),
  );
  return res.rows.map((row) => row.title).sort();
}

async function titlesViaQuery(token: string): Promise<string[]> {
  const res = await helpers.authedPost("/api/query", token, {
    type: "groups:query:parcel:list",
    payload: {},
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { data: { rows: { title: string }[] } };
  return body.data.rows.map((row) => row.title).sort();
}

function listParcelsViaMcp(token: string): Promise<Response> {
  return Promise.resolve(
    stack.app.request("/api/mcp", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "list_parcel", arguments: {} },
      }),
    }),
  );
}

async function titlesViaMcp(token: string): Promise<string[]> {
  const res = await listParcelsViaMcp(token);
  expect(res.status).toBe(200);
  const json = (await res.json()) as { result: { isError?: boolean; content: { text: string }[] } };
  expect(json.result.isError).toBeFalsy();
  const parsed = JSON.parse(json.result.content[0]?.text ?? "{}") as { rows: { title: string }[] };
  return parsed.rows.map((row) => row.title).sort();
}

beforeAll(async () => {
  const encryption = createTestEnvelopeCipher(randomBytes(32).toString("base64"));
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createAuthEmailPasswordFeature(),
      createSessionsFeature(),
      createPersonalAccessTokensFeature({ kinds: ["api", "mcp"], scopes: SCOPES }),
      createAuthFoundationFeature(),
      createAgentToolsFeature(),
      createAuditFeature(),
      groupsFeature,
      groupLookupFeature,
      createMcpServerFeature({ originAllowlist: ["https://app.example.com"] }),
    ],
    extraContext: {
      configResolver: createConfigResolver({ cipher: encryption }),
      configEncryption: encryption,
    },
    authConfig: {
      membershipQuery: "tenant:query:memberships",
      loginHandler: AuthHandlers.login,
      tokenVerifier: (raw: string) =>
        resolveTokenVerifier(
          {
            db: stack.db,
            redis: stack.redis.redis,
            registry: stack.registry,
            effectiveFeatures: () => FEATURE_NAMES,
          },
          raw,
        ),
      patRateLimiter: createInMemoryLoginRateLimiter(TOKEN_LIMIT, 60_000),
    },
  });
  for (const entity of [
    userEntity,
    tenantEntity,
    userSessionEntity,
    apiTokenEntity,
    parcelEntity,
  ]) {
    await unsafeCreateEntityTable(stack.db, entity);
  }
  await unsafePushTables(stack.db, { configValuesTable, tenantMembershipsTable, accessLogTable });
  helpers = makeSessionHelpers(stack, TENANT);

  for (const [groupId, title] of [
    [GROUP_NORTH, "north-1"],
    [GROUP_NORTH, "north-2"],
    [GROUP_SOUTH, "south-1"],
  ] as const) {
    await stack.http.writeOk("groups:write:parcel:create", { groupId, title }, admin);
  }
});

afterAll(async () => {
  await stack.cleanup();
});

describe("token reads the rows its owner sees", () => {
  test("a token returns only the rows of the owner's group, over /api/query and /api/mcp", async () => {
    const person = await newPerson("north@claims.test", GROUP_NORTH);
    expect(await titlesViaSession(person.actor, GROUP_NORTH)).toEqual(["north-1", "north-2"]);
    expect(await titlesViaQuery(person.apiToken)).toEqual(["north-1", "north-2"]);
    expect(await titlesViaMcp(person.mcpToken)).toEqual(["north-1", "north-2"]);
  });

  test("each token request runs the claim hooks exactly once, also for an owner without a group", async () => {
    const north = await newPerson("once-north@claims.test", GROUP_NORTH);
    const nobody = await newPerson("once-none@claims.test", undefined);
    for (const person of [north, nobody]) {
      let before = hook.calls;
      await titlesViaQuery(person.apiToken);
      expect(hook.calls).toBe(before + 1);
      before = hook.calls;
      await titlesViaMcp(person.mcpToken);
      expect(hook.calls).toBe(before + 1);
    }
  });

  test("the same token shows the new group right after the owner changes group", async () => {
    const person = await newPerson("mover@claims.test", GROUP_NORTH);
    expect(await titlesViaQuery(person.apiToken)).toEqual(["north-1", "north-2"]);

    groupOfUser.set(person.actor.id, GROUP_SOUTH);
    expect(await titlesViaQuery(person.apiToken)).toEqual(["south-1"]);
    expect(await titlesViaMcp(person.mcpToken)).toEqual(["south-1"]);

    groupOfUser.delete(person.actor.id);
    expect(await titlesViaQuery(person.apiToken)).toEqual([]);
  });

  test("an owner without a group sees the same through a token as through a session", async () => {
    const person = await newPerson("nogroup@claims.test", undefined);
    const viaSession = await titlesViaSession(person.actor, undefined);
    expect(viaSession).toEqual([]);
    expect(await titlesViaQuery(person.apiToken)).toEqual(viaSession);
    expect(await titlesViaMcp(person.mcpToken)).toEqual(viaSession);
  });

  test("a token never reaches a system-scope handler directly, only the claim lookup does", async () => {
    const person = await newPerson("direct@claims.test", GROUP_NORTH);
    const res = await helpers.authedPost("/api/query", person.apiToken, {
      type: "group-lookup:query:group-of",
      payload: {},
    });
    expect(res.status).toBe(403);
    expect(await titlesViaQuery(person.apiToken)).toEqual(["north-1", "north-2"]);
  });

  test("an MCP token on /api/query answers 403 and costs no hook run", async () => {
    const person = await newPerson("scoped@claims.test", GROUP_NORTH);
    const before = hook.calls;
    const res = await helpers.authedPost("/api/query", person.mcpToken, {
      type: "groups:query:parcel:list",
      payload: {},
    });
    expect(res.status).toBe(403);
    expect(hook.calls).toBe(before);
  });

  test("a token over its rate limit answers 429 and costs no hook run", async () => {
    const person = await newPerson("limited@claims.test", GROUP_NORTH);
    for (let i = 0; i < TOKEN_LIMIT; i++) {
      expect(await titlesViaQuery(person.apiToken)).toEqual(["north-1", "north-2"]);
    }
    const before = hook.calls;
    const res = await helpers.authedPost("/api/query", person.apiToken, {
      type: "groups:query:parcel:list",
      payload: {},
    });
    expect(res.status).toBe(429);
    expect(hook.calls).toBe(before);
  });

  test("an unreadable assignment is an error for a token, never an empty list; login still works", async () => {
    const person = await newPerson("unreadable@claims.test", GROUP_NORTH);
    hook.failing = true;
    try {
      const query = await helpers.authedPost("/api/query", person.apiToken, {
        type: "groups:query:parcel:list",
        payload: {},
      });
      expect(query.status).toBe(503);
      const queryBody = JSON.stringify(await query.json());
      expect(queryBody).toContain("claims_unavailable");
      expect(queryBody).not.toContain("assignment store unreadable");

      const mcp = await listParcelsViaMcp(person.mcpToken);
      expect(mcp.status).toBe(503);
      expect(JSON.stringify(await mcp.json())).not.toContain("assignment store unreadable");

      const login = await stack.http.raw("POST", "/api/auth/login", {
        email: "unreadable@claims.test",
        password: "pw",
      });
      expect(login.status).toBe(200);
      expect(((await login.json()) as { token: string }).token.length).toBeGreaterThan(0);
    } finally {
      hook.failing = false;
    }
    expect(await titlesViaQuery(person.apiToken)).toEqual(["north-1", "north-2"]);
  });
});
