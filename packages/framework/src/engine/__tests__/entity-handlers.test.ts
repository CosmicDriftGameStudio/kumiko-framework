import { describe, expect, mock, test } from "bun:test";
import type { QueryHandlerDef, WriteHandlerDef } from "@cosmicdrift/kumiko-types/handlers";
import { createTestUser } from "../../seeding/seed-users.ts";
import {
  createEntityExecutor,
  defineEntityCreateHandler,
  defineEntityDeleteHandler,
  defineEntityDetailHandler,
  defineEntityListHandler,
  defineEntityQueryHandler,
  defineEntityRestoreHandler,
  defineEntityUpdateHandler,
  defineEntityWriteHandler,
  defineProjectionQueryHandler,
  type EntityCrudRegistrar,
  registerCrudHandlers,
} from "../entity-handlers.ts";
import { createEntity, createLongTextField, createTextField } from "../factories.ts";
// Through the barrel: covers that entityListSchema is re-exported by engine/index.ts.
import { entityListSchema, resolveAgentExposure } from "../index.ts";
import type { EntityDefinition } from "../types/fields.ts";
import { buildMinimalCtx } from "./_pipeline-test-utils.ts";
import { ANY_USER } from "./_schema-fixtures.ts";

const id = "00000000-0000-4000-8000-000000000001";
const plain = { personal: false, reason: "test_fixture" } as const;
const title = createTextField({ required: true, ...plain });
const noteEntity = createEntity({
  name: "note",
  table: "notes",
  fields: { title, body: createTextField(plain) },
});
const softNote = createEntity({
  name: "note",
  table: "notes_soft",
  fields: { title },
  softDelete: true,
});
const promptEntity = (rest: { default?: string } = {}) =>
  createEntity({
    name: "prompt",
    table: "prompts",
    fields: { title, body: createLongTextField({ ...plain, readAsInstruction: true, ...rest }) },
  });
const adminAccess = { access: { roles: ["Admin"] } } as const;
const anyUser = { access: ANY_USER } as const;

const createNote = defineEntityCreateHandler("note", noteEntity, adminAccess);
const updateNote = defineEntityUpdateHandler("note", noteEntity, adminAccess);
const deleteNote = defineEntityDeleteHandler("note", noteEntity, adminAccess);
const restoreNote = defineEntityRestoreHandler("note", softNote, adminAccess);
const listNotes = defineEntityListHandler("note", noteEntity, anyUser);
const noteDetail = defineEntityDetailHandler("note", noteEntity, adminAccess);

