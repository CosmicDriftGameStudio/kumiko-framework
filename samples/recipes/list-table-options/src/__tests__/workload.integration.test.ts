import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { MAX_BULK_SELECTION } from "@cosmicdrift/kumiko-framework/ui-types";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { createTaskBoardFeature } from "../feature";
import { TASK_STATUS_PREVIEW_OPTIONS } from "../screens";

type ListAggregateResult = {
  readonly groups: readonly { key: unknown; count: number; measures: readonly unknown[] }[];
};

let stack: TestStack;
const user = createTestUser({ roles: ["User"], tenantId: testTenantId(1) });

const TASKS = [
  { title: "Quarterly VAT filing", assignee: "Ines", estimateHours: 6 },
  { title: "Prepare audit", assignee: "Ines", estimateHours: 24 },
  { title: "Plan offsite", assignee: "Mara", estimateHours: 7 },
] as const;

beforeAll(async () => {
  stack = await setupTestStack({ features: [createTaskBoardFeature()], systemHooks: [] });
  for (const task of TASKS) {
    await stack.http.writeOk("task-board:write:task:create", task, user);
  }
});

afterAll(async () => {
  await stack.cleanup();
});

describe("hand-written list query with aggregate", () => {
  test("groups by assignee with the server count and estimate sum", async () => {
    const result = await stack.http.queryOk<ListAggregateResult>(
      "task-board:query:task:workload",
      { aggregate: { groupBy: "assignee", measures: [{ field: "estimateHours", kind: "sum" }] } },
      user,
    );
    expect(result.groups.map(({ key, count, measures }) => ({ key, count, measures }))).toEqual([
      { key: "Ines", count: 2, measures: [30] },
      { key: "Mara", count: 1, measures: [7] },
    ]);
  });

  test("the totals answer follows the list filter", async () => {
    const result = await stack.http.queryOk<ListAggregateResult>(
      "task-board:query:task:workload",
      {
        filters: [{ field: "estimateHours", op: "lte", value: 7 }],
        aggregate: { measures: [{ field: "estimateHours", kind: "sum" }] },
      },
      user,
    );
    expect(result.groups.map((group) => group.measures)).toEqual([[13]]);
  });

  test("without aggregate the same query lists rows", async () => {
    const list = await stack.http.queryOk<{ rows: { title: string }[] }>(
      "task-board:query:task:workload",
      { sort: "title" },
      user,
    );
    expect(list.rows.map((row) => row.title)).toEqual([
      "Plan offsite",
      "Prepare audit",
      "Quarterly VAT filing",
    ]);
  });
});

describe("trash view", () => {
  test("a deleted task shows only in the onlyDeleted list and restore brings it back", async () => {
    const created = await stack.http.writeOk<{ id: string }>(
      "task-board:write:task:create",
      { title: "Trash me" },
      user,
    );
    await stack.http.writeOk("task-board:write:task:delete", { id: created.id }, user);
    type Rows = { rows: { title: string }[] };
    const live = await stack.http.queryOk<Rows>("task-board:query:task:list", {}, user);
    expect(live.rows.map((row) => row.title)).not.toContain("Trash me");
    const trash = await stack.http.queryOk<Rows>(
      "task-board:query:task:list",
      { onlyDeleted: true },
      user,
    );
    expect(trash.rows.map((row) => row.title)).toContain("Trash me");

    await stack.http.writeOk("task-board:write:task:restore", { id: created.id }, user);
    const restored = await stack.http.queryOk<Rows>("task-board:query:task:list", {}, user);
    expect(restored.rows.map((row) => row.title)).toContain("Trash me");
  });
});

