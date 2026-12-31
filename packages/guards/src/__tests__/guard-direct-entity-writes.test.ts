// The guard only allows a tx write inside an event-sourcing apply (defineApply or a registered
// projection); a `db.transaction(async (tx) => ...)` sub-transaction is a bypass and blocks.

import { describe, expect, test } from "bun:test";
import { relative } from "node:path";
import type { Project } from "ts-morph";
import {
  collectEntityProjectionTables,
  collectEsTables,
  collectProjectionTables,
  isExcludedFromDirectWriteScan,
} from "../_lib/es-tables";
import { scanFiles } from "../_lib/scan-scope";
import { guard, scanDirectWrites } from "../guard-direct-entity-writes";
import { fixtureRoot } from "./parent-workspace-fixture";
import { memoryProject, useTempDirs } from "./source-fixtures";

// Declared inline so symbol resolution works without a tsconfig or cross-file imports.
const SINGLE_FILE_PRELUDE = `
declare const t: unknown;
declare function createEventStoreExecutor(t: unknown, e: unknown, opts: unknown): unknown;
export const fooTable = t;
export const fooEntity = t;
export const crud = createEventStoreExecutor(fooTable, fooEntity, { entityName: "foo" });
`;

// r.entity and buildEntityTable are linked through the shared `fooEntity` symbol, NOT through the
// name string (cf. sessions' "user-session" vs "user_session").
const ENTITY_PRELUDE = `
declare const t: unknown;
declare function buildEntityTable(e: unknown, options?: unknown): unknown;
declare function updateMany(db: unknown, table: unknown, set: unknown, where: unknown): unknown;
declare function insertOne(db: unknown, table: unknown, row: unknown): unknown;
export const fooEntity = t;
export const fooTable = buildEntityTable(fooEntity);
`;

const setupEntity = (call: string): string => `
function setup(r: { entity: (...args: unknown[]) => void }) { ${call} }
`;
const REGISTERED_ENTITY = setupEntity('r.entity({ name: "foo", ...fooEntity });');
const EXECUTOR_DECLARATION = `
declare const e: unknown;
declare function createEntityExecutor(e: unknown): { executor: unknown; table: unknown };
`;

function hitsOf(project: Project, path: string, collect = collectEsTables) {
  return scanDirectWrites(project.getSourceFileOrThrow(path), collect(project.getSourceFiles()));
}

const hitsInFoo = (source: string, collect = collectEsTables) =>
  hitsOf(memoryProject({ "/repo/foo.ts": source }), "/repo/foo.ts", collect);

function writeThrough(project: Project, files: Record<string, string>): Project {
  for (const [file, text] of Object.entries(files)) {
    project.getFileSystem().writeFileSync(file, text);
  }
  return project;
}

type ExpectedHit = { kind?: string; receiver?: string; op?: string; table?: string };

describe("collectEsTables", () => {
  test("finds fooTable as an ES table via the createEventStoreExecutor call", () => {
    const project = memoryProject({ "/repo/foo.ts": SINGLE_FILE_PRELUDE });
    const ids = [...collectEsTables(project.getSourceFiles())];
    expect(ids).toHaveLength(1);
    expect(ids[0]).toContain("/repo/foo.ts");
    expect(ids[0]).toContain("fooTable");
  });

  test("finds the table destructured from createEntityExecutor, renamed or not", () => {
    const project = memoryProject({
      "/repo/foo.ts": `${EXECUTOR_DECLARATION}
        export const { executor: fooExecutor, table: fooTable } = createEntityExecutor(e);
        export const { table: barTable } = createEntityExecutor(e);
        export const { table } = createEntityExecutor(e);
        export const whole = createEntityExecutor(e);
      `,
    });
    const names = [...collectEsTables(project.getSourceFiles())].map((id) => id.split("::")[1]);
    expect(names.sort()).toStrictEqual(["barTable", "fooTable"]);
  });

  test("a catalog lists a table that is exported through destructuring", () => {
    const files = {
      "/repo/pkg/package.json": "{}",
      "/repo/pkg/src/foo.ts": `${EXECUTOR_DECLARATION}
        export const { executor: fooExecutor, table: fooTable } = createEntityExecutor(e);
      `,
    };
    const project = writeThrough(memoryProject(files), files);
    guard.writeBaseline?.(project.getSourceFiles());
    const catalog = project.getFileSystem().readFileSync("/repo/pkg/kumiko-es-tables.json");
    expect(catalog).toContain('"fooTable"');
  });

  test("ignores calls that are not createEventStoreExecutor", () => {
    const project = memoryProject({
      "/repo/foo.ts": `
        declare const t: unknown;
        export const fooTable = t;
        declare function somethingElse(t: unknown): unknown;
        export const x = somethingElse(fooTable);
      `,
    });
    expect(collectEsTables(project.getSourceFiles()).size).toBe(0);
  });
});