describe("entity handler factories", () => {
  test.each([
    ["note:create", createNote, adminAccess.access],
    ["note:update", updateNote, adminAccess.access],
    ["note:delete", deleteNote, adminAccess.access],
    ["note:restore", restoreNote, adminAccess.access],
    ["note:list", listNotes, ANY_USER],
    ["note:detail", noteDetail, adminAccess.access],
  ])("%s carries its name, a handler and the declared access", (name, def, access) => {
    expect(def).toMatchObject({ name, access });
    expect(typeof def.handler).toBe("function");
  });

  test.each<[string, () => unknown, RegExp]>([
    [
      "a name without colon",
      () => defineEntityWriteHandler("note", noteEntity, adminAccess),
      /<entity>:<verb>/,
    ],
    [
      "an empty entity part",
      () => defineEntityWriteHandler(":create", noteEntity, adminAccess),
      /missing the entity part/,
    ],
    [
      "an unknown write verb",
      () => defineEntityWriteHandler("note:archive", noteEntity, adminAccess),
      /Unknown verb "archive"/,
    ],
    [
      "a write verb on a query handler",
      () => defineEntityQueryHandler("note:create", noteEntity, adminAccess),
      /Unknown verb "create"/,
    ],
    [
      "restore without softDelete",
      () => defineEntityRestoreHandler("note", noteEntity, adminAccess),
      /restore is only valid/,
    ],
    [
      "restore without softDelete, naming the missing option,",
      () => defineEntityRestoreHandler("note", noteEntity, adminAccess),
      /softDelete: true/,
    ],
  ])("%s throws", (_case, define, message) => {
    expect(define).toThrow(message);
  });

  test("access is a required option: omitting it is a type error", () => {
    // @ts-expect-error access is required — no implicit openToAll.
    expect(() => defineEntityCreateHandler("note", noteEntity)).toThrow();
    expect(() =>
      // @ts-expect-error access is required — no implicit openToAll.
      defineProjectionQueryHandler("revenue:list", "showcase:projection:customer-revenue"),
    ).toThrow();
  });

  const listParams = { cursor: "abc", limit: 10, search: "y", sort: "title", sortDirection: "asc" };
  const listFilters = [{ field: "title", op: "eq", value: "x" }];
  test.each([
    ["create", createNote, { title: "x" }, true],
    ["create without required field", createNote, {}, false],
    ["create with a caller-chosen id", createNote, { title: "x", id }, true],
    ["create with a malformed id", createNote, { title: "x", id: "not-a-uuid" }, false],
    ["update", updateNote, { id, version: 1, changes: { title: "x" } }, true],
    ["update without version", updateNote, { id, changes: { title: "x" } }, false],
    ["update without changes", updateNote, { id, version: 1 }, false],
    ["delete", deleteNote, { id }, true],
    ["delete without id", deleteNote, {}, false],
    ["restore", restoreNote, { id }, true],
    ["restore without id", restoreNote, {}, false],
    ["detail", noteDetail, { id }, true],
    ["detail without id", noteDetail, {}, false],
    ["list without params", listNotes, {}, true],
    ["list with pagination, search and sort", listNotes, listParams, true],
    [
      "list with deleted rows and filters",
      listNotes,
      { includeDeleted: true, filters: listFilters },
      true,
    ],
    ["list with an unknown sort direction", listNotes, { sortDirection: "wrong" }, false],
  ])("schema of %s", (_case, def, payload, accepted) => {
    expect(def.schema.safeParse(payload).success).toBe(accepted);
  });

  // A consumer's private copy silently dropped fields when it drifted from the handler's schema.
  test("the list schema is the exported entityListSchema", () => {
    expect(listNotes.schema).toBe(entityListSchema);
  });
});

describe("agent risk of standard write handlers", () => {
  const withoutBody = { ...adminAccess, excludeFields: ["body"] };
  const described = { ...adminAccess, description: "Files a new note." };
  const prompt = promptEntity();
  const defaulted = promptEntity({ default: "system default prompt" });

  test.each<[string, WriteHandlerDef, "mid" | "high"]>([
    ["hard delete", deleteNote, "high"],
    ["described create", defineEntityCreateHandler("note", noteEntity, described), "mid"],
    [
      "create writing an instruction",
      defineEntityCreateHandler("prompt", prompt, adminAccess),
      "high",
    ],
    [
      "update writing an instruction",
      defineEntityUpdateHandler("prompt", prompt, adminAccess),
      "high",
    ],
    // The excluded field is still written with its default.
    [
      "create defaulting an instruction",
      defineEntityCreateHandler("prompt", defaulted, withoutBody),
      "high",
    ],
  ])("%s resolves to %s", (_case, def, risk) => {
    expect(resolveAgentExposure(def, "write").risk).toBe(risk);
  });

  test.each([
    ["soft delete", defineEntityDeleteHandler("note", softNote, adminAccess)],
    ["update excluding the instruction", defineEntityUpdateHandler("prompt", prompt, withoutBody)],
  ])("%s keeps its agent hints untouched and resolves to mid", (_case, def) => {
    expect(def.agent).toBeUndefined();
    expect(resolveAgentExposure(def, "write").risk).toBe("mid");
  });

  test("a hard delete keeps other hints while the risk is forced to high", () => {
    const hidden = { ...adminAccess, agent: { expose: false } };
    const declared = { ...adminAccess, agent: { risk: "high" } } as const;
    expect(defineEntityDeleteHandler("note", noteEntity, hidden).agent).toEqual({
      expose: false,
      risk: "high",
    });
    expect(defineEntityDeleteHandler("note", noteEntity, declared).agent).toEqual({ risk: "high" });
  });

  test("declaring a lower risk than high throws", () => {
    const mid = { ...adminAccess, agent: { risk: "mid" } } as const;
    expect(() => defineEntityDeleteHandler("note", noteEntity, mid)).toThrow(
      /agent\.risk must be "high"/,
    );
    expect(() => defineEntityUpdateHandler("prompt", prompt, mid)).toThrow(
      /agent\.risk must be "high"/,
    );
  });
});

