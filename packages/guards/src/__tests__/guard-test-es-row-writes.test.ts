import { describe, expect, test } from "bun:test";
import {
  EVENTS_TABLE_WRITE_MESSAGE,
  RAW_SQL_MESSAGE,
  SEED_ROW_MESSAGE,
} from "../_lib/test-es-raw-writes";
import { guard } from "../guard-test-es-row-writes";
import { messagesOf, rootOf } from "./_rule-stage";

const TEST_FILE = "packages/bundled-features/src/x/__tests__/x.integration.test.ts";
const messages = (source: string, file = TEST_FILE) =>
  messagesOf(guard, { [`${process.cwd()}/${file}`]: source });

// noteTable is an entity table, plainTable is not, importedTable and otherTable are unknown.
const TABLES = `
import { buildEntityTable, insertMany, table } from "@cosmicdrift/kumiko-framework/db";
import { createEntity } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { deleteRows, seedRow, updateRows } from "@cosmicdrift/kumiko-testing/helpers";
import { importedTable } from "./schema";
declare const db: never;
declare const client: { unsafe(sql: string): Promise<void> };
declare const otherTable: { tableName: string };
const noteTable = buildEntityTable({} as never);
const plainTable = table("store_plain", {});
const PROJECT_TABLE = "rg_test_projects";
const projectEntity = createEntity({ name: "project", table: PROJECT_TABLE, fields: {} });
createEntity({ name: "memo", table: "rg_test_memos", fields: {} });
const storeEntity = createEntity({ name: "s", table: "rg_test_store", fields: {} });
const storeMeta = deriveEntityTableMeta(storeEntity, { source: "unmanaged" });
const LIVE_TABLE = "read_per_group";
const NOTE_TABLE = noteTable.tableName;
const TEAMS_TABLE = "rg_test_teams";
const PLAIN_NAME = plainTable.tableName;
`;
const run = (expression: string) => `${TABLES}export const a = () => ${expression};`;

describe("Test-ES-Row-Writes Guard: row helpers", () => {
  test("flags updateRows and deleteRows and names the event-store way", () => {
    const viaEventStore = expect.stringContaining("updateRowViaEventStore");
    expect(messages(run("updateRows(db, {} as never, {}, {})"))).toEqual([viaEventStore]);
    expect(messages(run("deleteRows(db, {} as never, {})"))).toHaveLength(1);
  });

  test("flags a call through a namespace import", () => {
    const source = `import * as helpers from "@cosmicdrift/kumiko-testing/helpers";
declare const db: never;
export const a = () => helpers.deleteRows(db, {} as never, {});`;
    expect(messages(source)).toHaveLength(1);
  });

  test.each([
    ["seedRow(db, noteTable, {})", SEED_ROW_MESSAGE],
    [`seedRow(db, noteTable, {}, { projectionOnly: " " })`, SEED_ROW_MESSAGE],
    ["insertMany(client as never, eventsTable, [])", EVENTS_TABLE_WRITE_MESSAGE],
  ])("flags %s", (expression, message) => {
    expect(messages(run(expression))).toEqual([message]);
  });

  test.each([
    `updateRows(db, {} as never, { version: 0 }, {}, { projectionOnly: "stale version race" })`,
    `{ const projectionOnly = "lost read table"; deleteRows(db, {} as never, {}, { projectionOnly }); }`,
    `seedRow(db, noteTable, {}, { projectionOnly: "legacy row" })`,
    `{ const LEGACY = { projectionOnly: "legacy row" }; seedRow(db, noteTable, {}, LEGACY); }`,
    "seedRow(db, plainTable, {})",
    "seedRow(db, importedTable, {})",
  ])("allows %s", (expression) => {
    expect(messages(run(expression))).toEqual([]);
  });

  test("ignores a same-named local function without the testing import", () => {
    const source = `function updateRows(rows: number[]) { return rows; }
export const a = () => updateRows([1]);`;
    expect(messages(source)).toEqual([]);
  });

  test("allows an allowlisted file", () => {
    const allowlisted =
      "packages/bundled-features/src/inbound-mail-foundation/__tests__/watch-supervisor.integration.test.ts";
    expect(messages(run("deleteRows(db, {} as never, {})"), allowlisted)).toEqual([]);
  });
});

