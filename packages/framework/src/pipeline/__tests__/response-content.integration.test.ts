// What an answer contains: secrets only as `true` or null, fields by role, an undecryptable field
// as null instead of a failed list, no stored event of a write, and what postQuery hooks make of
// the rows.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  createTestEnvelopeCipher,
  resetEntityFieldEncryptionCacheForTests,
  sharedItemEntity,
  sharedItemTable,
  updateRows,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { PostQueryHookFn } from "@cosmicdrift/kumiko-types/hooks";
import * as z from "zod";
import { table as pgTable, uuid as pgUuid } from "../../db/dialect.ts";
import { configureEntityFieldEncryption } from "../../db/entity-field-encryption.ts";
import { createEventStoreExecutor } from "../../db/event-store-executor.ts";
import { insertOne, selectMany } from "../../db/query.ts";
import { buildEntityTable } from "../../db/table-builder.ts";
import {
  createEntity,
  createNumberField,
  createTextField,
  defineFeature,
  type HandlerContext,
  type SessionUser,
  type WriteResult,
} from "../../engine/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { entityWriter, pipelineStage, plainText } from "./pipeline-stage.ts";

const { admin, user: member } = TestUsers;
type Row = Record<string, unknown>;

const text = { personal: false, reason: "test_fixture" } as const;
const key = { personal: "tenant", find: "secret", writeOnly: true } as const;
const byAdminOnly = { access: { read: ["Admin"], write: ["Admin"] } };
const connectionEntity = createEntity({
  name: "connection",
  table: "answer_connections",
  fields: {
    label: plainText,
    apiKey: createTextField(key),
    requiredKey: createTextField({ ...key, required: true }),
    internalNote: createTextField({ ...text, ...byAdminOnly }),
    vaultId: createTextField(text),
  },
});
const connectionTable = buildEntityTable(connectionEntity);
const connections = createEventStoreExecutor(connectionTable, connectionEntity, {
  entityName: "connection",
});
const linkEntity = createEntity({
  name: "link",
  table: "answer_links",
  fields: { label: plainText, connection: { type: "reference", entity: "connection" } },
});
const vaultEntity = createEntity({
  name: "vault",
  table: "answer_vaults",
  fields: { name: plainText },
});
const encryptedEntity = createEntity({
  name: "encrypted",
  table: "answer_encrypteds",
  fields: {
    title: plainText,
    secret: createTextField({ ...text, encrypted: true }),
    requiredSecret: createTextField({ ...text, encrypted: true, required: true }),
  },
});

const keysSeenByHook: unknown[] = [];
const eventsSeenByHook: [string, unknown][] = [];
const hooksInOrder: string[] = [];
beforeEach(() => {
  for (const log of [keysSeenByHook, eventsSeenByHook, hooksInOrder]) log.length = 0;
});

const byAdmin = { access: { roles: ["Admin"] } };
const answerFeature = defineFeature("answer", (r) => {
  const connection = r.entity(connectionEntity);
  for (const entity of [connectionEntity, linkEntity, vaultEntity, encryptedEntity]) {
    r.crud(entity, { write: byAdmin, read: byAdmin });
  }
  r.relation({
    entity: "vault",
    name: "connections",
    type: "hasMany",
    target: "connection",
    foreignKey: "vaultId",
    nestedWrite: true,
  });
  r.hook({
    type: "postSave",
    target: { allOf: connection },
    handler: async ({ data }) => {
      keysSeenByHook.push(data["apiKey"]);
    },
  });
  // Not named like an entity's handler, so only resultEntity tells whose rules apply.
  r.queryHandler({
    name: "overview",
    schema: z.object({}),
    resultEntity: "connection",
    access: { roles: ["Admin", "User"] },
    handler: async (_query, ctx) => ({ rows: await selectMany(ctx.db, connectionTable, {}) }),
  });
});