describe("collectEntityProjectionTables", () => {
  const collected = (body: string): string[] => {
    const project = memoryProject({ "/repo/foo.ts": `${ENTITY_PRELUDE}${body}` });
    return [...collectEntityProjectionTables(project.getSourceFiles())].sort();
  };
  const TABLE = "/repo/foo.ts::fooTable";

  test.each<[string, string]>([
    ["r.entity linked via the shared entity symbol (not the name)", REGISTERED_ENTITY],
    [
      "r.entity with an explicit backingTable",
      setupEntity('r.entity({ name: "foo", ...fooEntity, backingTable: fooTable });'),
    ],
    ["the one-argument r.entity(entityDef)", setupEntity("r.entity(fooEntity);")],
    ["a constant name", setupEntity("r.entity({ name: FOO_NAME, ...fooEntity });")],
    ["a shorthand name", setupEntity("const name = 'foo'; r.entity({ name, ...fooEntity });")],
    ["no name property (the entity carries it)", setupEntity("r.entity({ ...fooEntity });")],
  ])("collects the table for %s", (_name, body) => {
    expect(collected(`declare const FOO_NAME: string;${body}`)).toEqual([TABLE]);
  });

  test("collects the backingTable override of a nameless r.entity", () => {
    const body = setupEntity("r.entity({ ...fooEntity, backingTable: fooArchiveTable });");
    expect(collected(`export const fooArchiveTable = t;${body}`)).toEqual([
      "/repo/foo.ts::fooArchiveTable",
      TABLE,
    ]);
  });

  test.each<[string, string]>([
    [
      "r.unmanagedTable(deriveEntityTableMeta(...)), the fix path",
      `declare function deriveEntityTableMeta(name: string, e: unknown): unknown;
       function setup(r: { unmanagedTable: (m: unknown, o: unknown) => void }) {
         r.unmanagedTable(deriveEntityTableMeta("foo", fooEntity), { reason: "read_side.foo" });
       }`,
    ],
    [
      "an inline r.crud definition that is not statically resolvable",
      "function setup(r: { crud: Function }) { r.crud({ fields: {} }, {}); }",
    ],
  ])("does not collect %s", (_name, body) => {
    expect(collected(body)).toEqual([]);
  });

  test("links r.crud(entityDef, options) to the table built from the same entityDef", () => {
    const project = memoryProject({
      "/repo/foo.ts": `${ENTITY_PRELUDE}
        function setup(r: { crud: Function }) { r.crud(fooEntity, {}); }
        async function bad(ctx: { db: unknown }) { await updateMany(ctx.db, fooTable, {}, {}); }
      `,
    });
    const tables = collectEntityProjectionTables(project.getSourceFiles());
    expect(tables.size).toBe(1);
    expect([...tables][0]).toContain("fooTable");
    const hits = hitsOf(project, "/repo/foo.ts", collectEntityProjectionTables);
    expect(hits).toMatchObject([{ kind: "non-tx-receiver" }]);
  });
});