describe("form bulk action handler", () => {
  test("one write sets the status of every selected task", async () => {
    const created = await Promise.all(
      ["Bulk A", "Bulk B"].map((title) =>
        stack.http.writeOk<{ data: { id: string } }>(
          "task-board:write:task:create",
          { title },
          user,
        ),
      ),
    );
    const taskIds = created.map((task) => task.data.id);
    await stack.http.writeOk(
      "task-board:write:task:set-status",
      { taskIds, status: "blocked", note: "waiting" },
      user,
    );
    const list = await stack.http.queryOk<{
      rows: { title: string; status: string; note: string }[];
    }>("task-board:query:task:list", { sort: "title" }, user);
    expect(
      list.rows.filter((row) => row.title.startsWith("Bulk")).map((row) => [row.status, row.note]),
    ).toEqual([
      ["blocked", "waiting"],
      ["blocked", "waiting"],
    ]);
  });

  test("the submitThrough wrapper applies the inner write and passes its data through", async () => {
    const created = await Promise.all(
      ["Via A", "Via B"].map((title) =>
        stack.http.writeOk<{ data: { id: string } }>(
          "task-board:write:task:create",
          { title },
          user,
        ),
      ),
    );
    const taskIds = created.map((task) => task.data.id);
    const result = await stack.http.writeOk<{ count: number; statusKey: string; via: string }>(
      "task-board:write:task:set-status-via",
      { via: "inbox", values: { taskIds, status: "done" } },
      user,
    );
    expect(result).toEqual({ count: 2, statusKey: "task-board:status.done", via: "inbox" });
    const list = await stack.http.queryOk<{ rows: { title: string; status: string }[] }>(
      "task-board:query:task:list",
      { sort: "title" },
      user,
    );
    expect(list.rows.filter((row) => row.title.startsWith("Via")).map((row) => row.status)).toEqual(
      ["done", "done"],
    );
  });

  test("the preview query shows the same plan the handler applies", async () => {
    const created = await Promise.all(
      ["Plan A", "Plan B"].map((title) =>
        stack.http.writeOk<{ data: { id: string } }>(
          "task-board:write:task:create",
          { title, status: title === "Plan B" ? "blocked" : "open" },
          user,
        ),
      ),
    );
    const taskIds = created.map((task) => task.data.id);
    const preview = await stack.http.queryOk<{
      count: number;
      tasks: {
        title: string;
        before: string;
        after: string;
        estimateHours: number;
        attachmentId: null;
      }[];
    }>("task-board:query:task:set-status-preview", { taskIds, status: "blocked" }, user);
    expect(preview).toEqual({
      count: 1,
      tasks: [
        { title: "Plan A", before: "open", after: "blocked", estimateHours: 0, attachmentId: null },
        {
          title: "Plan B",
          before: "blocked",
          after: "blocked",
          estimateHours: 0,
          attachmentId: null,
        },
      ],
    });
  });

  test("every status the preview answers has an option in its select columns", async () => {
    const created = await Promise.all(
      ["open", "inProgress", "blocked", "done"].map((status) =>
        stack.http.writeOk<{ data: { id: string } }>(
          "task-board:write:task:create",
          { title: `Select ${status}`, status },
          user,
        ),
      ),
    );
    const preview = await stack.http.queryOk<{ tasks: { before: string; after: string }[] }>(
      "task-board:query:task:set-status-preview",
      { taskIds: created.map((task) => task.data.id), status: "done" },
      user,
    );
    const optionValues: readonly string[] = TASK_STATUS_PREVIEW_OPTIONS.map(
      (option) => option.value,
    );
    expect(preview.tasks.map((row) => row.before).sort()).toEqual([...optionValues].sort());
    for (const row of preview.tasks) {
      expect(optionValues).toContain(row.before);
      expect(optionValues).toContain(row.after);
    }
  });

  test("an unknown id fails the whole write and a list above the cap is rejected", async () => {
    const unknown = await stack.http.write(
      "task-board:write:task:set-status",
      { taskIds: ["11111111-1111-4111-8111-111111111111"], status: "done" },
      user,
    );
    const unknownBody = (await unknown.json()) as { isSuccess: boolean; error?: { code: string } };
    expect(unknownBody.isSuccess).toBe(false);
    expect(unknownBody.error?.code).toBe("not_found");

    const tooMany = await stack.http.write(
      "task-board:write:task:set-status",
      {
        taskIds: Array.from({ length: MAX_BULK_SELECTION + 1 }, () => crypto.randomUUID()),
        status: "done",
      },
      user,
    );
    const tooManyBody = (await tooMany.json()) as { isSuccess: boolean; error?: { code: string } };
    expect(tooManyBody.isSuccess).toBe(false);
    expect(tooManyBody.error?.code).toBe("validation_error");
  });
});

describe("csv import with a file field and result downloads", () => {
  test("usable lines become tasks and the refused lines come back as a download", async () => {
    const result = await stack.http.writeOk<{
      imported: number;
      rejected: number;
      downloads: { fileName: string; mimeType: string; content: string }[];
    }>(
      "task-board:write:task:import",
      { csv: "Import one;3\n;5\nImport two;abc\nImport three;2\n" },
      user,
    );
    expect(result.imported).toBe(2);
    expect(result.rejected).toBe(2);
    expect(result.downloads).toEqual([
      expect.objectContaining({
        fileName: "refused-rows.csv",
        mimeType: "text/csv",
        content: ";5\nImport two;abc",
      }),
    ]);
    const list = await stack.http.queryOk<{ rows: { title: string }[] }>(
      "task-board:query:task:list",
      { sort: "title" },
      user,
    );
    expect(list.rows.map((row) => row.title)).toEqual(
      expect.arrayContaining(["Import one", "Import three"]),
    );
  });

  test("a clean file has nothing to download", async () => {
    const result = await stack.http.writeOk<{ downloads: unknown[] }>(
      "task-board:write:task:import",
      { csv: "Clean row;1" },
      user,
    );
    expect(result.downloads).toStrictEqual([]);
  });
});