const projectedTable = pgTable("read_answer_items", {
  itemId: pgUuid("item_id").primaryKey(),
  tenantId: pgUuid("tenant_id").notNull(),
});
const itemFeature = defineFeature("items", (r) => {
  r.entity(sharedItemEntity);
  const items = createEventStoreExecutor(sharedItemTable, sharedItemEntity, { entityName: "item" });
  function write<S extends z.ZodType>(
    name: string,
    schema: S,
    run: (payload: z.infer<S>, user: SessionUser, db: HandlerContext["db"]) => Promise<WriteResult>,
  ) {
    r.writeHandler({
      name: `item:${name}`,
      schema,
      ...byAdmin,
      handler: ({ payload, user }, { db }) => run(schema.parse(payload), user, db),
    });
  }
  const named = z.object({ name: z.string() });
  const byId = z.object({ id: z.uuid() });
  const change = byId.extend({ version: z.number(), changes: z.record(z.string(), z.unknown()) });
  write("create", named, (row, user, db) => items.create(row, user, db));
  write("update", change, (row, user, db) => items.update(row, user, db));
  write("delete", byId, (id, user, db) => items.delete(id, user, db));
  write("create-enriched", named, async (row, user, db) => {
    const created = await items.create(row, user, db);
    return created.isSuccess
      ? { isSuccess: true, data: { ...created.data, extra: true } }
      : created;
  });
  write("create-nested", named, async (row, user, db) => {
    const created = await items.create(row, user, db);
    if (!created.isSuccess) return created;
    return { isSuccess: true, data: { wrapped: { created: created.data }, list: [created.data] } };
  });
  for (const target of ["item:create", "item:update", "item:create-enriched"]) {
    r.hook({
      type: "postSave",
      target,
      handler: async ({ event }) => {
        eventsSeenByHook.push([target, event]);
      },
    });
  }
  r.projection({
    name: "item-projected",
    source: "item",
    table: projectedTable,
    apply: {
      "item.created": async ({ aggregateId, tenantId }, tx) => {
        await insertOne(tx, projectedTable, { itemId: aggregateId, tenantId });
      },
    },
  });
});

const noteEntity = createEntity({
  name: "note",
  table: "answer_notes",
  fields: { title: plainText, hidden: createNumberField() },
});
const hookFeature = defineFeature("hooked", (r) => {
  /** `handler` answers with `answer`; `hook` runs for every query of its entity. */
  function hooked(handler: string, answer: object, hook: PostQueryHookFn) {
    const name = handler.replace(/:.*/, "");
    // Before its entity on purpose: the hooks must not depend on that order.
    r.queryHandler({
      name: handler,
      schema: z.object({}),
      ...byAdmin,
      handler: async () => answer,
    });
    const fields = { name: plainText };
    const allOf = r.entity(createEntity({ name, table: `answer_${name}s`, fields }));
    r.hook({ type: "postQuery", target: { allOf }, handler: hook });
  }
  const mark =
    (name: string): PostQueryHookFn =>
    async ({ rows }) => {
      hooksInOrder.push(name);
      return { rows: rows.map((row) => ({ ...row, [name]: true })) };
    };
  const alpha = { id: "w1", name: "Alpha" };
  const list = { rows: [alpha, { id: "w2", name: "Beta" }], nextCursor: null };
  hooked("listed:list", list, mark("ofEntity"));
  r.hook({ type: "postQuery", target: "listed:list", handler: mark("ofHandler") });
  hooked("dropped:get", alpha, async () => ({ rows: [] }));
  hooked("doubled:get", alpha, async ({ rows }) => ({ rows: [...rows, ...rows] }));
  hooked("counted:stats", { groups: [{ key: "a", count: 99, measures: [] }] }, mark("seen"));

  const note = r.entity(noteEntity);
  r.crud(noteEntity, { write: byAdmin, read: byAdmin });
  const hide: PostQueryHookFn = async ({ rows }) => ({
    rows: rows.filter((row) => row["hidden"] !== 1),
  });
  r.hook({ type: "postQuery", target: { allOf: note }, handler: hide });
});

// Set before the stack starts: its executors take the cipher from here.
beforeAll(() => configureEntityFieldEncryption(createTestEnvelopeCipher()));
const stage = pipelineStage({ features: [answerFeature, itemFeature, hookFeature] });
const { stack } = stage;
afterAll(resetEntityFieldEncryptionCacheForTests);

