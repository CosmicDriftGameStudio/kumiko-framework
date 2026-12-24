import { beforeEach, describe, expect, test } from "bun:test";
import {
  emptyStackBeforeEachTest,
  setupTestStackForSuite,
} from "@cosmicdrift/kumiko-testing/helpers";
import type { SessionUser } from "../../../engine/index.ts";
import { createTestUser, TestUsers } from "../../../seeding/seed-users.ts";
import { generateId } from "../../../utils/index.ts";
import {
  ACCESS_DENIED,
  type ApiCall,
  inTurn,
  RATE_LIMITED,
  refusalOf,
  send,
  TENANT,
} from "../../__tests__/api-stage.ts";
import { EXPORT_RATE_LIMIT } from "../export-route.ts";
import {
  ADMIN_SCREEN,
  CREATE_CUSTOMER,
  CREATE_ITEM,
  dispatchOnlyExportFeature,
  exportFeature,
  LIST_SCREEN,
  OPEN_SCREEN,
  PLAIN_SCREEN,
  ROWS_SCREEN,
} from "./export-xlsx-fixture.ts";
import { readXlsx, type SheetCell } from "./read-xlsx.ts";

const { admin, user, otherTenant } = TestUsers;
const TITLES = { screen: LIST_SCREEN, columns: ["title"] };
const ACCESS_TOKEN = "export-access-token";
const tokenOwner: SessionUser = {
  id: "export-pat-user",
  tenantId: TENANT,
  roles: ["Admin"],
  pat: { tokenId: "export-pat-token", scopes: ["xl:read"], allowedQns: ["xl:query:*"] },
};

// The limit refills by elapsed time, and 60 exports on a slow runner take long enough for that,
// so it runs on a clock that only the tests move.
let rateLimitClock = 1_700_000_000_000;

const stack = setupTestStackForSuite(() => ({
  features: [exportFeature, dispatchOnlyExportFeature],
  authConfig: {
    membershipQuery: "xl:query:nonexistent",
    tokenVerifier: async (token) => (token === ACCESS_TOKEN ? tokenOwner : null),
  },
  rateLimitNowMs: () => rateLimitClock,
}));
emptyStackBeforeEachTest(stack);
beforeEach(() => {
  rateLimitClock += EXPORT_RATE_LIMIT.windowSeconds * 1000;
});

const ITEM = {
  title: "item",
  qty: 1,
  amount: { amount: 1, currency: "EUR" },
  dueOn: "2026-03-05",
  placedAt: "2026-03-05T13:30:00.000Z",
  status: "open",
  active: true,
  vaultKey: "s3cret-value",
};
const createItem = (fields: object = {}, owner = admin) =>
  stack.http.writeOk(CREATE_ITEM, { ...ITEM, ...fields }, owner);

const requestExport = (body: object, call: ApiCall = { as: admin }) =>
  send(stack, "POST /api/export/xlsx", { body, ...call });

async function exportSheet(body: object, call?: ApiCall) {
  const answer = await requestExport(body, call);
  expect(answer.status).toBe(200);
  return readXlsx(await answer.arrayBuffer());
}

const textsOf = (rows: readonly (readonly SheetCell[])[]) =>
  rows.map((row) => row.map(({ text }) => text));
const exportTexts = async (body: object, call?: ApiCall) =>
  textsOf((await exportSheet(body, call)).rows);

/** The point in time a date cell shows, as if its zone were UTC. */
function shownTime(cell: SheetCell | undefined): string {
  expect(cell).toMatchObject({ t: undefined, style: expect.any(String) });
  const dayZero = Date.UTC(1899, 11, 30);
  return new Date(Math.round(dayZero + Number(cell?.raw) * 86_400_000)).toISOString();
}

