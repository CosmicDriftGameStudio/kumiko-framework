import { beforeAll, describe, expect, test } from "bun:test";
import { generateId, parseCsv } from "@cosmicdrift/kumiko-framework/utils";
import { buildDateRangePayload, resolveDateRangeFacets } from "@cosmicdrift/kumiko-renderer";
import {
  colleagueOf,
  userOfNewTenant,
  withoutAmbientTemporal,
} from "@cosmicdrift/kumiko-testing/helpers";
import { seedUser } from "../../user/seeding.ts";
import { createAuditFeature } from "../feature.ts";
import { AUDIT_EXPORT_TOO_MANY_ROWS_KEY } from "../handlers/export.query.ts";
import { AUDIT_LOG_SCREEN_ID, AuditQueries } from "../web/constants.ts";
import { auditSuite, EXPORT_LIMIT } from "./audit-stage.ts";

const { stack, as } = auditSuite();

const namesOf = ({ rows }: Awaited<ReturnType<ReturnType<typeof as>["list"]>>) =>
  rows.map(({ payload }) => payload?.["name"]);

describe("audit list", () => {
  test("answers the events of one entity with their payload and actor, newest first", async () => {
    const admin = as();
    const id = await admin.createWidget("Auditable", "green");
    await admin.createWidget("Other");
    await admin.write("widget:update", { id, version: 1, changes: { color: "yellow" } });

    const { rows } = await admin.list({ aggregateId: id });

    const actor = { createdBy: admin.user.id, metadata: { userId: admin.user.id } };
    expect(rows).toMatchObject([
      {
        type: "widget.updated",
        aggregateId: id,
        payload: { changes: { color: "yellow" }, previous: { color: "green" } },
        ...actor,
      },
      {
        type: "widget.created",
        aggregateId: id,
        payload: { name: "Auditable", color: "green" },
        ...actor,
      },
    ]);
  });

  test.each([
    ["an inverted time range", { from: "2030-01-01T00:00:00Z", to: "2020-01-01T00:00:00Z" }],
    ["a cursor that is no number", { before: "not-a-number" }],
    [
      "a person filter that is no uuid",
      { filters: [{ field: "createdBy", op: "in", value: ["not-a-uuid"] }] },
    ],
  ])("refuses %s", async (_case, payload) => {
    expect(await as().outcome(AuditQueries.list, payload)).toBe("400 validation_error");
  });
});

describe("audit list filters", () => {
  const admin = as();
  const clerk = as(colleagueOf(admin.user, ["User"]));
  const outsider = as();
  const nameOfActor = new Map([
    [admin.user.id, "admin"],
    [clerk.user.id, "clerk"],
  ]);

  beforeAll(async () => {
    const id = await admin.createWidget();
    await admin.write("widget:update", { id, version: 1, changes: { color: "red" } });
    await outsider.createWidget();
    await admin.write("widget:delete", { id });
    await clerk.createWidget();
    await clerk.write("memo:create", { name: "Memo" });
  });

  const persons = (...actors: readonly { user: { id: string } }[]) => ({
    field: "createdBy",
    op: "in",
    value: actors.map(({ user }) => user.id),
  });
  const objects = (...value: readonly string[]) => ({ field: "aggregateType", op: "in", value });
  const byAdmin = ["widget.deleted admin", "widget.updated admin", "widget.created admin"];
  const byClerk = ["memo.created clerk", "widget.created clerk"];

  test.each([
    ["nothing: the whole own tenant", {}, [...byClerk, ...byAdmin]],
    ["event type updated", { eventType: "widget.updated" }, ["widget.updated admin"]],
    ["event type deleted", { eventType: "widget.deleted" }, ["widget.deleted admin"]],
    [
      "event type created",
      { eventType: "widget.created" },
      ["widget.created clerk", "widget.created admin"],
    ],
    ["part of an event type", { search: "idget.upd" }, ["widget.updated admin"]],
    ["a LIKE wildcard, taken literally", { search: "%" }, []],
    ["user id", { userId: clerk.user.id }, byClerk],
    ["one person", { filters: [persons(clerk)] }, byClerk],
    ["several persons", { filters: [persons(admin, clerk)] }, [...byClerk, ...byAdmin]],
    ["a person of another tenant", { filters: [persons(outsider)] }, []],
    ["object", { filters: [objects("widget")] }, ["widget.created clerk", ...byAdmin]],
    ["an object without events", { filters: [objects("dossier")] }, []],
    [
      "person and object",
      { filters: [persons(clerk), objects("widget")] },
      ["widget.created clerk"],
    ],
  ])("by %s", async (_case, payload, expected) => {
    const { rows } = await admin.list(payload);
    expect(rows.map((row) => `${row.type} ${nameOfActor.get(row.createdBy)}`)).toEqual(expected);
  });
});