describe("a writeOnly field", () => {
  const KEY = "sk-live-super-secret-0001";
  const NEXT_KEY = "sk-live-super-secret-0002";
  const row = { label: "c", apiKey: KEY, requiredKey: "sk-live-required" };
  const masked = { apiKey: true, requiredKey: true };

  /** Every answer of these tests passes here: none may contain a key. */
  async function safe<T>(answer: Promise<T>): Promise<T> {
    const data = await answer;
    expect(JSON.stringify(data)).not.toContain("sk-live");
    return data;
  }
  const write = (command: string, payload: object) =>
    safe(stack.http.writeOk<Row & { id: string }>(`answer:write:${command}`, payload, admin));
  const query = <T = Row>(name: string, payload: object, user: SessionUser = admin) =>
    safe(stack.http.queryOk<T>(`answer:query:${name}`, payload, user));
  const rowsOf = async (name: string, user?: SessionUser) =>
    (await query<{ rows: Row[] }>(name, {}, user)).rows;
  const create = async (values: object = {}) =>
    (await write("connection:create", { ...row, ...values })).id;
  const detail = (id: string) => query("connection:detail", { id });
  /** Read by server code and handed over past the response. */
  async function storedKey(id: string): Promise<unknown> {
    const stored: unknown[] = [];
    await stage.inQuery(async (ctx, user) => {
      stored.push((await connections.detail({ id }, user, ctx.db))?.["apiKey"]);
      return {};
    });
    return stored[0];
  }

  test("is true in the answers of create, detail and list; the postSave hook sees it", async () => {
    const created = await write("connection:create", row);
    expect(created).toMatchObject({ data: masked, changes: masked });
    expect(await detail(created.id)).toMatchObject(masked);
    expect(await rowsOf("connection:list")).toEqual([expect.objectContaining(masked)]);
    expect(keysSeenByHook).toEqual([KEY]);
  });

  test("is null when it was never set", async () => {
    const id = await create({ apiKey: undefined });
    expect(await detail(id)).toMatchObject({ apiKey: null });
  });

  test.each<[string, string | null, true | null, string | null]>([
    ['"" keeps the stored key', "", true, KEY],
    ["a string replaces it", NEXT_KEY, true, NEXT_KEY],
    ["null clears it", null, null, null],
  ])("on update %s", async (_what, apiKey, shown, stored) => {
    const id = await create();
    const changes = { label: "renamed", apiKey };
    const updated = await write("connection:update", { id, version: 1, changes });
    expect(updated).toMatchObject({ data: { apiKey: shown } });
    expect(await detail(id)).toMatchObject({ label: "renamed", apiKey: shown });
    expect((await storedKey(id)) ?? null).toBe(stored);
  });

  test.each<[string, object]>([
    ["null for a required key", { requiredKey: null }],
    ["true for a key", { apiKey: true }],
  ])("on update %s is a 400 and changes nothing", async (_what, changes) => {
    const id = await create();
    const before = await detail(id);
    const payload = { id, version: 1, changes };
    const error = await safe(stack.http.writeErr("answer:write:connection:update", payload, admin));
    expect(error.httpStatus).toBe(400);
    expect(await detail(id)).toEqual(before);
    expect(await storedKey(id)).toBe(KEY);
  });

  test("true on create is a 400", async () => {
    const payload = { ...row, apiKey: true };
    const error = await safe(stack.http.writeErr("answer:write:connection:create", payload, admin));
    expect(error.httpStatus).toBe(400);
    expect(await rowsOf("connection:list")).toEqual([]);
  });

  test("is masked in the row a reference loads", async () => {
    const connection = await create();
    const link = await write("link:create", { label: "l", connection });
    const loaded = { _refs: { connection: { id: connection, ...masked } } };
    const [listed] = await rowsOf("link:list");
    expect(listed).toMatchObject(loaded);
    expect(await query("link:detail", { id: link.id })).toMatchObject(loaded);
  });

  test("is masked in nested children of a write and in a batch", async () => {
    const vault = await write("vault:create", { name: "v", connections: [row] });
    expect(vault["data"]).toMatchObject({ connections: [masked] });

    const command = { type: "answer:write:connection:create", payload: row };
    const batch = await stack.http.batch([command], admin);
    expect(batch.status).toBe(200);
    expect(await safe(batch.text())).toContain('"apiKey":true');
  });

  test.each<[string, SessionUser, string | undefined]>([
    ["a member, without the admins' field", member, undefined],
    ["an admin, with it", admin, "only for admins"],
  ])("is masked by resultEntity for %s", async (_who, user, internalNote) => {
    await create({ internalNote: "only for admins" });
    const [seen] = await rowsOf("overview", user);
    expect(seen).toMatchObject({ label: "c", ...masked });
    expect(seen?.["internalNote"]).toBe(internalNote);
  });
});

test("an undecryptable field is null, the rest of its row and the others are served", async () => {
  const { create, table } = entityWriter(stack, encryptedEntity);
  const good = { title: "good", secret: "plain-good", requiredSecret: "required-good" };
  const goodId = await create(good);
  const brokenId = await create({ ...good, title: "broken" });
  await updateRows(
    stack.db,
    table,
    { secret: "not-an-envelope", requiredSecret: "not-an-envelope" },
    { id: brokenId },
    { projectionOnly: "corrupt ciphertext in the read model that no event can produce" },
  );

  const list = await stack.http.queryOk<{ rows: Row[] }>("answer:query:encrypted:list", {}, admin);
  const broken = { id: brokenId, title: "broken", secret: null, requiredSecret: null };
  expect(list.rows).toHaveLength(2);
  expect(list.rows.find(({ id }) => id === goodId)).toMatchObject(good);
  expect(list.rows.find(({ id }) => id === brokenId)).toMatchObject(broken);
  expect(JSON.stringify(list)).not.toContain("not-an-envelope");
  const payload = { id: brokenId };
  const detail = await stack.http.queryOk("answer:query:encrypted:detail", payload, admin);
  expect(detail).toMatchObject(broken);
});