describe("scanDirectWrites :: function form and aliased/namespace/method helpers", () => {
  const HELPERS_MODULE = `
    export declare function updateMany(db: unknown, table: unknown, s: unknown, w: unknown): void;
    export declare function insertOne(db: unknown, table: unknown, row: unknown): void;
  `;
  const hitsWithBody = (body: string) =>
    hitsOf(
      memoryProject({
        "/repo/q.ts": HELPERS_MODULE,
        "/repo/foo.ts": `${ENTITY_PRELUDE}${REGISTERED_ENTITY}${body}`,
      }),
      "/repo/foo.ts",
      collectEntityProjectionTables,
    );
  const inBad = (decls: string, statements: string): string =>
    `${decls}\nasync function bad(ctx: { db: unknown }) { ${statements} }`;

  test.each<[string, string, ExpectedHit[]]>([
    [
      "updateMany(ctx.db, ...) on an r.entity table",
      inBad("", 'await updateMany(ctx.db, fooTable, { authorId: null }, { id: "x" });'),
      [{ kind: "non-tx-receiver", receiver: "ctx.db", op: "update", table: "fooTable" }],
    ],
    [
      "a multi-line receiver reported whitespace-free",
      inBad("", "await insertOne(\n ctx\n .db,\n fooTable,\n {},\n );"),
      [{ receiver: "ctx.db" }],
    ],
    [
      "namespace call queries.updateMany(db, table) takes the table second",
      inBad(
        "declare const queries: { updateMany: Function };",
        "await queries.updateMany(ctx.db, fooTable, {}, {});",
      ),
      [{ receiver: "ctx.db", op: "update", table: "fooTable" }],
    ],
    [
      "method form db.insertOne(table) and ctx.db.updateMany(table)",
      `declare const db: { insertOne: Function };
       declare const ctx: { db: { updateMany: Function } };
       async function bad() {
         await db.insertOne(fooTable, {});
         await ctx.db.updateMany(fooTable, {});
       }`,
      [
        { receiver: "db", op: "insert" },
        { receiver: "ctx.db", op: "update" },
      ],
    ],
  ])("BLOCK: %s", (_name, body, expected) => {
    expect(hitsWithBody(body)).toMatchObject(expected);
  });

  test("BLOCK: import { updateMany as um }; um(db, fooTable, ...)", () => {
    const project = memoryProject({
      "/repo/q.ts": HELPERS_MODULE,
      "/repo/foo.ts": `
        declare const t: unknown;
        declare function buildEntityTable(e: unknown, options?: unknown): unknown;
        export const fooEntity = t;
        export const fooTable = buildEntityTable(fooEntity);
        import { updateMany as um } from "./q";
        declare const ctx: { db: unknown };
        export async function bad() { await um(ctx.db, fooTable, {}, {}); }
        export ${REGISTERED_ENTITY.trim()}
      `,
    });
    expect(hitsOf(project, "/repo/foo.ts", collectEntityProjectionTables)).toMatchObject([
      { op: "update", table: "fooTable", kind: "non-tx-receiver" },
    ]);
  });

  test.each<[string, string]>([
    [
      "insertOne(tx, ...) inside an r.projection apply",
      `function proj(r: { projection: Function }) {
         r.projection({
           name: "foo-proj",
           apply: async (event: { payload: unknown }, tx: unknown) => {
             await insertOne(tx, fooTable, event.payload);
           },
         });
       }`,
    ],
    [
      "queries.insertOne(tx, ...) inside an r.projection apply",
      `declare const queries: { insertOne: Function };
       function proj(r: { projection: Function }) {
         r.projection({
           name: "foo-proj",
           apply: async (event: { payload: unknown }, tx: unknown) => {
             await queries.insertOne(tx, fooTable, event.payload);
           },
         });
       }`,
    ],
    [
      "an unrelated helper-named method that names no ES table",
      `declare const cache: { insertOne: (key: string, value: unknown) => void };
       function ok() { cache.insertOne("fooTableKey", {}); }`,
    ],
  ])("ALLOW: %s", (_name, body) => {
    expect(hitsWithBody(body)).toEqual([]);
  });
});

