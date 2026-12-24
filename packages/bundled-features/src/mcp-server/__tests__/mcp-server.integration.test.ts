// Real HTTP against the full stack. The official MCP SDK client is the protocol reference, raw
// JSON-RPC covers what a client never sends.
import { beforeEach, describe, expect, test } from "bun:test";
import {
  createDerivedField,
  createEntity,
  createSelectField,
  createTextField,
  defineFeature,
  type SessionUser,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  setupTestStackForSuite,
  storedEvents,
  writtenAt,
} from "@cosmicdrift/kumiko-testing/helpers";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import * as z from "zod";
import { MCP_MANIFEST_URI } from "../constants.ts";
import { mcpApp, mcpClient, ORIGIN, type ToolData } from "./mcp-stage.ts";

const users = { access: { roles: ["User"] } };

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
  },
});

// What the slow handlers wait for: a test opens it after the timeout answer.
let slowGate = Promise.withResolvers<void>();

const crm = defineFeature("crm", (r) => {
  r.crud(ticketEntity, { write: users, read: users });
  r.crud(suggestionEntity, { write: users, read: users });
  r.writeHandler({
    name: "ticket:suggest-reply",
    schema: z.object({ text: z.string() }),
    handler: async (event, ctx) =>
      ctx.dispatch.write("crm:write:suggestion:create", { text: event.payload.text }),
    ...users,
    description: "Suggest a reply a person still approves.",
    agent: { risk: "low", effect: "proposal" },
  });
  r.writeHandler({
    name: "ticket:slow-suggest",
    schema: z.object({ text: z.string() }),
    handler: async (event, ctx) => {
      await slowGate.promise;
      return ctx.dispatch.write("crm:write:suggestion:create", { text: event.payload.text });
    },
    ...users,
    description: "Suggest a reply, but only after a long wait.",
    agent: { risk: "low", effect: "proposal" },
  });
  r.writeHandler({
    name: "ticket:close-all",
    schema: z.object({}),
    handler: async () => ({ isSuccess: true as const, data: {} }),
    ...users,
    description: "Close every ticket.",
    agent: { risk: "high" },
  });
  r.queryHandler({
    name: "ticket:slow",
    schema: z.object({}),
    handler: async () => {
      await slowGate.promise;
      return { done: true };
    },
    ...users,
    description: "Answers after a long wait.",
  });
  r.queryHandler({
    name: "ticket:big",
    schema: z.object({}),
    handler: async () => ({ blob: "x".repeat(6000) }),
    ...users,
    description: "Returns a large payload.",
  });
  r.queryHandler({
    name: "ticket:unlisted",
    schema: z.object({}),
    handler: async () => ({ ok: true }),
    ...users,
    description: "An own query the app never allowlisted.",
  });
});

const scopes = {
  tickets: { label: "Tickets", read: ["crm:query:ticket:*"] },
  suggest: {
    label: "Suggest",
    read: ["crm:query:suggestion:*"],
    write: ["crm:write:ticket:suggest-reply", "crm:write:ticket:slow-suggest"],
  },
  nothing: { label: "Nothing", read: ["crm:query:nothing:*"] },
};

const stack = setupTestStackForSuite(() =>
  mcpApp(() => stack, {
    features: [crm],
    scopes,
    mcp: {
      writeAllowlist: ["crm:write:ticket:suggest-reply", "crm:write:ticket:slow-suggest"],
      queryAllowlist: ["crm:query:ticket:slow", "crm:query:ticket:big"],
      originAllowlist: [ORIGIN],
      limits: { callDeadlineMs: 400, maxResultBytes: 2000 },
    },
  }),
);
const { post, ping, rpc, call, tokenFor, toolNames, refusals } = mcpClient(stack);
const reader = () => tokenFor("tickets:read");
const suggester = () => tokenFor("suggest:write", "tickets:read");

const TICKET_LIST = "crm:query:ticket:list";
const createTicket = async (owner: SessionUser, values: Record<string, string>) =>
  (await stack.http.writeOk<{ id: string }>("crm:write:ticket:create", values, owner)).id;

const UNKNOWN_TOOL = { error: { code: -32602, data: { code: "unknown_tool" } } };
const INVALID_CALL = { isError: true, data: { code: "invalid_tool_call" } };