describe("the stored event of a write is not in the answer", () => {
  const command = (name: string, payload: object) => ({
    type: `items:write:item:${name}`,
    payload,
  });
  type Send = (sent: ReturnType<typeof command>) => Promise<Row>;
  function dataOf(result: WriteResult<unknown> | undefined): Row {
    if (!result?.isSuccess) throw new Error("the write failed");
    return z.record(z.string(), z.unknown()).parse(result.data);
  }

  test.each<[string, Send]>([
    ["/api/write", ({ type, payload }) => stack.http.writeOk<Row>(type, payload, admin)],
    [
      "dispatcher.write, the entry of websocket writes, agent tools and jobs",
      async ({ type, payload }) => dataOf(await stack.dispatcher.write(type, payload, admin)),
    ],
  ])("of %s; hooks and projections get it", async (_entry, send) => {
    const created = await send(command("create", { name: "Secret" }));
    const { id } = created;
    const changes = { name: "Changed" };
    const updated = await send(command("update", { id, version: 1, changes }));
    const deleted = await send(command("delete", { id }));
    const enriched = await send(command("create-enriched", { name: "Spread" }));
    const nested = await send(command("create-nested", { name: "Nested" }));

    for (const answer of [created, updated, deleted, enriched]) {
      expect(answer).not.toHaveProperty("event");
      expect(JSON.stringify(answer)).not.toContain("eventId");
    }
    expect(enriched["extra"]).toBe(true);
    expect(nested).toMatchObject({ wrapped: { created: { kind: "save", isNew: true } } });
    expect(nested).not.toHaveProperty("wrapped.created.event");
    expect(JSON.stringify(nested)).not.toContain("eventId");

    expect(eventsSeenByHook).toEqual([
      ["item:create", expect.anything()],
      ["item:update", expect.anything()],
      ["item:create-enriched", expect.anything()],
    ]);
    expect(await stage.rows(projectedTable, { itemId: enriched["id"] })).toHaveLength(1);
  });

  test("of any command in dispatcher.batch", async () => {
    const commands = ["create", "create-enriched"].map((name) => command(name, { name: "B" }));
    const { isSuccess, results } = await stack.dispatcher.batch(commands, admin);
    expect(isSuccess).toBe(true);
    expect(results).toHaveLength(2);
    for (const result of results) expect(dataOf(result)).not.toHaveProperty("event");
  });
});

describe("postQuery hooks", () => {
  const ask = (name: string, payload: object = {}) =>
    stack.http.query(`hooked:query:${name}`, payload, admin);

  test("change the rows of a list, the handler's hook before the entity's", async () => {
    const list = await stack.http.queryOk("hooked:query:listed:list", {}, admin);
    const marks = { ofHandler: true, ofEntity: true };
    expect(list).toEqual({
      rows: [
        { id: "w1", name: "Alpha", ...marks },
        { id: "w2", name: "Beta", ...marks },
      ],
      nextCursor: null,
    });
    expect(hooksInOrder).toEqual(["ofHandler", "ofEntity"]);
  });

  test.each([
    ["no row", "dropped:get"],
    ["two rows", "doubled:get"],
  ])("that make %s of a single object are a 500, not a silent fallback", async (_what, name) => {
    expect((await ask(name)).status).toBe(500);
  });

  // The count is taken before the hooks run, so it would report the hidden row.
  test("refuse a list aggregate, which would count hidden rows", async () => {
    const { create } = entityWriter(stack, noteEntity);
    await create({ title: "visible", hidden: 0 });
    await create({ title: "secret", hidden: 1 });
    const plain = await stack.http.queryOk<{ rows: Row[] }>("hooked:query:note:list", {}, admin);
    expect(plain.rows.map(({ title }) => title)).toEqual(["visible"]);

    const refused = await ask("note:list", { aggregate: { measures: [] } });
    expect(refused.status).toBe(403);
    expect(await refused.text()).not.toContain('"count":2');
  });

  test("still run for a handler whose own answer looks like an aggregate", async () => {
    expect((await ask("counted:stats")).status).toBe(200);
    expect(hooksInOrder).toEqual(["seen"]);
    expect(await (await ask("counted:stats")).text()).toContain('"seen":true');
  });
});