describe("scanDirectWrites :: receivers on an executor table", () => {
  const DB = "declare const db: { delete: (t: unknown) => Promise<void> };";

  test.each<[string, string, ExpectedHit[]]>([
    [
      "db.update(fooTable) in production code",
      'async function bad(db: any) { await db.update(fooTable).set({ name: "x" }); }',
      [{ kind: "non-tx-receiver", receiver: "db", op: "update" }],
    ],
    [
      "ctx.db.insert(fooTable) in production code",
      'async function bad(ctx: any) { await ctx.db.insert(fooTable).values({ name: "x" }); }',
      [{ kind: "non-tx-receiver", receiver: "ctx.db" }],
    ],
    [
      "only the ES-table write next to map.delete and a non-ES table write",
      `declare const barTable: unknown;
       ${DB}
       const seen = new Map<string, number>();
       export async function mixed(key: string) {
         seen.delete(key);
         await db.delete(barTable);
         await db.delete(fooTable);
       }`,
      [{ table: "fooTable" }],
    ],
    [
      "a cast-wrapped table argument",
      `${DB} export const run = () => db.delete(fooTable as unknown);`,
      [{}],
    ],
    [
      "tx.update inside db.transaction(...), a sub-tx and no apply",
      `async function bad(db: any) {
         await db.transaction(async (tx: any) => {
           await tx.update(fooTable).set({ name: "x" });
         });
       }`,
      [{ kind: "tx-outside-apply", receiver: "tx" }],
    ],
    [
      "tx.delete in an arbitrary helper function",
      "async function helper(tx: any) { await tx.delete(fooTable); }",
      [{ kind: "tx-outside-apply" }],
    ],
    // Only the exact tx/trx/handle names reach the apply path, any other name blocks at once.
    [
      "innerTx nested inside an apply",
      `function setup(r: { projection: Function }) {
         r.projection({
           name: "foo-proj",
           apply: async (event: unknown, tx: any) => {
             await tx.raw.transaction(async (innerTx: any) => {
               await innerTx.insert(fooTable).values({ name: "nested" });
             });
           },
         });
       }`,
      [{ receiver: "innerTx", kind: "non-tx-receiver" }],
    ],
  ])("BLOCK: %s", (_name, body, expected) => {
    expect(hitsInFoo(`${SINGLE_FILE_PRELUDE}${body}`)).toMatchObject(expected);
  });

  test.each<[string, string]>([
    [
      "tx.insert in r.projection({ apply }) as a direct value",
      `function setup(r: { projection: Function }) {
         r.projection({
           name: "foo-proj",
           apply: async (event: any, tx: any) => {
             await tx.insert(fooTable).values({ name: event.payload.name });
           },
         });
       }`,
    ],
    [
      "tx.insert in a nested r.projection apply map",
      `function setup(r: { projection: Function }) {
         r.projection({
           name: "foo-proj",
           apply: {
             "foo.created": async (event: any, tx: any) => {
               await tx.insert(fooTable).values({ name: event.payload.name });
             },
           },
         });
       }`,
    ],
    [
      "tx.update inside defineApply(...)",
      `declare function defineApply(fn: (event: any, tx: any) => Promise<void>): unknown;
       const apply = defineApply(async (event, tx) => {
         await tx.update(fooTable).set({ name: event.payload.name });
       });`,
    ],
  ])("ALLOW: %s", (_name, body) => {
    expect(hitsInFoo(`${SINGLE_FILE_PRELUDE}${body}`)).toEqual([]);
  });

  test("ALLOW: a file that never mentions an ES table name has no hits", () => {
    const project = memoryProject({
      "/repo/foo.ts": SINGLE_FILE_PRELUDE,
      "/repo/other.ts": `
        declare const barTable: unknown;
        ${DB}
        export const run = () => db.delete(barTable);
      `,
    });
    expect(hitsOf(project, "/repo/other.ts")).toEqual([]);
  });
});

describe("scanDirectWrites :: apply must belong to a projection registration", () => {
  const APPLY = "async (event: unknown, tx: any) => { tx.insert(fooTable); }";
  const hitsOfSetup = (body: string) =>
    hitsInFoo(`${SINGLE_FILE_PRELUDE}
      declare const r: {
        projection: Function;
        multiStreamProjection: Function;
        extendEntityProjection: Function;
      };
      declare const other: { register: Function };
      ${body}
    `);

  test.each<[string, string]>([
    ["an apply property of any other object", `other.register({ apply: ${APPLY} });`],
    ["a nested apply map of any other object", `other.register({ apply: { "x": ${APPLY} } });`],
    ["a bare object never registered as a projection", `export const def = { apply: ${APPLY} };`],
  ])("BLOCK: %s", (_name, body) => {
    expect(hitsOfSetup(body).map((hit) => hit.kind)).toEqual(["tx-outside-apply"]);
  });

  test.each<[string, string]>([
    ["multiStreamProjection", `r.multiStreamProjection({ name: "m", apply: ${APPLY} });`],
    ["extendEntityProjection", `r.extendEntityProjection("foo", { apply: { "x": ${APPLY} } });`],
    [
      "a definition hoisted into a variable passed to r.projection",
      `const def = { name: "p", apply: ${APPLY} } as const; r.projection(def);`,
    ],
    [
      "a cast-wrapped definition object",
      `r.projection({ name: "p", apply: ${APPLY} } satisfies unknown);`,
    ],
  ])("ALLOW: %s", (_name, body) => {
    expect(hitsOfSetup(body)).toEqual([]);
  });
});