describe("createEntityExecutor", () => {
  test("returns a drizzle table plus an executor bound to it", () => {
    const { table, executor } = createEntityExecutor(noteEntity);
    // The event-store executor keys on the id column.
    expect(table?.["id"]).toBeDefined();
    for (const verb of ["create", "update", "delete", "detail", "list"] as const) {
      expect(typeof executor[verb]).toBe("function");
    }
    expect(typeof createEntityExecutor(softNote).executor.restore).toBe("function");
  });
});

describe("defineProjectionQueryHandler", () => {
  const projection = "showcase:projection:customer-revenue";
  type Options = Parameters<typeof defineProjectionQueryHandler>[2];
  const revenue = (options: Omit<Options, "access"> = {}) =>
    defineProjectionQueryHandler("revenue:list", projection, { ...anyUser, ...options });
  async function run(def: ReturnType<typeof revenue>) {
    const rows = [{ customer: "a", totalCents: 100 }];
    const queryProjection = mock().mockResolvedValue(rows);
    const event = { type: "revenue:list", user: createTestUser(), payload: {} };
    const ctx = Object.assign(buildMinimalCtx(), { dispatch: { queryProjection } });
    expect(await def.handler(event, ctx)).toBe(rows);
    return queryProjection;
  }

  test("forwards name and access, takes no payload and returns the projection's rows", async () => {
    const def = revenue();
    expect(def).toMatchObject({ name: "revenue:list", access: ANY_USER });
    expect(def.escapeHatch).toBeUndefined();
    expect(def.schema.safeParse({}).success).toBe(true);
    expect(await run(def)).toHaveBeenCalledWith(projection, undefined);
  });

  const hatch = { reason: "cross-tenant revenue analytics", grants: ["systemIdentity"] } as const;
  test.each<[string, Omit<Options, "access">, Options["escapeHatch"]]>([
    ["true", { unsafeAllTenants: true }, undefined],
    ["true plus escapeHatch", { unsafeAllTenants: true, escapeHatch: hatch }, hatch],
    ["{ reason }", { unsafeAllTenants: { reason: hatch.reason } }, hatch],
  ])("unsafeAllTenants: %s reaches the query", async (_case, options, escapeHatch) => {
    const def = revenue(options);
    expect(def.escapeHatch).toEqual(escapeHatch);
    expect(await run(def)).toHaveBeenCalledWith(projection, { unsafeAllTenants: true });
  });
});