describe("the file", () => {
  test("has the columns the client asked for, in its order, with typed cells", async () => {
    await createItem({ title: "alpha", qty: 2, amount: { amount: 1050, currency: "EUR" } });
    const columns = Object.keys(ITEM);
    const answer = await requestExport({ screen: LIST_SCREEN, columns });
    expect(answer.status).toBe(200);
    expect(answer.headers.get("content-type")).toBe(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    expect(answer.headers.get("cache-control")).toBe("no-store");
    expect(answer.headers.get("content-disposition")).toMatch(
      /^attachment; filename="item-list-\d{4}-\d{2}-\d{2}\.xlsx"$/,
    );

    const { rows } = readXlsx(await answer.arrayBuffer());
    // vaultKey is sensitive, so the file has no column for it.
    const headers = ["Title", "Quantity", "Amount", "Due on", "Placed at", "Status", "Active"];
    expect(rows).toMatchObject([
      headers.map((text) => ({ t: "s", text })),
      [
        { t: "s", text: "alpha" },
        { t: undefined, raw: "2" },
        { t: undefined, raw: "10.5", style: expect.any(String) },
        { t: undefined, raw: "46086", style: expect.any(String) },
        { t: undefined, raw: "46086.5625", style: expect.any(String) },
        { t: "s", text: "Open" },
        { t: "b" },
      ],
    ]);
    expect(textsOf(rows).flat().join()).not.toContain("s3cret");
  });

  test("lacks a column the role may not read", async () => {
    await createItem({ title: "alpha", adminNote: "internal" });
    const body = { screen: LIST_SCREEN, columns: ["title", "adminNote"] };
    expect(await exportTexts(body, { as: user })).toEqual([["Title"], ["alpha"]]);
    expect(await exportTexts(body)).toEqual([
      ["Title", "Admin note"],
      ["alpha", "internal"],
    ]);
  });

  test("holds text that looks like a formula as text", async () => {
    await createItem({ title: "=1+1" });
    const { rows, hasFormula } = await exportSheet(TITLES);
    expect(rows[1]).toMatchObject([{ t: "s", text: "=1+1" }]);
    expect(hasFormula).toBe(false);
  });

  test("shows references by label, and by id when the target is gone", async () => {
    const createCustomer = async (name: string) =>
      (await stack.http.writeOk(CREATE_CUSTOMER, { name }, admin))["id"];
    const [acme, globex] = [await createCustomer("Acme"), await createCustomer("Globex")];
    const gone = "00000000-0000-4000-8000-0000000000aa";
    await createItem({ customer: acme, contacts: [acme, globex] });
    const body = { screen: LIST_SCREEN, columns: ["customer", "contacts"] };
    const { rows } = await exportSheet(body);
    expect(rows[1]).toMatchObject([
      { t: "s", text: "Acme" },
      { t: "s", text: "Acme, Globex" },
    ]);
    await createItem({ customer: gone });
    const customers = (await exportSheet({ ...body, columns: ["customer"] })).rows.slice(1).flat();
    expect(customers).toHaveLength(2);
    expect(customers).toContainEqual(expect.objectContaining({ t: "s", text: gone }));
  });

  test.each([
    ["the zone of the request", "Europe/Berlin", "2026-03-05T14:30:00.000Z"],
    ["UTC when that zone is invalid", "Not/AZone", "2026-03-05T13:30:00.000Z"],
  ])("shows timestamps in %s", async (_zone, timeZone, shown) => {
    await createItem();
    const { rows } = await exportSheet({ screen: LIST_SCREEN, columns: ["placedAt"], timeZone });
    expect(shownTime(rows[1]?.[0])).toBe(shown);
  });
});

describe("the rows", () => {
  test("follow the filters of the client, within the tenant", async () => {
    await createItem({ title: "alpha", qty: 5 });
    await createItem({ title: "beta", qty: 1 });
    await createItem({ title: "theirs", qty: 5 }, otherTenant);
    const filters = [{ field: "qty", op: "gt", value: 2 }];
    expect(await exportTexts({ ...TITLES, payload: { filters } })).toEqual([["Title"], ["alpha"]]);
    const all = await exportTexts(TITLES);
    expect(all.flat().sort()).toEqual(["Title", "alpha", "beta"]);
  });

  test("ignore paging, aggregate and a filter against that of the screen", async () => {
    await createItem({ title: "one" });
    await createItem({ title: "two" });
    await createItem({ title: "three", status: "paid" });
    const payload = {
      limit: 1,
      offset: 1,
      aggregate: { groupBy: "status" },
      filter: { field: "status", op: "eq", value: "paid" },
      sort: "title",
    };
    expect(await exportTexts({ screen: OPEN_SCREEN, payload, columns: ["title"] })).toEqual([
      ["Title"],
      ["one"],
      ["two"],
    ]);
  });

  test("may be maxRows, one more is refused", async () => {
    for (let created = 0; created < 5; created++) await createItem();
    expect(await exportTexts(TITLES)).toHaveLength(6);
    await createItem();
    const answer = await requestExport(TITLES);
    const { error } = await answer.clone().json();
    expect(error).toMatchObject({ httpStatus: 413 });
    expect(error.details).toEqual({ maxRows: 5 });
    expect(await refusalOf(answer)).toBe("413 export_too_many_rows kumiko.list.export-too-many");
  });
});

describe("a list on a query of its own", () => {
  const timeZone = "America/New_York";
  const exportRows = (columns: string[]) => exportSheet({ screen: ROWS_SCREEN, columns, timeZone });

  test("exports the rows of that query, numbers as numbers", async () => {
    const { rows } = await exportRows(["label", "score"]);
    expect(textsOf(rows)).toEqual([
      ["label", "score"],
      ["alpha", "1"],
      ["beta", "2"],
      ["gamma", "3"],
    ]);
    expect(rows[1]?.[1]?.t).toBeUndefined();
  });

  test("translates headers and options, each element of an array on its own", async () => {
    const columns = ["decision", "decisions", "statuses"];
    expect(textsOf((await exportRows(columns)).rows)).toEqual([
      ["Decision", "decisions", "statuses"],
      ["Approved", "Approved, legacy-value", "Open, Paid"],
      ["Rejected", "Rejected", "Paid"],
      ["legacy-value", "Rejected", "Paid"],
    ]);
    const german = await exportTexts(
      { screen: ROWS_SCREEN, columns: ["decision", "decisions"] },
      { as: admin, headers: { "X-Locale": "de" } },
    );
    expect(german.slice(0, 2)).toEqual([
      ["Entscheidung", "decisions"],
      ["Genehmigt", "Genehmigt, legacy-value"],
    ]);
  });

  test("shows dates in the zone of the column, or else of the request", async () => {
    const { rows } = await exportRows(["decidedAt", "closedAt", "decidedOn"]);
    expect(rows[0]?.[0]?.text).toBe("Decided at");
    // Both timestamps are 2026-06-01T22:30Z: Tokyo for the column, New York for the request.
    expect(rows[1]?.map(shownTime)).toEqual([
      "2026-06-02T07:30:00.000Z",
      "2026-06-01T18:30:00.000Z",
      "2026-06-01T00:00:00.000Z",
    ]);
  });
});

describe("refusals", () => {
  test.each([
    ["an unknown screen", { screen: "xl:screen:nope" }, "export_unknown_screen"],
    ["a malformed screen id", { screen: "../etc" }, "export_unknown_screen"],
    ["a screen without export", { screen: PLAIN_SCREEN }, "export_not_enabled"],
    ["an unknown column", { columns: ["title", "nope"] }, "export_unknown_column"],
    ["only secret columns", { columns: ["vaultKey"] }, "export_no_columns"],
    ["no columns", { columns: [] }, "export_invalid_request"],
    ["no screen", { screen: undefined }, "export_invalid_request"],
  ])("%s", async (_case, wrong, reason) => {
    const answer = await requestExport({ ...TITLES, ...wrong });
    expect((await answer.clone().json()).error.details.fields[0].code).toBe(reason);
    expect(await refusalOf(answer)).toBe("400 validation_error errors.validation.failed");
  });

  const TOKEN_REFUSED = `${ACCESS_DENIED} (pat_dispatcher_routes_only)`;
  const NO_HANDLER = "404 not_found errors.notFound (handler_not_found)";
  const DISPATCH_ONLY = { screen: "xd:screen:rows", columns: ["id"] };

  test.each<[string, object, ApiCall, string]>([
    ["no session", TITLES, {}, "401 missing_token auth.errors.missingToken"],
    ["a personal access token", TITLES, { token: ACCESS_TOKEN }, TOKEN_REFUSED],
    ["a screen of another role", { ...TITLES, screen: ADMIN_SCREEN }, { as: user }, ACCESS_DENIED],
    ["a dispatchOnly query", DISPATCH_ONLY, { as: admin }, NO_HANDLER],
  ])("%s", async (_case, body, call, refusal) => {
    expect(await refusalOf(await requestExport(body, call))).toBe(refusal);
  });

  test("a user runs one export at a time", async () => {
    const parallel = await Promise.all(Array.from({ length: 6 }, () => requestExport(TITLES)));
    const refusals = await Promise.all(parallel.map(refusalOf));
    expect([...new Set(refusals)].sort()).toEqual(["200", RATE_LIMITED]);
    expect(await refusalOf(await requestExport(TITLES))).toBe("200");
  });

  test("a user has a limit of exports, another user is not affected", async () => {
    const { limit } = EXPORT_RATE_LIMIT;
    const as = createTestUser({ id: generateId() });
    const refusals = await inTurn(limit + 1, () => requestExport(TITLES, { as }));
    expect(refusals).toEqual([...Array(limit).fill("200"), RATE_LIMITED]);
    expect(await refusalOf(await requestExport(TITLES))).toBe("200");
  });
});