describe("scanDirectWrites :: table argument forms on an r.entity table", () => {
  const hitsFor = (body: string) =>
    hitsInFoo(
      `${ENTITY_PRELUDE}${REGISTERED_ENTITY}
        declare function deleteMany(db: unknown, table: unknown, where: unknown): Promise<void>;
        declare const tables: { foo: unknown };
        declare const db: { delete: (t: unknown) => void };
        ${body}`,
      collectEntityProjectionTables,
    );

  test.each([
    "fooTable as unknown",
    "(fooTable)",
    "fooTable!",
    "fooTable satisfies unknown",
    "<unknown>fooTable",
  ])("BLOCK: the wrapped table argument %s is unwrapped", (wrapped) => {
    const hits = hitsFor(`async function bad() { await deleteMany(db, ${wrapped}, {}); }`);
    expect(hits).toMatchObject([{ kind: "non-tx-receiver" }]);
  });

  test.each([
    "async function ok() { await deleteMany(db, tables.foo, {}); }",
    "function ok() { db.delete(tables.foo as unknown); }",
  ])("ALLOW: a computed table arg stays unresolved: %s", (body) => {
    expect(hitsFor(body)).toEqual([]);
  });

  test("BLOCK: tables.fooTable resolves through the property symbol", () => {
    const project = memoryProject({
      "/repo/tables.ts": `${ENTITY_PRELUDE}${REGISTERED_ENTITY}`,
      "/repo/use.ts": `
        import * as tables from "./tables";
        declare function updateMany(db: unknown, table: unknown, s: unknown, w: unknown): void;
        async function bad(ctx: { db: unknown }) {
          await updateMany(ctx.db, tables.fooTable, {}, {});
        }
      `,
    });
    const hits = hitsOf(project, "/repo/use.ts", collectEntityProjectionTables);
    expect(hits).toMatchObject([{ table: "fooTable" }]);
  });
});

