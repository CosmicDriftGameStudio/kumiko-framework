// What a token may do and what its owner's admin can read about it afterwards. Row-level security
// is on: the MCP route runs before dispatch, so the audit has to scope its own statements.
import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createMultiSelectField,
  createTextField,
  defineFeature,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  runInRowLevelSecurityScope,
  tenantRowLevelSecurityScope,
} from "@cosmicdrift/kumiko-framework/internal/row-level-security";
import { outcomeOf, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { accessLogTable } from "../../audit/index.ts";
import { PatHandlers } from "../../personal-access-tokens/web/constants.ts";
import { CALLS_PER_MINUTE, mcpApp, mcpClient, ORIGIN, tokenAuditOf } from "./mcp-stage.ts";

const users = { access: { roles: ["User"] } };
const TAGS = ["a", "b", "c", "d", "e"] as const;

const noteEntity = createEntity({
  name: "note",
  table: "mcp_token_notes",
  fields: {
    title: createTextField({ required: true, personal: false, reason: "technical_reference" }),
    tags: createMultiSelectField({ options: TAGS }),
  },
});

const notes = defineFeature("notes", (r) => {
  r.crud(noteEntity, { write: users, read: users });
  // The record read back holds an array: counted as rows, it would not fit a nearly used budget.
  r.writeHandler({
    name: "note:suggest-tags",
    schema: z.object({}),
    handler: async (_event, ctx) =>
      ctx.dispatch.write("notes:write:note:create", { title: "tagged", tags: [...TAGS] }),
    ...users,
    description: "Suggest a tagged note.",
    agent: { risk: "low", effect: "proposal" },
  });
  // Its rows sit in arrays below the top level, more than the 200 a raw query reserves.
  r.queryHandler({
    name: "note:many",
    schema: z.object({ first: z.number().int().min(0).max(300) }),
    handler: async (query) => ({
      groups: { a: Array.from({ length: query.payload.first }, (_value, index) => index) },
    }),
    ...users,
    description: "Returns as many numbers as asked, nested one level down.",
  });
});

const switchedOff = new Map<TenantId, string>();
const stack = setupTestStackForSuite(() =>
  mcpApp(() => stack, {
    rowLevelSecurity: "on",
    features: [notes],
    scopes: {
      notes: {
        label: "Notes",
        read: ["notes:query:note:*"],
        write: ["notes:write:note:suggest-tags"],
      },
    },
    mcp: {
      writeAllowlist: ["notes:write:note:suggest-tags"],
      queryAllowlist: ["notes:query:note:many"],
      originAllowlist: [ORIGIN],
    },
    switchedOff,
  }),
);
const client = mcpClient(stack);
const { accessLog, call, mint, person, ping, post, refusals } = client;
const noteReader = () => client.tokenFor("notes:read", "notes:write");
const refusedAs = (reason: string) => expect.objectContaining({ outcome: "rejected", reason });

describe.each(["mcp-server", "audit"])("where %s is switched off", (feature) => {
  test("no MCP token can be created, not even before the sign-in check; an api token can", async () => {
    const { signedInAt: _signedInAt, ...owner } = await person();
    switchedOff.set(owner.tenantId, feature);
    const request = { name: "t", scopes: ["notes:read"], kind: "mcp" };
    expect(await stack.http.writeErr(PatHandlers.create, request, owner)).toMatchObject({
      httpStatus: 422,
      details: { reason: "mcp_not_enabled" },
    });
    const signedIn = { ...owner, signedInAt: Math.floor(Date.now() / 1000) };
    expect((await mint(signedIn, ["notes:read"], "api")).token).toMatch(/\S/);
  });

  test("a token from before is refused", async () => {
    const { owner, token } = await noteReader();
    expect((await ping(token)).status).toBe(200);
    switchedOff.set(owner.tenantId, feature);
    const answer = await ping(token);
    expect(answer.status).toBe(403);
    expect(await answer.json()).toMatchObject({ error: { data: { code: "feature_disabled" } } });
  });
});

describe("an MCP token", () => {
  test.each([
    ["/api/query", "notes:query:note:list", {}],
    ["/api/write", "notes:write:note:create", { title: "x" }],
    ["/api/write", PatHandlers.create, { name: "x" }],
    ["/api/write", PatHandlers.revoke, { id: crypto.randomUUID() }],
    ["/api/write", PatHandlers.adminRevokeAll, {}],
  ])("is refused on %s for %s, and the log says so", async (path, type, payload) => {
    const { token, id } = await noteReader();
    expect(await outcomeOf(await post(path, token, { type, payload }))).toBe("403 pat_mcp_only");
    expect(await refusals(id)).toEqual([refusedAs("wrong_route")]);
  });

  test("has no tool for tokens", async () => {
    const names = await client.toolNames((await noteReader()).token);
    expect(names).toContain("list_note");
    expect(names?.filter((name) => /token|revoke/i.test(name))).toEqual([]);
  });

  test("is refused over its limit of calls a minute", async () => {
    const { token, id } = await noteReader();
    const statuses: number[] = [];
    for (let calls = 0; calls <= CALLS_PER_MINUTE; calls++) {
      statuses.push((await ping(token)).status);
    }
    expect(statuses).toEqual([...Array(CALLS_PER_MINUTE).fill(200), 429]);
    expect(await refusals(id)).toEqual([refusedAs("rate_limit")]);
  });

  test("is refused once revoked or expired, logged once a minute", async () => {
    const revoked = await noteReader();
    const expired = await noteReader();
    await stack.http.writeOk(PatHandlers.revoke, { id: revoked.id }, revoked.owner);
    await client.expire(expired);
    for (const { token } of [revoked, revoked, expired]) {
      expect((await ping(token)).status).toBe(401);
    }
    expect(await refusals(revoked.id)).toEqual([refusedAs("revoked")]);
    expect(await refusals(expired.id)).toEqual([refusedAs("expired")]);
  });
});

describe("/api/mcp refuses", () => {
  test("an API token, and the log says so", async () => {
    const { token, id } = await mint(await person(), ["notes:read"], "api");
    expect(await outcomeOf(await ping(token))).toBe("403 pat_not_mcp");
    expect(await refusals(id)).toEqual([refusedAs("wrong_kind")]);
  });

  test("a browser session with 403, not 401", async () => {
    expect((await ping(await stack.jwt.sign(await person()))).status).toBe(403);
  });

  test("an unknown token, without pointing to an OAuth document the app does not serve", async () => {
    const answer = await ping("kmcp_unknown");
    expect(answer.status).toBe(401);
    expect(answer.headers.get("www-authenticate")).toBeNull();
    const metadata = await stack.app.request("/.well-known/oauth-protected-resource/api/mcp");
    expect(metadata.status).toBe(404);
  });
});

describe("the access log", () => {
  test("has one row per call and per refusal, and only its own tenant can read them", async () => {
    const { owner, token, id } = await noteReader();
    await stack.http.writeOk("notes:write:note:create", { title: "one" }, owner);
    await stack.http.writeOk("notes:write:note:create", { title: "two" }, owner);
    expect((await call(token, "list_note")).status).toBe(200);
    expect((await ping(token, { origin: "https://evil.example" })).status).toBe(403);
    const { tenantId } = owner;
    expect(await accessLog(id)).toMatchObject([
      { tenantId, action: "notes:query:note:list", details: { rowCount: 2, outcome: "ok" } },
      { tenantId, action: "rejected", details: { outcome: "rejected", reason: "origin" } },
    ]);

    const other = await noteReader();
    await call(other.token, "list_note");
    const seenByOther = await runInRowLevelSecurityScope(
      tenantRowLevelSecurityScope(other.owner.tenantId),
      () => selectMany<{ subjectId: string }>(stack.unscopedDb, accessLogTable, {}),
    );
    expect(seenByOther.map(({ subjectId }) => subjectId)).toEqual([other.id]);
  });
});

describe("the budget of 10,000 rows a day", () => {
  const alreadyRead = (owner: { id: string; tenantId: TenantId }, rowCount: number) =>
    tokenAuditOf(stack).recordTokenAccess({
      tenantId: owner.tenantId,
      userId: owner.id,
      tokenId: "earlier-token",
      action: "earlier",
      argKeys: [],
      rowCount,
      durationMs: 1,
      outcome: "ok",
    });
  const rowCounts = async (tokenId: string) =>
    (await accessLog(tokenId)).map(({ details }) => details.rowCount);

  test("counts nested rows; a result that no longer fits is an error without its data", async () => {
    const { owner, token, id } = await noteReader();
    await alreadyRead(owner, 9_790);
    // The 200 rows a call reserves still fit, 250 returned ones do not.
    const refused = await call(token, "notes_note_many", { first: 250 });
    expect(refused).toMatchObject({ isError: true, data: { code: "budget_exceeded" } });
    expect(refused.text).not.toContain("[0,1,2");
    expect((await call(token, "notes_note_many", { first: 150 })).isError).toBe(false);
    expect(await rowCounts(id)).toStrictEqual([0, 150]);
  });

  test("lets a result over the reservation through while there is room, counted in full", async () => {
    const { token, id } = await noteReader();
    expect((await call(token, "notes_note_many", { first: 250 })).isError).toBe(false);
    expect(await rowCounts(id)).toStrictEqual([250]);
  });

  test("never turns a committed write into an error; it answers only id and version", async () => {
    const { owner, token, id } = await noteReader();
    // The write's single reserved row fits, its five tags would not.
    await alreadyRead(owner, 9_999);
    const { isError, data } = await call(token, "notes_note_suggest_tags");
    expect(isError).toBe(false);
    expect(Object.keys(data).sort()).toEqual(["id", "version"]);
    expect(await accessLog(id)).toMatchObject([
      { action: "notes:write:note:suggest-tags", details: { outcome: "ok" } },
    ]);
  });

  test("holds for parallel reservations on a counter still to be read from the log", async () => {
    const owner = { id: crypto.randomUUID(), tenantId: crypto.randomUUID() };
    await alreadyRead(owner, 9_790);
    const reservation = { tenantId: owner.tenantId, userId: owner.id, reserveRows: 100 };
    const audit = tokenAuditOf(stack);
    const results = await Promise.all(
      Array.from({ length: 6 }, () => audit.checkTokenRowBudget(reservation)),
    );
    expect(results.filter(({ ok }) => ok)).toHaveLength(2);
  });

  test("holds when the counter expires right before the reservation", async () => {
    // `exists` claims the key is there, as if it expired only after the check.
    const staleRedis = new Proxy(stack.redis.redis, {
      get: (target, key) => (key === "exists" ? async () => 1 : Reflect.get(target, key, target)),
    });
    const owner = { id: crypto.randomUUID(), tenantId: crypto.randomUUID() };
    await alreadyRead(owner, 9_950);
    const reservation = { tenantId: owner.tenantId, userId: owner.id, reserveRows: 100 };
    const { ok } = await tokenAuditOf(stack, staleRedis).checkTokenRowBudget(reservation);
    expect(ok).toBe(false);
  });
});