describe("the official SDK client", () => {
  test("initializes, lists the tools and calls one", async () => {
    const { token } = await reader();
    const client = new Client({ name: "sdk-test", version: "1" });
    const transport = new StreamableHTTPClientTransport(new URL("http://localhost/api/mcp"), {
      fetch: async (url, init) => await stack.app.request(String(url), init),
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    });
    await client.connect(transport);
    expect((await client.listTools()).tools.map(({ name }) => name)).toContain("list_ticket");
    const result = await client.callTool({ name: "list_ticket", arguments: {} });
    expect(result.isError).toBeFalsy();
    await client.close();
  });
});

describe("the tools a token sees", () => {
  // Missing on purpose: navigate and ask_user, the high-risk close_all, the own query the app did
  // not allowlist, and the search by the personal email.
  const TICKET_TOOLS = [
    "search_ticket",
    "find_ticket_by_title",
    "find_ticket_by_status",
    "get_ticket",
    "list_ticket",
    "crm_ticket_big",
    "crm_ticket_slow",
  ];

  test("are the low-risk ones its scopes allow", async () => {
    expect(await toolNames((await reader()).token)).toEqual(TICKET_TOOLS);
    const suggesterTools = await toolNames((await suggester()).token);
    expect(suggesterTools?.sort()).toEqual(
      [
        ...TICKET_TOOLS,
        "get_suggestion",
        "list_suggestion",
        "crm_ticket_slow_suggest",
        "crm_ticket_suggest_reply",
      ].sort(),
    );
    expect(await toolNames((await tokenFor("nothing:read")).token)).toEqual([]);
  });

  test("a hidden tool answers like one that never existed, only the log names it", async () => {
    const toolsInLogAfter = async (tool: string) => {
      const { token, id } = await reader();
      expect(await call(token, tool)).toMatchObject(UNKNOWN_TOOL);
      return (await refusals(id)).map((refusal) => refusal.tool);
    };
    expect(await toolsInLogAfter("list_suggestion")).toStrictEqual(["list_suggestion"]);
    for (const tool of ["crm_ticket_unlisted", "no_such_tool", "x".repeat(500)]) {
      expect([tool, await toolsInLogAfter(tool)]).toEqual([tool, []]);
    }
  });

  test("have a title and say whether they are destructive: writes are, reads are not", async () => {
    const { result } = await rpc((await suggester()).token, "tools/list");
    const hints = (readOnlyHint: boolean) => ({
      title: expect.stringMatching(/\S/),
      annotations: {
        title: expect.stringMatching(/\S/),
        readOnlyHint,
        destructiveHint: !readOnlyHint,
      },
    });
    const writes = ["crm_ticket_suggest_reply", "crm_ticket_slow_suggest"];
    expect(result?.tools).toMatchObject(
      result?.tools?.map(({ name }) => hints(!writes.includes(name))) ?? [],
    );
  });
});

describe("personal data", () => {
  test("is neither a filter, nor a value, nor part of a derived field", async () => {
    const { token, owner } = await reader();
    await createTicket(owner, { title: "probe", contactEmail: "someone@leak.example" });
    const direct = await stack.http.queryOk(TICKET_LIST, {}, owner);
    expect(direct).toMatchObject({
      rows: [{ contactEmail: "someone@leak.example", contactDomain: "leak.example" }],
    });

    const filters = { contactEmail: "someone@leak.example" };
    expect(await call(token, "list_ticket", { filters })).toMatchObject({ isError: true });

    const { data, text } = await call(token, "list_ticket");
    expect(data.rows).toMatchObject([{ title: "probe", shownTitle: "probe" }]);
    expect(text).not.toMatch(/leak\.example|contactDomain|shownContact|contactEmail/);
  });

  test("is not in the manifest", async () => {
    const { result } = await rpc((await reader()).token, "resources/read", {
      uri: MCP_MANIFEST_URI,
    });
    const text = result?.contents?.[0]?.text;
    expect(text).toContain("ticket");
    expect(text).not.toContain("contactEmail");
  });

  test("of another tenant stays there, like every other row", async () => {
    const { owner, token } = await reader();
    await createTicket(owner, { title: "own row" });
    expect((await call(token, "list_ticket")).data.rows).toHaveLength(1);
    const foreign = await call((await reader()).token, "list_ticket");
    expect(foreign).toMatchObject({ status: 200, isError: false, data: { rows: [] } });
  });
});

