// In-memory dispatcher for list-table-options/e2e: serves the task list from fixed rows, switches
// to the soft-deleted rows for the trash chip, and accepts the delete and restore verbs.

import type { Dispatcher } from "@cosmicdrift/kumiko-renderer/headless";
import {
  createMockDispatcher,
  type MockBatchHandler,
  type MockQueryHandler,
  type MockWriteHandler,
} from "@cosmicdrift/kumiko-renderer/testing";

const QUERY_TASK_LIST = "task-board:query:task:list";

type TaskRow = Readonly<Record<string, unknown>>;

function taskRow(
  id: string,
  title: string,
  status: string,
  priority: string,
  assignee: string,
): TaskRow {
  return {
    id,
    version: 1,
    title,
    status,
    priority,
    assignee,
    team: "Finance",
    teamTone: "neutral",
    dueDate: "2026-12-04",
    note: "",
    estimateHours: 4,
    parked: false,
    lastUpdate: "2026-11-20T09:30:00.000Z",
  };
}

const LIVE_TASKS: readonly TaskRow[] = [
  taskRow("t1", "Quarterly VAT filing", "open", "high", "Ines"),
  taskRow("t2", "Update supplier contract", "blocked", "medium", "Jonas"),
  taskRow("t3", "Archive 2025 receipts", "done", "low", "Aiko"),
];

const TRASHED_TASKS: readonly TaskRow[] = [
  taskRow("t9", "Old expense report", "open", "low", "Jonas"),
  taskRow("t10", "Duplicate invoice check", "inProgress", "medium", "Ines"),
];

export function createInMemoryDispatcher(): Dispatcher {
  const write: MockWriteHandler = async () => ({ isSuccess: true, data: null });

  const query: MockQueryHandler = async (type, payload) => {
    if (type !== QUERY_TASK_LIST)
      throw new Error(`mock-dispatcher: unsupported query qn "${type}"`);
    const request = (payload ?? {}) as Record<string, unknown>; // @cast-boundary mock-dispatcher wire payload
    const trash = request["onlyDeleted"] === true;
    const rows = trash ? TRASHED_TASKS : LIVE_TASKS;
    return {
      isSuccess: true,
      data: { rows, nextCursor: null, total: rows.length, ...(trash && { retentionDays: 14 }) },
    };
  };

  const batch: MockBatchHandler = async () => ({ isSuccess: true, results: [] });

  return createMockDispatcher({ write, query, batch });
}