describe("guard.run()", () => {
  const violationsOf = (source: string) =>
    guard.run(memoryProject({ "/repo/foo.ts": source }).getSourceFiles()).violations;
  const isCanary = (violation: { message: string }) =>
    violation.message.includes("BLOCKED: guard found table writes");
  const PG_TABLE = "declare function pgTable(name: string, cols: unknown): unknown;";

  test("an entity-only repo reports the r.entity table write, not the canary", () => {
    const violations = violationsOf(`${ENTITY_PRELUDE}
      declare const db: any;
      ${REGISTERED_ENTITY}
      export async function directWrite() {
        await db.update(fooTable).set({ name: "x" }).where({});
      }
    `);
    expect(violations.some(isCanary)).toBe(false);
    expect(violations.length).toBeGreaterThan(0);
  });

  const factoryApp = (statement: string): string => `
    declare function buildEntityTable(e: unknown): unknown;
    declare function insertOne(db: unknown, table: unknown, row: unknown): void;
    declare function updateMany(db: unknown, table: unknown, s: unknown, w: unknown): void;
    declare function deleteMany(db: unknown, table: unknown, w: unknown): void;
    declare function selectMany(db: unknown, table: unknown): unknown;
    declare const taskEntity: unknown;
    function setup(r: { crud: (...args: unknown[]) => void }) { r.crud(taskEntity, {}); }
    export const overviewQuery = (entity: unknown) => {
      const taskTable = buildEntityTable(entity);
      return (db: unknown) => ${statement};
    };
  `;

  test("reading a table a factory builds for an r.crud entity is no finding", () => {
    expect(violationsOf(factoryApp("selectMany(db, taskTable)"))).toEqual([]);
  });

  test.each([
    "insertOne(db, taskTable, {})",
    "updateMany(db, taskTable, {}, {})",
    "deleteMany(db, taskTable, {})",
  ])("a factory-built table of an r.crud app stays write-protected: %s", (statement) => {
    const violations = violationsOf(factoryApp(statement));
    expect(violations).toHaveLength(1);
    expect(violations.some(isCanary)).toBe(false);
  });

  test("a write on a catalog table of an installed package is a finding, not the canary", () => {
    const project = writeThrough(
      memoryProject({
        "/repo/consumer.ts": `
          import { listedTable } from "/node_modules/@x/pkg/src/t";
          export async function bad(db: { insert: Function }) { db.insert(listedTable); }
        `,
      }),
      {
        "/node_modules/@x/pkg/package.json": "{}",
        "/node_modules/@x/pkg/kumiko-es-tables.json": JSON.stringify([
          { module: "t", export: "listedTable" },
        ]),
        "/node_modules/@x/pkg/src/t.ts": "export const listedTable = {};",
      },
    );
    const violations = guard.run(project.getSourceFiles()).violations;
    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toContain("non-tx-receiver");
    expect(violations.some((v) => v.message.includes("BLOCKED"))).toBe(false);
  });

  test.each<[string, string]>([
    [
      "table writes present but no ES table resolvable",
      `${PG_TABLE}
       const someTable = pgTable("some", {});
       declare const db: any;
       export async function write() { await db.insert(someTable).values({ name: "x" }); }`,
    ],
    [
      "function-form updateMany without ES tables",
      `${PG_TABLE}
       declare function updateMany(db: unknown, table: unknown, s: unknown, w: unknown): void;
       const someTable = pgTable("some", {});
       declare const db: unknown;
       export async function write() { await updateMany(db, someTable, {}, {}); }`,
    ],
    [
      "tables.x access that write resolution cannot follow",
      `${PG_TABLE}
       export const tables = { someTable: pgTable("some", {}) };
       declare const db: any;
       export async function write() { await db.insert(tables.someTable).values({ name: "x" }); }`,
    ],
  ])("misconfiguration canary fires: %s", (_name, source) => {
    expect(violationsOf(source).some(isCanary)).toBe(true);
  });

  test.each<[string, string]>([
    [
      "map.delete/set.delete are not table writes",
      `const cache = new Map<string, number>();
       const seen = new Set<string>();
       export function evict(key: string, id: string) { cache.delete(key); seen.delete(id); }`,
    ],
    [
      "no ES tables and no table writes (kumiko-platform case)",
      `declare const fooTable: unknown;
       declare function somethingElse(t: unknown): unknown;
       export const x = somethingElse(fooTable);`,
    ],
  ])("no finding: %s", (_name, source) => {
    expect(violationsOf(source)).toHaveLength(0);
  });
});

describe("scanDirectWrites :: tables imported from another file", () => {
  const DEFINITION = `${SINGLE_FILE_PRELUDE}
    export const plainTable = t;
  `;
  const hitsInConsumer = (consumer: string, extra: Record<string, string> = {}) =>
    hitsOf(
      memoryProject({ "/repo/foo.ts": DEFINITION, ...extra, "/repo/consumer.ts": consumer }),
      "/repo/consumer.ts",
    );
  const insert = (table: string, params = ""): string =>
    `export async function f(${params}db: any) { await db.insert(${table}).values({}); }`;

  test.each<[string, string, string]>([
    ["a named import", 'import { fooTable } from "./foo";', "fooTable"],
    ["a renamed import", 'import { fooTable as t } from "./foo";', "t"],
    ["a renamed re-export through a barrel", 'import { barTable } from "./barrel";', "barTable"],
  ])("BLOCK: %s of an ES table", (_name, importLine, table) => {
    const hits = hitsInConsumer(`${importLine}\n${insert(table)}`, {
      "/repo/barrel.ts": `export { fooTable as barTable } from "./foo";`,
    });
    expect(hits).toMatchObject([{ table }]);
  });

  test.each<[string, string]>([
    ["a same-named parameter", insert("fooTable", "fooTable: unknown, ")],
    [
      "a same-named local variable",
      `declare const other: unknown;
       export async function ok(db: any) {
         const fooTable = other;
         await db.insert(fooTable).values({});
       }`,
    ],
    [
      "an imported table that is not event-sourced",
      `import { plainTable } from "./foo";
      ${insert("plainTable")}`,
    ],
  ])("ALLOW: %s", (_name, consumer) => {
    expect(hitsInConsumer(consumer)).toEqual([]);
  });
});

