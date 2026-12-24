// A token reads what its owner sees in the UI: the auth claims an ownership rule depends on are
// resolved live on every token request, over the real HTTP stack (/api/query and /api/mcp).
import { beforeAll, describe, expect, test } from "bun:test";
import { createInMemoryLoginRateLimiter } from "@cosmicdrift/kumiko-framework/api";
import {
  createEntity,
  createTextField,
  defineFeature,
  from,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { outcomeOf, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { PASSWORD, postAnonymously, storedAccount } from "../../__tests__/account-stage.ts";
import { mcpApp, mcpClient } from "./mcp-stage.ts";

const TENANT: TenantId = crypto.randomUUID();
const TOKEN_LIMIT = 6;
const NORTH = ["north-1", "north-2"];
const SOUTH = ["south-1"];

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
// no limiter, that is covered by rate-limit-charging.integration.test.ts.
const groupLookup = defineFeature("group-lookup", (r) => {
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

const groups = defineFeature("groups", (r) => {
  r.claimKey({ name: "groupId", type: "string" });
  r.authClaims(async (user, ctx) => {
    hook.calls++;
    if (hook.failing) throw new Error("assignment store unreadable");
    const found = await ctx.queryAs(user, "group-lookup:query:group-of", {});
    const { groupId } = z.object({ groupId: z.string().nullable() }).parse(found);
    return groupId === null ? {} : { groupId };
  });
  r.crud(parcelEntity, {
    write: { access: { roles: ["Admin"] } },
    read: { access: { roles: ["Admin", "User"] } },
  });
});

const stack = setupTestStackForSuite(() =>
  mcpApp(() => stack, {
    features: [groups, groupLookup],
    scopes: { parcels: { label: "Parcels", read: ["groups:query:parcel:*"] } },
    authConfig: { patRateLimiter: createInMemoryLoginRateLimiter(TOKEN_LIMIT, 60_000) },
  }),
);
const { call, mint, post } = mcpClient(stack);

beforeAll(async () => {
  const admin = { ...TestUsers.admin, tenantId: TENANT };
  for (const title of [...NORTH, ...SOUTH]) {
    const [groupId] = title.split("-");
    await stack.http.writeOk("groups:write:parcel:create", { groupId, title }, admin);
  }
});

const PARCELS = { type: "groups:query:parcel:list", payload: {} };
type Parcels = { readonly rows?: { readonly title: string }[] };
const titlesOf = ({ rows }: Parcels) => rows?.map(({ title }) => title).sort();

/** Someone with an api token for /api/query and an MCP token for /api/mcp. */
async function personIn(groupId?: string) {
  const account = await storedAccount(stack, { tenants: [TENANT] });
  if (groupId !== undefined) groupOfUser.set(account.id, groupId);
  const signedIn = { ...account, signedInAt: Math.floor(Date.now() / 1000) };
  const api = await mint(signedIn, ["parcels:read"], "api");
  const mcp = await mint(signedIn, ["parcels:read"]);
  const query = (token = api.token, request: object = PARCELS) =>
    post("/api/query", token, request);
  return {
    account,
    apiToken: api.token,
    mcpToken: mcp.token,
    query,
    async viaSession() {
      const claims = groupId === undefined ? undefined : { "groups:groupId": groupId };
      const user = { ...account, claims };
      return titlesOf(await stack.http.queryOk<Parcels>(PARCELS.type, {}, user));
    },
    async viaQuery() {
      const answer = await query();
      expect(answer.status).toBe(200);
      const { data }: { data: Parcels } = await answer.json();
      return titlesOf(data);
    },
    async viaMcp() {
      const { status, isError, data } = await call(mcp.token, "list_parcel");
      expect([status, isError]).toStrictEqual([200, false]);
      return titlesOf(data);
    },
  };
}

describe("a token reads the rows its owner sees", () => {
  test.each([
    ["in a group", "north", NORTH],
    ["without a group", undefined, []],
  ])("%s: as over the session, with exactly one hook run a request", async (_who, group, rows) => {
    const person = await personIn(group);
    expect(await person.viaSession()).toEqual(rows);
    const before = hook.calls;
    expect(await person.viaQuery()).toEqual(rows);
    expect(hook.calls).toBe(before + 1);
    expect(await person.viaMcp()).toEqual(rows);
    expect(hook.calls).toBe(before + 2);
  });

  test("right after the owner changed or left the group", async () => {
    const person = await personIn("north");
    expect(await person.viaQuery()).toEqual(NORTH);
    groupOfUser.set(person.account.id, "south");
    expect(await person.viaQuery()).toEqual(SOUTH);
    expect(await person.viaMcp()).toEqual(SOUTH);
    groupOfUser.delete(person.account.id);
    expect(await person.viaQuery()).toEqual([]);
  });
});

describe("a refused token request", () => {
  test("never reaches the system-scope handler, only the claim lookup does", async () => {
    const person = await personIn("north");
    const lookup = { type: "group-lookup:query:group-of", payload: {} };
    expect((await person.query(person.apiToken, lookup)).status).toBe(403);
    expect(await person.viaQuery()).toEqual(NORTH);
  });

  test("costs no hook run: an MCP token on /api/query, an api token over its limit", async () => {
    const person = await personIn("north");
    for (let calls = 0; calls < TOKEN_LIMIT; calls++) {
      expect(await person.viaQuery()).toEqual(NORTH);
    }
    const before = hook.calls;
    expect((await person.query()).status).toBe(429);
    expect((await person.query(person.mcpToken)).status).toBe(403);
    expect(hook.calls).toBe(before);
  });

  test("an unreadable assignment is an error, never an empty list; login still works", async () => {
    const person = await personIn("north");
    hook.failing = true;
    try {
      const mcpCall = {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "list_parcel", arguments: {} },
      };
      for (const answer of [
        await person.query(),
        await post("/api/mcp", person.mcpToken, mcpCall),
      ]) {
        expect(await answer.clone().text()).not.toContain("assignment store unreadable");
        expect(await outcomeOf(answer)).toBe("503 claims_unavailable");
      }
      const credentials = { email: person.account.email, password: PASSWORD };
      const login = await postAnonymously(stack, "/api/auth/login", credentials);
      expect(login.status).toBe(200);
      expect(await login.json()).toMatchObject({ token: expect.stringMatching(/\S/) });
    } finally {
      hook.failing = false;
    }
    expect(await person.viaQuery()).toEqual(NORTH);
  });
});