describe("audit list time range", () => {
  const admin = as();

  // 21:59 and 22:00 UTC are 23:59 on the 14th and midnight of the 15th in Vienna.
  beforeAll(async () => {
    for (const [name, createdAt] of [
      ["before-window", "2020-06-01T12:00:00Z"],
      ["in-window-1", "2020-06-01T12:00:10Z"],
      ["in-window-2", "2020-06-01T12:00:20Z"],
      ["after-window", "2020-06-01T12:00:30Z"],
      ["late-on-the-14th", "2020-06-14T21:59:00Z"],
      ["just-after-midnight", "2020-06-14T22:00:00Z"],
    ] as const) {
      await admin.createWidgetAt(createdAt, name);
    }
  });

  const from = "2020-06-01T12:00:10Z";
  const inWindow = ["in-window-2", "in-window-1"];
  const midJune = ["just-after-midnight", "late-on-the-14th"];

  test.each([
    ["both bounds, inclusive", { from, to: "2020-06-01T12:00:20Z" }, inWindow],
    ["only from", { from }, [...midJune, "after-window", ...inWindow]],
    ["only to", { to: "2020-06-01T12:00:00Z" }, ["before-window"]],
  ])("%s", async (_case, bounds, expected) => {
    expect(namesOf(await admin.list(bounds))).toEqual(expected);
  });

  test("works without a global Temporal", async () => {
    const range = { from, to: "2020-06-01T12:00:20Z" };
    expect(namesOf(await withoutAmbientTemporal(() => admin.list(range)))).toEqual(inWindow);
  });

  // The bounds come from the live screen: the risk is turning a calendar day into an instant.
  test.each([
    [
      "one day includes 23:59 local time and ends before midnight",
      { "createdAt.from": ["2020-06-14"], "createdAt.to": ["2020-06-14"] },
      ["from", "to"],
      ["late-on-the-14th"],
    ],
    [
      "only a start day stays open at the end",
      { "createdAt.from": ["2020-06-10"] },
      ["from"],
      midJune,
    ],
  ])("the screen's date facet: %s", async (_case, picked, keys, expected) => {
    const screen = createAuditFeature().screens[AUDIT_LOG_SCREEN_ID];
    if (screen?.type !== "projectionList") throw new Error("expected a projectionList screen");
    const specs = resolveDateRangeFacets(screen.facets, (key) => key);
    expect(specs).toHaveLength(1);

    const bounds = buildDateRangePayload(specs, picked, "Europe/Vienna");

    expect(Object.keys(bounds).sort()).toEqual(keys);
    expect(namesOf(await admin.list(bounds))).toEqual(expected);
  });
});

describe("audit list paging", () => {
  const admin = as();
  beforeAll(async () => {
    for (let i = 0; i < 5; i++) await admin.createWidget(`W${i}`);
  });

  const newestFirst = [["W4", "W3"], ["W2", "W1"], ["W0"]];
  test.each([
    ["the default order", "before", {}, newestFirst],
    ["an explicit createdAt sort", "before", { sort: "createdAt" }, newestFirst],
    ["an ascending sort", "cursor", { sortDirection: "asc" }, [["W0", "W1"], ["W2", "W3"], ["W4"]]],
  ])("%s walks every event once and ends", async (_case, cursorKey, sort, expected) => {
    const pages: unknown[] = [];
    let cursor: string | null = null;
    do {
      const page: Awaited<ReturnType<typeof admin.list>> = await admin.list({
        limit: 2,
        ...sort,
        ...(cursor !== null && { [cursorKey]: cursor }),
      });
      pages.push(namesOf(page));
      cursor = page.nextBefore;
    } while (cursor !== null && pages.length < 10);

    expect(cursor).toBeNull();
    expect(pages).toEqual(expected);
  });
});