describe("registerCrudHandlers", () => {
  type EntityCrudOptions = NonNullable<Parameters<typeof registerCrudHandlers>[2]>;
  function register(options?: EntityCrudOptions, entity: EntityDefinition = noteEntity) {
    const entities: Record<string, unknown> = {};
    const handlers: Record<string, WriteHandlerDef | QueryHandlerDef> = {};
    const registrar: EntityCrudRegistrar = {
      entity(definition) {
        entities[definition.name] = definition;
      },
      writeHandler(def) {
        handlers[def.name] = def;
      },
      queryHandler(def) {
        handlers[def.name] = def;
      },
    };
    registerCrudHandlers(registrar, entity, options);
    const handler = (verb: string) => {
      const def = handlers[`note:${verb}`];
      if (!def) throw new Error(`note:${verb} missing`);
      return def;
    };
    return { entities, names: Object.keys(handlers), handler };
  }
  const onlyWrites = { list: false, detail: false };
  const onlyReads = { create: false, update: false, delete: false, restore: false };

  test("registers entity and standard handlers, restore only with softDelete", () => {
    const options = { write: adminAccess, read: anyUser };
    const soft = register(options, softNote);
    const verbs = ["note:create", "note:update", "note:delete"];

    expect(soft.entities).toEqual({ note: softNote });
    expect(soft.names).toEqual([...verbs, "note:restore", "note:list", "note:detail"]);
    expect(soft.handler("create").access).toEqual(adminAccess.access);
    expect(soft.handler("list").access).toEqual(ANY_USER);
    expect(register(options).names).toEqual([...verbs, "note:list", "note:detail"]);
  });

  test("a verb set to false is skipped, registerEntity: false leaves the entity out", () => {
    const skipped = register({
      write: adminAccess,
      registerEntity: false,
      verbs: { ...onlyWrites, delete: false },
    });
    expect(skipped.names).toEqual(["note:create", "note:update"]);
    expect(skipped.entities).toEqual({});
  });

  test("missing access and restore without softDelete throw", () => {
    expect(() => register()).toThrow(/no access rule resolved/);
    expect(() => register({ verbs: { restore: true } })).toThrow(/softDelete/);
  });

  // Exposure is fail-closed: only described verbs reach the agent manifest.
  test("descriptions land on their verb only and drive agent exposure", () => {
    const { handler } = register({
      write: adminAccess,
      read: adminAccess,
      descriptions: { create: "Files a new note.", list: "Lists notes newest first." },
    });

    expect(handler("create").description).toBe("Files a new note.");
    expect(handler("list").description).toBe("Lists notes newest first.");
    expect(handler("update").description).toBeUndefined();
    expect(handler("detail").description).toBeUndefined();
    expect(resolveAgentExposure(handler("create"), "write").expose).toBe(true);
    expect(resolveAgentExposure(handler("list"), "query").expose).toBe(true);
    expect(resolveAgentExposure(handler("update"), "write").expose).toBe(false);
    expect(resolveAgentExposure(handler("detail"), "query").expose).toBe(false);
  });

  test("a per-verb description wins over the write fallback", () => {
    const { handler } = register({
      write: { ...adminAccess, description: "Shared write text." },
      descriptions: { create: "Files a new note." },
      verbs: onlyWrites,
    });
    expect(handler("create").description).toBe("Files a new note.");
    expect(handler("update").description).toBe("Shared write text.");
  });

  test("a per-verb agent hint raises the risk of that verb only", () => {
    const { handler } = register(
      {
        write: { ...adminAccess, description: "Writes notes." },
        agents: { delete: { risk: "high" } },
        verbs: onlyWrites,
      },
      softNote,
    );
    expect(resolveAgentExposure(handler("delete"), "write").risk).toBe("high");
    expect(resolveAgentExposure(handler("create"), "write").risk).toBe("mid");
    expect(resolveAgentExposure(handler("update"), "write").risk).toBe("mid");
  });

  const exposed = { ...adminAccess, agent: { expose: true } };
  test.each<[string, EntityCrudOptions, object]>([
    [
      "delete",
      { write: exposed, agents: { delete: { risk: "high" } }, verbs: onlyWrites },
      { expose: true, risk: "high" },
    ],
    [
      "list",
      { read: exposed, agents: { list: { risk: "low" } }, verbs: onlyReads },
      { expose: true, risk: "low" },
    ],
  ])("the per-verb agent hint of %s merges into the shared one", (verb, options, agent) => {
    expect(register(options).handler(verb).agent).toEqual(agent);
  });
});