describe("scanDirectWrites :: tables from external packages (catalog)", () => {
  const MANIFEST = { "/node_modules/@x/pkg/package.json": "{}" };
  const CATALOG = {
    "/node_modules/@x/pkg/kumiko-es-tables.json": JSON.stringify([
      { module: "t", export: "listedTable" },
    ]),
  };
  const SOURCE = {
    "/node_modules/@x/pkg/src/t.ts": "export const listedTable = {}; export const otherTable = {};",
  };
  const DIST = {
    "/node_modules/@x/pkg/dist/t.d.ts":
      "export declare const listedTable: {}; export declare const otherTable: {};",
  };

  function externalHits(files: Record<string, string>, dir: "src" | "dist", table: string) {
    const project = memoryProject({
      "/repo/consumer.ts": `
        import { ${table} } from "/node_modules/@x/pkg/${dir}/t";
        export async function bad(db: { insert: Function }) { db.insert(${table}); }
      `,
    });
    writeThrough(project, files);
    return scanDirectWrites(project.getSourceFileOrThrow("/repo/consumer.ts"), new Set());
  }

  test("BLOCK: catalog table resolved to a package src path", () => {
    const hits = externalHits({ ...MANIFEST, ...CATALOG, ...SOURCE }, "src", "listedTable");
    expect(hits).toMatchObject([{ table: "listedTable" }]);
  });

  test("BLOCK: catalog table resolved to a published dist .d.ts path", () => {
    const hits = externalHits({ ...MANIFEST, ...CATALOG, ...DIST }, "dist", "listedTable");
    expect(hits).toHaveLength(1);
  });

  test.each<[string, Record<string, string>, string]>([
    ["a table that is not in the catalog", { ...MANIFEST, ...CATALOG, ...SOURCE }, "otherTable"],
    ["a package without a catalog", { ...MANIFEST, ...SOURCE }, "listedTable"],
  ])("ALLOW: %s", (_name, files, table) => {
    expect(externalHits(files, "src", table)).toHaveLength(0);
  });
});

describe("guard.run :: ES table catalog of the owning repo", () => {
  const OWNER_FILES = {
    "/repo/pkg/package.json": "{}",
    "/repo/pkg/src/foo.ts": SINGLE_FILE_PRELUDE,
  };
  const CATALOG_PATH = "/repo/pkg/kumiko-es-tables.json";
  const owner = (): Project => writeThrough(memoryProject(OWNER_FILES), OWNER_FILES);
  const violationsWith = (catalog?: { module: string; export: string }[]) => {
    const project = owner();
    if (catalog) writeThrough(project, { [CATALOG_PATH]: JSON.stringify(catalog) });
    return guard.run(project.getSourceFiles()).violations;
  };
  const FOO = { module: "foo", export: "fooTable" };

  test("up to date catalog: no finding", () => {
    expect(violationsWith([FOO])).toHaveLength(0);
  });

  test("missing catalog: finding with the rewrite command", () => {
    const violations = violationsWith();
    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toContain("missing: foo::fooTable");
    expect(violations[0]?.message).toContain("--write-baseline");
  });

  test("rewrite command uses the installed bin, not a framework-internal path", () => {
    const message = violationsWith()[0]?.message ?? "";
    expect(message).toContain("kumiko-guards guards --write-baseline");
    expect(message).not.toContain("packages/guards");
  });

  test("stale catalog: finding names the surplus entry", () => {
    const violations = violationsWith([FOO, { module: "gone", export: "goneTable" }]);
    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toContain("surplus: gone::goneTable");
  });

  test("writeBaseline writes the catalog the check then accepts", () => {
    const project = owner();
    guard.writeBaseline?.(project.getSourceFiles());
    expect(project.getFileSystem().readFileSync(CATALOG_PATH)).toContain('"fooTable"');
    expect(guard.run(project.getSourceFiles()).violations).toHaveLength(0);
  });
});

