import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { aiProviderMockFeature } from "@cosmicdrift/kumiko-ai-foundation/testing";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { NOTE_MAX_LENGTH, Qn } from "../constants.ts";
import { fieldServiceServerFeatures } from "../mount.ts";

type Listed<Row> = { rows: Row[]; total?: number };
type BoardRow = {
  id: string;
  version: number;
  number: string;
  tone: string;
  nextStep: string;
  canStart: boolean;
};
type NoteRow = { id: string; text: string; workOrderId: string };
type FileRow = {
  id: string;
  version: number;
  status: string;
  summaryLine: string;
  notesCount: number;
};

let stack: TestStack;
let nextTenant = 1;
let admin = createTestUser({ roles: ["Admin"], tenantId: testTenantId(nextTenant) });

beforeAll(async () => {
  stack = await setupTestStack({
    features: [...fieldServiceServerFeatures(aiProviderMockFeature)],
    systemHooks: [],
  });
});

afterAll(async () => {
  await stack.cleanup();
});

beforeEach(() => {
  nextTenant += 1;
  admin = createTestUser({ roles: ["Admin"], tenantId: testTenantId(nextTenant) });
});

const day = (offset: number): string =>
  Temporal.Now.plainDateISO("UTC").add({ days: offset }).toString();

async function planOrder(
  number: string,
  overrides: Partial<{ status: string; scheduledDate: string; priority: string }> = {},
): Promise<string> {
  const created = await stack.http.writeOk<{ id: string }>(
    "field-service:write:work-order:create",
    {
      number,
      title: "Replace the pump seal",
      customer: "Harbor Cold Storage",
      address: "Kaigasse 4, 20457 Hamburg",
      asset: "Pump P-12",
      scheduledDate: day(0),
      status: "scheduled",
      priority: "normal",
      ...overrides,
    },
    admin,
  );
  return created.id;
}

const readFile = (id: string, user = admin) =>
  stack.http.queryOk<FileRow>(Qn.workOrderFile, { id }, user);

describe("field service", () => {
  test("a note with an order reference shows up on the order", async () => {
    const orderId = await planOrder("WO-1");
    await stack.http.writeOk(
      Qn.fieldNoteCreate,
      { text: "Seal ordered, back on Friday", workOrderId: orderId, source: "voice" },
      admin,
    );

    const notes = await stack.http.queryOk<Listed<NoteRow>>(
      Qn.fieldNoteList,
      { filters: [{ field: "workOrderId", op: "eq", value: orderId }] },
      admin,
    );
    expect(notes.rows.map((row) => row.text)).toEqual(["Seal ordered, back on Friday"]);
    expect((await readFile(orderId)).notesCount).toBe(1);
  });

  test("a note as long as the input field allows is saved", async () => {
    await stack.http.writeOk(Qn.fieldNoteCreate, { text: "x".repeat(NOTE_MAX_LENGTH) }, admin);
  });

  test("completing an order changes status and the next action", async () => {
    const orderId = await planOrder("WO-2");
    const started = await readFile(orderId);
    expect(started.summaryLine).toBe("Start today's job");

    await stack.http.writeOk(Qn.workOrderStart, { id: orderId, version: started.version }, admin);
    const working = await readFile(orderId);
    expect(working.status).toBe("In progress");
    expect(working.summaryLine).toBe("Finish the job and write the report");

    await stack.http.writeOk(
      Qn.workOrderComplete,
      { id: orderId, version: working.version },
      admin,
    );
    const done = await readFile(orderId);
    expect(done.status).toBe("Done");
    expect(done.summaryLine).toBe("");
  });

  test("named filters separate overdue, today and waiting", async () => {
    await planOrder("WO-3", { scheduledDate: day(-3), priority: "high" });
    await planOrder("WO-4");
    await planOrder("WO-5", { status: "waiting-for-parts", scheduledDate: day(2) });

    const countOf = async (namedFilter: string) =>
      (
        await stack.http.queryOk<Listed<BoardRow>>(
          Qn.workOrderBoard,
          { namedFilter, limit: 1, totalCount: true },
          admin,
        )
      ).total;
    expect(await countOf("overdue")).toBe(1);
    expect(await countOf("today")).toBe(1);
    expect(await countOf("waiting")).toBe(1);

    const board = await stack.http.queryOk<Listed<BoardRow>>(Qn.workOrderBoard, {}, admin);
    expect(board.rows.find((row) => row.number === "WO-3")?.tone).toBe("critical");
    expect(board.rows.map((row) => [row.number, row.canStart])).toEqual(
      expect.arrayContaining([
        ["WO-3", true],
        ["WO-4", true],
        ["WO-5", true],
      ]),
    );
  });

  test("another tenant sees neither the order nor its notes", async () => {
    const orderId = await planOrder("WO-6");
    await stack.http.writeOk(Qn.fieldNoteCreate, { text: "Private", workOrderId: orderId }, admin);

    const outsider = createTestUser({
      roles: ["Admin"],
      tenantId: testTenantId(nextTenant + 1000),
    });
    const board = await stack.http.queryOk<Listed<BoardRow>>(Qn.workOrderBoard, {}, outsider);
    const notes = await stack.http.queryOk<Listed<NoteRow>>(Qn.fieldNoteList, {}, outsider);
    expect(board.rows).toEqual([]);
    expect(notes.rows).toEqual([]);
    await stack.http.queryErr(Qn.workOrderFile, { id: orderId }, outsider);
  });
});