describe("reading what changed since", () => {
  const since = "2026-06-01T00:00:00Z";
  const createOldTicket = (owner: SessionUser, title: string) =>
    writtenAt(Temporal.Instant.from(since).subtract({ hours: 1 }), () =>
      createTicket(owner, { title }),
    );

  async function closeTicket(owner: SessionUser, id: string) {
    const { version } = await stack.http.queryOk<{ version: number }>(
      "crm:query:ticket:detail",
      { id },
      owner,
    );
    const change = { id, version, changes: { status: "closed" } };
    await stack.http.writeOk("crm:write:ticket:update", change, owner);
  }

  /** The ids of all pages, in the order they came. */
  async function idsOfAllPages(read: (page: { cursor?: string }) => Promise<ToolData>) {
    const ids: string[] = [];
    let page = await read({});
    ids.push(...(page.rows ?? []).map(({ id }) => id));
    while (page.nextCursor) {
      page = await read({ cursor: page.nextCursor });
      ids.push(...(page.rows ?? []).map(({ id }) => id));
    }
    return ids;
  }

  test("returns 500 new rows and an old changed one over several pages, each once", async () => {
    const { owner } = await reader();
    const changed = await createOldTicket(owner, "old, then changed");
    await createOldTicket(owner, "old, untouched");
    const expected = [changed];
    for (let batch = 0; batch < 25; batch++) {
      const titles = Array.from({ length: 20 }, (_, index) => `bulk-${batch}-${index}`);
      expected.push(...(await Promise.all(titles.map((title) => createTicket(owner, { title })))));
    }
    await closeTicket(owner, changed);

    const seen = await idsOfAllPages((page) =>
      stack.http.queryOk(TICKET_LIST, { changedSince: since, limit: 200, ...page }, owner),
    );
    expect(seen.sort()).toEqual(expected.sort());
  });

  test("works through the list tool, page by page in order", async () => {
    const { owner, token } = await reader();
    const changed = await createOldTicket(owner, "old, then changed");
    await createOldTicket(owner, "old, untouched");
    const expected: string[] = [];
    for (let index = 0; index < 7; index++) {
      expected.push(await createTicket(owner, { title: `page-${index}` }));
    }
    await closeTicket(owner, changed);
    expected.push(changed);

    const seen = await idsOfAllPages(
      async (page) =>
        (await call(token, "list_ticket", { changedSince: since, limit: 3, ...page })).data,
    );
    expect(seen).toEqual(expected);
  });

  test.each([
    ["a changedSince without an offset", { changedSince: "2026-12-13T10:00:00" }],
    ["a changedSince that is no date", { changedSince: "yesterday" }],
    ["changedSince together with sort", { changedSince: since, sort: "title" }],
    ["a limit that is no integer", { limit: 2.5 }],
    ["a limit that is no number", { limit: "3" }],
  ])("refuses %s, on the query route too", async (_what, args) => {
    const { owner, token } = await reader();
    expect(await call(token, "list_ticket", args)).toMatchObject(INVALID_CALL);
    expect((await stack.http.query(TICKET_LIST, args, owner)).status).toBe(400);
  });

  test("an unknown argument name of any length ends cleanly", async () => {
    const answer = await call((await reader()).token, "list_ticket", { ["k".repeat(500)]: 1 });
    expect(answer.status).toBe(200);
  });
});

describe("the protocol", () => {
  test("refuses a batch, an unknown method and GET", async () => {
    const { token } = await reader();
    const batch = await post("/api/mcp", token, [{ jsonrpc: "2.0", id: 1, method: "ping" }]);
    expect(batch.status).toBe(400);
    expect(await batch.json()).toMatchObject({ error: { code: -32600 } });
    expect((await rpc(token, "nope")).error?.code).toBe(-32601);
    const headers = { authorization: `Bearer ${token}` };
    expect((await stack.app.request("/api/mcp", { headers })).status).toBe(405);
  });

  test("negotiates an unknown version on initialize, but refuses it as a header", async () => {
    const { token } = await reader();
    const hello = {
      protocolVersion: "1999-01-01",
      capabilities: {},
      clientInfo: { name: "t", version: "1" },
    };
    expect(await rpc(token, "initialize", hello)).toMatchObject({
      status: 200,
      result: { protocolVersion: expect.stringMatching(/^20\d\d-\d\d-\d\d$/) },
    });
    expect((await ping(token, { "mcp-protocol-version": "1999-01-01" })).status).toBe(400);
    expect((await ping(token)).status).toBe(200);
  });

  test("refuses a foreign origin; an allowed one or none passes", async () => {
    const { token } = await reader();
    expect((await ping(token, { origin: "https://evil.example" })).status).toBe(403);
    expect((await ping(token, { origin: ORIGIN })).status).toBe(200);
    expect((await ping(token)).status).toBe(200);
  });

  test("a language the app has no translation for gives the default manifest", async () => {
    const { token } = await reader();
    const manifestFor = (headers = {}) =>
      rpc(token, "resources/read", { uri: MCP_MANIFEST_URI }, headers);
    const fallback = await manifestFor();
    expect(fallback.result?.contents).toHaveLength(1);
    expect(await manifestFor({ "accept-language": "xx-YY" })).toEqual(fallback);
    expect(await manifestFor({ "accept-language": "zz" })).toEqual(fallback);
  });
});

