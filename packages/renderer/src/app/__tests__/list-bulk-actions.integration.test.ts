import { expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createTextField,
  defineFeature,
  from,
} from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { createTestUser, TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { isBulkFormAction } from "../../data-table-bulk-types.ts";
import type { ListRowViewModel } from "../../headless/index.ts";
import { runBulkWrites } from "../../hooks/use-bulk-run.ts";
import { liveSession } from "../../live/__tests__/live-stage.ts";
import { buildListBulkActions } from "../list-bulk-actions.ts";

const ARCHIVE_HANDLER = "bulk-tasks:write:task:delete";

// Everyone reads every task, but only the assignee may archive it.
const taskEntity = createEntity({
  name: "task",
  table: "read_bulk_tasks",
  softDelete: true,
  fields: {
    title: createTextField({ personal: false, reason: "test_fixture", required: true }),
    assigneeId: createTextField({ personal: "ref" }),
  },
  access: {
    read: { Admin: "all", Member: "all" },
    write: { Admin: "all", Member: from("user:id", "assigneeId") },
  },
});
const bulkTasksFeature = defineFeature("bulk-tasks", (r) => {
  const taskAccess = { access: { roles: ["Admin", "Member"] } };
  r.crud(taskEntity, { write: taskAccess, read: taskAccess });
});
const stack = setupTestStackForSuite(() => ({ features: [bulkTasksFeature] }));

const member = createTestUser({ id: 31, roles: ["Member"] });
const otherMember = createTestUser({ id: 32, roles: ["Member"] });

async function createTask(title: string, assignee = member): Promise<ListRowViewModel> {
  const task = { title, assigneeId: assignee.id };
  const type = "bulk-tasks:write:task:create";
  const { id } = await stack.http.writeOk<{ id: string }>(type, task, TestUsers.admin);
  return { id, values: { id, ...task } };
}

test("each row is its own write: the row without access fails, the others archive with one event each", async () => {
  const ownRows = [
    await createTask("Order paper"),
    await createTask("Call the tax office"),
    await createTask("File receipts"),
  ];
  const foreignRow = await createTask("Plan the offsite", otherMember);
  const pinnedRow = await createTask("Pinned");
  const ownIds = ownRows.map((row) => row.id).sort();

  const [archive] = buildListBulkActions({
    bulkActions: [{ id: "archive", rowAction: "archive" }],
    rowActions: [
      {
        kind: "writeHandler",
        id: "archive",
        label: "Archive",
        handler: ARCHIVE_HANDLER,
        visible: { field: "title", ne: "Pinned" },
      },
    ],
    translate: (key) => key,
    dispatcher: liveSession(stack, member),
  });
  if (archive === undefined || isBulkFormAction(archive)) {
    throw new Error("archive bulk action did not resolve to a write action");
  }
  const result = await runBulkWrites({
    rows: [...ownRows, foreignRow, pinnedRow],
    action: archive,
    isCancelled: () => false,
  });

  expect([...result.succeededIds].sort()).toEqual(ownIds);
  expect(result.failedIds).toEqual([foreignRow.id]);
  expect(result.skippedIds).toEqual([pinnedRow.id]);
  expect(result.firstFailureMessage).toContain("ownership_denied");

  type StoredEvent = { aggregateId: string; metadata: { handler?: string } };
  const events = await selectMany<StoredEvent>(stack.db, eventsTable, { aggregateType: "task" });
  const archived = events.filter((event) => event.metadata.handler === ARCHIVE_HANDLER);
  expect(archived.map((event) => event.aggregateId).sort()).toEqual(ownIds);
});