describe("audit export", () => {
  type Export = { fileName: string; csv: string };

  async function exportOf(reader: ReturnType<typeof as>, payload = {}) {
    const { fileName, csv } = await reader.read<Export>(AuditQueries.export, payload);
    const { records } = parseCsv(csv, { delimiter: "," });
    const [header, ...rows] = records.map(({ cells }) => cells);
    return { fileName, csv, header, rows };
  }

  /** A stored user, because the export writes the display name of the actor. */
  async function asNamed(displayName: string, tenantId = userOfNewTenant().tenantId) {
    const { id } = await seedUser(stack.db, { email: `${generateId()}@example.com`, displayName });
    return as({ id, tenantId, roles: ["Admin"] });
  }

  test("delivers a header and one row per event of the own tenant, no payload", async () => {
    const admin = as();
    const first = await admin.createWidget("payload-marker-name");
    await as().createWidget("foreign");
    const second = await admin.createWidget("payload-marker-name");

    const { fileName, csv, header, rows } = await exportOf(admin);

    expect(fileName).toMatch(/^audit-log-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(header).toEqual(["When (UTC)", "Event", "Object", "Aggregate ID", "Actor"]);
    expect(rows.map(([, ...cells]) => cells)).toEqual([
      ["widget.created", "widget", second, admin.user.id],
      ["widget.created", "widget", first, admin.user.id],
    ]);
    for (const [when] of rows) {
      expect(when).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/);
    }
    expect(csv).not.toContain("payload-marker-name");
    expect((await admin.list()).rows.map((row) => row.aggregateId)).toEqual([second, first]);
  });

  test("person and time range select the same events as the list", async () => {
    const anna = await asNamed("Anna Prüfer");
    const other = await asNamed("Other", anna.user.tenantId);
    await anna.createWidgetAt("2020-06-01T12:00:00Z", "before");
    const inRange = await anna.createWidgetAt("2020-06-02T12:00:00Z", "in-range-anna");
    await other.createWidgetAt("2020-06-02T13:00:00Z", "in-range-other");
    await anna.createWidgetAt("2020-06-04T12:00:00Z", "after");
    const selection = {
      from: "2020-06-02T00:00:00Z",
      to: "2020-06-03T00:00:00Z",
      filters: [{ field: "createdBy", op: "in", value: [anna.user.id] }],
    };

    const { fileName, rows } = await exportOf(other, selection);

    expect(fileName).toBe("audit-log-2020-06-02-2020-06-03.csv");
    expect(rows.map((cells) => cells.slice(3))).toEqual([[inRange, "Anna Prüfer"]]);
    expect(namesOf(await other.list(selection))).toEqual(["in-range-anna"]);
  });

  test("an actor name starting with = is protected against formula evaluation", async () => {
    const formula = await asNamed("=1+1");
    await formula.createWidget();
    expect((await exportOf(formula)).rows.map((cells) => cells[4])).toStrictEqual(["'=1+1"]);
  });

  test("a selection above the limit fails with a hint instead of cutting the file", async () => {
    const admin = as();
    for (let i = 0; i < EXPORT_LIMIT + 1; i++) await admin.createWidget();
    expect(await admin.outcome(AuditQueries.export)).toBe(`422 ${AUDIT_EXPORT_TOO_MANY_ROWS_KEY}`);
  });

  test("leaves an access entry with the row count", async () => {
    const admin = as();
    await admin.createWidget();
    const from = "2000-01-01T00:00:00Z";
    expect((await exportOf(admin, { from })).rows).toHaveLength(1);

    const { id: actorId, tenantId: subjectId } = admin.user;
    const entry = { subjectType: "audit-log", subjectId, actorId, details: { rows: 1, from } };
    expect((await admin.accessLog({ action: "export" })).rows).toMatchObject([entry]);
  });
});