describe("a write", () => {
  const textsOf = async (owner: SessionUser) => {
    const list = await stack.http.queryOk<{ rows: { text: string }[] }>(
      "crm:query:suggestion:list",
      {},
      owner,
    );
    return list.rows.map(({ text }) => text).sort();
  };
  const withKey = { "idempotency-key": "same-key" };

  beforeEach(() => {
    slowGate = Promise.withResolvers();
  });

  test("runs again with the same JSON-RPC id, but once per idempotency key and arguments", async () => {
    const { token, owner } = await suggester();
    const suggest = async (text: string, headers = {}) =>
      (await call(token, "crm_ticket_suggest_reply", { text }, headers)).status;
    expect(await suggest("no key")).toBe(200);
    expect(await suggest("no key")).toBe(200);
    for (const text of ["first", "first", "second", "second"]) {
      expect(await suggest(text, withKey)).toBe(200);
    }
    expect(await textsOf(owner)).toEqual(["first", "no key", "no key", "second"]);
  });

  test("records the channel and its token", async () => {
    const { token, id, owner } = await suggester();
    await call(token, "crm_ticket_suggest_reply", { text: "channel-probe" });
    const { tenantId } = owner;
    expect(await storedEvents(stack.db, { tenantId, aggregateType: "suggestion" })).toMatchObject([
      { payload: { text: "channel-probe" }, metadata: { channel: "mcp", patId: id } },
    ]);
  });

  test("over the deadline says the outcome is unknown; with a key a retry runs only once", async () => {
    const { token, owner } = await suggester();
    const suggest = (text: string, headers = {}) =>
      call(token, "crm_ticket_slow_suggest", { text }, headers);

    const keyless = await suggest("keyless");
    expect(keyless.error?.data.code).toBe("timeout");
    expect(keyless.error?.message).toContain("outcome is unknown");
    const keyed = await suggest("keyed", withKey);
    expect(keyed.error?.data.code).toBe("timeout");
    expect(keyed.error?.message).not.toContain("outcome is unknown");

    slowGate.resolve();
    expect((await suggest("keyed", withKey)).status).toBe(200);
    expect((await textsOf(owner)).filter((text) => text === "keyed")).toEqual(["keyed"]);
  });

  test("a query over the deadline or over the size limit is refused", async () => {
    const { token } = await reader();
    expect((await call(token, "crm_ticket_slow")).error?.data.code).toBe("timeout");
    slowGate.resolve();
    expect(await call(token, "crm_ticket_big")).toMatchObject({
      isError: true,
      data: { code: "result_too_large" },
    });
  });
});

describe("with generatedTools off", () => {
  const listed = setupTestStackForSuite(() =>
    mcpApp(() => listed, {
      features: [crm],
      scopes,
      mcp: { generatedTools: false, queryAllowlist: ["crm:query:ticket:big"] },
    }),
  );
  const client = mcpClient(listed);

  test("only the allowlisted query is a tool, a generated one never existed", async () => {
    const { token, id } = await client.tokenFor("tickets:read");
    expect(await client.toolNames(token)).toEqual(["crm_ticket_big"]);
    expect(await client.call(token, "list_ticket")).toMatchObject(UNKNOWN_TOOL);
    expect(await client.refusals(id)).toEqual([]);
  });

  test("the manifest lists only that query and the entity it belongs to", async () => {
    const { token } = await client.tokenFor("tickets:read");
    const uri = MCP_MANIFEST_URI;
    const { result } = await client.rpc(token, "resources/read", { uri });
    expect(JSON.parse(result?.contents?.[0]?.text ?? "{}")).toMatchObject({
      entities: [{ name: "ticket" }],
      handlers: [{ qn: "crm:query:ticket:big" }],
    });
  });
});