describe("Test-ES-Row-Writes Guard: raw SQL", () => {
  test.each([
    `"DELETE FROM read_notes"`,
    `'UPDATE "read_notes" SET x = 1'`,
    "`DELETE FROM kumiko_events`",
    `"DELETE\\x20FROM kumiko_events WHERE true"`,
    `"INSERT INTO read_notes (id) VALUES (1)"`,
    `"TRUNCATE read_notes"`,
    `\`DELETE FROM "\${eventsTable.tableName}"\``,
    "`UPDATE \x24{noteTable.tableName} SET x = 1`",
    // Constants naming a table, and tables declared by createEntity in the file.
    "`INSERT INTO \x24{PROJECT_TABLE} (id) VALUES (1)`",
    '`UPDATE "\x24{LIVE_TABLE}" SET n = 1`',
    "`DELETE FROM \x24{NOTE_TABLE}`",
    "`TRUNCATE \x24{PROJECT_TABLE}`",
    `"DELETE FROM rg_test_memos"`,
    `'UPDATE "rg_test_projects" SET x = 1'`,
    `"TRUNCATE rg_test_memos, rg_test_projects"`,
    // Other spellings of a write.
    `"UPDATE public.read_notes SET x = 1"`,
    `'DELETE FROM "public"."read_notes"'`,
    `"UPDATE ONLY read_notes SET x = 1"`,
    `"DELETE FROM ONLY public.read_notes"`,
    `"MERGE INTO read_notes USING src ON true"`,
    `"COPY public.read_notes (id) FROM STDIN"`,
    // Emptying the events without the projection leaves the projection stale.
    `"TRUNCATE kumiko_events RESTART IDENTITY"`,
    `"TRUNCATE public.kumiko_events, kumiko_snapshots"`,
  ])("flags %s", (statement) => {
    expect(messages(run(`client.unsafe(${statement})`))).toEqual([RAW_SQL_MESSAGE]);
  });

  test.each([
    // The fixtures guard owns UPDATE kumiko_events.
    `"UPDATE kumiko_events SET type = 'x'"`,
    `"DELETE FROM store_jobs"`,
    "`DELETE FROM \x24{otherTable.tableName}`",
    `"SELECT * FROM read_notes"`,
    "`INSERT INTO \x24{TEAMS_TABLE} (id) VALUES (1)`",
    "`DELETE FROM \x24{PLAIN_NAME}`",
    `"DELETE FROM rg_test_projects_archive"`,
    "`TRUNCATE \x24{PROJECT_TABLE}, kumiko_events`",
    "`SELECT * FROM \x24{PROJECT_TABLE}`",
    // Derived as unmanaged, so it has no events.
    `"UPDATE rg_test_store SET x = 1"`,
    `"COPY public.read_notes TO STDOUT"`,
    `"SELECT * FROM public.read_notes"`,
    `"UPDATE ONLY public.store_counters SET n = 1"`,
  ])("allows %s", (statement) => {
    expect(messages(run(`client.unsafe(${statement})`))).toEqual([]);
  });

  test("allows TRUNCATE kumiko_events in a pure event-store test without projections", () => {
    const source = `declare const client: { unsafe(sql: string): Promise<void> };
export const a = () => client.unsafe("TRUNCATE kumiko_events, kumiko_snapshots RESTART IDENTITY");`;
    expect(messages(source)).toEqual([]);
  });

  test("a projection's apply handler may write its own table, never the events table", () => {
    const applying = (statement: string) =>
      messages(`${TABLES}export const projection = {
  apply: { "note.created": async () => client.unsafe("${statement}") },
};`);
    const ownCount = "INSERT INTO read_note_counts (n) VALUES (1)";
    expect(applying(ownCount)).toEqual([]);
    expect(applying("UPDATE read_note_counts SET n = n + 1")).toEqual([]);
    expect(messages(run(`client.unsafe("${ownCount}")`))).toEqual([RAW_SQL_MESSAGE]);
    expect(applying("INSERT INTO kumiko_events (id) VALUES (1)")).toEqual([RAW_SQL_MESSAGE]);
    expect(applying("DELETE FROM kumiko_events")).toEqual([RAW_SQL_MESSAGE]);
    expect(applying("TRUNCATE kumiko_events")).toEqual([RAW_SQL_MESSAGE]);
  });
});

describe("Test-ES-Row-Writes Guard: consumer repo", () => {
  const appMessages = (expression: string) => {
    const source = `
import { asRawClient, buildEntityTable } from "@cosmicdrift/kumiko-framework/db";
import { eventsTable as events } from "@cosmicdrift/kumiko-framework/event-store";
import { clearTables, deleteRows, seedRow } from "@cosmicdrift/kumiko-testing/helpers";
declare const stack: { db: never };
declare const goldenTable: string;
const noteTable = buildEntityTable({} as never);
const raw = asRawClient(stack.db);
export const a = (x: string) => ${expression};`;
    const app = "/virtual/app";
    const file = `${app}/src/__tests__/share.integration.test.ts`;
    return messagesOf(guard, { [file]: source }, [rootOf("app", app)]);
  };

  test.each([
    [
      `raw.unsafe(\`UPDATE "read_share_tokens" SET "version" = 0 WHERE "id" = $1\`, [1])`,
      RAW_SQL_MESSAGE,
    ],
    ["raw.unsafe(`INSERT INTO read_share_tokens (id) VALUES ($1)`, [1])", RAW_SQL_MESSAGE],
    [`raw.unsafe("DELETE FROM read_share_tokens")`, RAW_SQL_MESSAGE],
    [`asRawClient(stack.db).unsafe('TRUNCATE TABLE "read_users"')`, RAW_SQL_MESSAGE],
    ["raw.unsafe(`INSERT INTO \x24{noteTable.tableName} (id) VALUES (1)`)", RAW_SQL_MESSAGE],
    ['raw.unsafe(`TRUNCATE "\x24{noteTable.tableName}" RESTART IDENTITY`)', RAW_SQL_MESSAGE],
    // No reason excuses a row write on the events table.
    [
      `deleteRows(stack.db, events, {}, { projectionOnly: "drop one event" })`,
      EVENTS_TABLE_WRITE_MESSAGE,
    ],
    ["seedRow(stack.db, events, {})", EVENTS_TABLE_WRITE_MESSAGE],
  ])("flags %s", (expression, message) => {
    expect(appMessages(expression)).toEqual([message]);
  });

  test.each([
    "raw.unsafe(`ALTER TABLE \x24{goldenTable} RENAME TO \x24{goldenTable}_offline`)",
    'raw.unsafe(`TRUNCATE "read_pattern_files", "read_apps", "kumiko_events" RESTART IDENTITY CASCADE`)',
    "raw.unsafe(`TRUNCATE \x24{events.tableName}, read_users`)",
    `raw.unsafe("CREATE TABLE read_scratch (id int)")`,
    "`min-w-0 truncate \x24{x}`",
    `seedRow(stack.db, noteTable, {}, { projectionOnly: "legacy row" })`,
    `deleteRows(stack.db, noteTable, {}, { projectionOnly: "lost read table" })`,
    "clearTables(stack.db, [noteTable, events])",
  ])("allows %s", (expression) => {
    expect(appMessages(expression)).toEqual([]);
  });
});