describe("r.projection tables", () => {
  const PROJECTION_PRELUDE = `
    declare const t: unknown;
    declare function buildEntityTable(e: unknown, options?: unknown): unknown;
    export const fooProjectionTable = buildEntityTable(t);
    declare const r: { projection: (d: unknown) => void };
    r.projection({ name: "foo", table: fooProjectionTable, apply: {} });
  `;

  test("collectProjectionTables finds the table of r.projection", () => {
    const project = memoryProject({ "/repo/foo.ts": PROJECTION_PRELUDE });
    expect([...collectProjectionTables(project.getSourceFiles())]).toEqual([
      "/repo/foo.ts::fooProjectionTable",
    ]);
  });

  test("BLOCK: write outside the apply; ALLOW: tx write inside the apply", () => {
    const hits = hitsInFoo(
      `${PROJECTION_PRELUDE}
        export async function sweep(db: any) { db.delete(fooProjectionTable); }
        declare const r2: { projection: (d: unknown) => void };
        r2.projection({
          name: "x",
          table: fooProjectionTable,
          apply: (event: unknown, tx: any) => { tx.insert(fooProjectionTable); },
        });
      `,
      collectProjectionTables,
    );
    expect(hits.map((hit) => hit.receiver)).toEqual(["db"]);
  });
});

describe("testing helper exclusion", () => {
  test.each<["framework" | "app", boolean, string]>([
    ["framework", true, "/repo/packages/testing/src/seed.ts"],
    ["framework", true, "/repo/packages/bundled-features/src/user/testing.ts"],
    ["framework", true, "/repo/packages/framework/src/testing/db.ts"],
    ["framework", true, "/repo/packages/bundled-features/src/user/testing/fixtures.ts"],
    ["framework", false, "/repo/src/testing/seed.ts"],
    ["framework", false, "/repo/src/features/orders/testing.ts"],
    ["framework", false, "/repo/apps/web/src/testing/helpers.ts"],
    ["framework", false, "/repo/src/features/orders/not-testing.ts"],
    ["framework", false, "/repo/packages/bundled-features/src/user/contesting.ts"],
    ["app", false, "/repo/packages/app/src/testing/seed.ts"],
    ["app", false, "/repo/packages/app/src/testing.ts"],
    ["app", false, "/repo/packages/testing/src/seed.ts"],
    ["app", true, "/repo/packages/app/src/seed.test.ts"],
    ["app", true, "/repo/src/view.test.tsx"],
    ["app", false, "/repo/src/view.tsx"],
  ])("in a %s repo, excluded=%p for %s", (kind, excluded, file) => {
    expect(isExcludedFromDirectWriteScan(file, kind)).toBe(excluded);
  });
});

describe("scan scope", () => {
  const tempDir = useTempDirs();
  function scanned(kind: "app" | "framework", sourceRoots: string[], rels: string[]): string[] {
    const files = Object.fromEntries(rels.map((rel) => [rel, "export const a = 1;\n"]));
    const dir = tempDir("direct-writes-", files);
    const root = fixtureRoot("repo", dir, { kind, sourceRoots, testGlobs: ["**/*.test.ts"] });
    return scanFiles(guard.scan, [root]).map((file) => relative(dir, file));
  }

  test("scripts/ and bin/ are scanned in an app repo whose manifest lists only src", () => {
    const rels = ["src/a.ts", "scripts/backfill.ts", "bin/cli.ts", "other/b.ts"];
    expect(scanned("app", ["src"], rels)).toEqual([
      "bin/cli.ts",
      "scripts/backfill.ts",
      "src/a.ts",
    ]);
  });

  test("scripts/, bin/ and packages/*/bin are scanned in the framework repo", () => {
    const rels = [
      "packages/x/src/a.ts",
      "packages/x/bin/cli.ts",
      "scripts/build.ts",
      "bin/kumiko.ts",
      "docs/d.ts",
    ];
    expect(scanned("framework", ["packages/*/src"], rels)).toEqual([
      "bin/kumiko.ts",
      "packages/x/bin/cli.ts",
      "packages/x/src/a.ts",
      "scripts/build.ts",
    ]);
  });

  test("seeds/ is scanned although the manifest lists only src and bin", () => {
    const rels = ["src/a.ts", "seeds/fix.ts", "seeds/_lib/runner.ts", "other/b.ts"];
    expect(scanned("app", ["src", "bin"], rels)).toEqual([
      "seeds/_lib/runner.ts",
      "seeds/fix.ts",
      "src/a.ts",
    ]);
  });

  test(".tsx files are scanned", () => {
    const files = scanned("app", ["src"], ["src/view.tsx", "src/view.test.tsx", "seeds/s.tsx"]);
    expect(files).toContain("src/view.tsx");
    expect(files).toContain("seeds/s.tsx");
  });
});
