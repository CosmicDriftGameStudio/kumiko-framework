import { describe, expect, mock, test } from "bun:test";
import type { BulkRowOutcome, DataTableBulkAction } from "../../data-table-bulk-types.ts";
import { BULK_WRITE_CONCURRENCY } from "../../hooks/use-bulk-run.ts";
import {
  absent,
  byId,
  col,
  mountTable,
  rowsOf,
  type TableProps,
  viewOptions,
} from "./_table-stage.tsx";
import { act, fireEvent, screen } from "./test-utils.tsx";

const NONE_APPLICABLE = "No action applies to the selected rows.";
const people = rowsOf(
  { name: "Ada", locked: false },
  { name: "Bob", locked: true },
  { name: "Cy", locked: false },
);

const archive = (overrides: Partial<DataTableBulkAction> = {}): DataTableBulkAction => ({
  id: "archive",
  label: "Archive",
  appliesTo: () => true,
  writeRow: async () => ({ kind: "succeeded" }),
  ...overrides,
});

function mountBulk(actions = [archive()], { rows = people, ...props }: Partial<TableProps> = {}) {
  const reload = mock(async () => {});
  const columns = [col("name"), col("locked", { type: "boolean" })];
  mountTable({ columns, rows, bulk: { actions, reload }, ...props });
  const selected = () =>
    rows.map(({ id }) => id).filter((id) => stateOf(`row-${id}-select`) === "checked");
  return { reload, selected };
}

const stateOf = (testId: string) => byId(testId).getAttribute("data-state");
const select = (id: string) => fireEvent.click(byId(`row-${id}-select`));
const textOf = (testId: string) => byId(testId).textContent;

async function selectAllAndArchive() {
  fireEvent.click(byId("select-all"));
  await act(async () => {
    fireEvent.click(byId("bulk-action-archive"));
  });
}

describe("DataTable bulk selection", () => {
  test("without bulk there is no selection column and no bar", () => {
    mountTable();
    expect(["column-select", "row-r1-select", "bulk-bar"].map(absent)).toEqual([true, true, true]);
  });

  test("a row checkbox selects without opening the row and shows the count in the bar", () => {
    const onRowClick = mock();
    mountBulk([archive()], { onRowClick });
    byId("column-select");
    select("r1");
    select("r3");
    expect(onRowClick).not.toHaveBeenCalled();
    expect(textOf("bulk-selected-count")).toBe("2 selected");
    expect(byId("row-r1-select").getAttribute("aria-label")).toBe("Select Ada");
    expect(stateOf("select-all")).toBe("indeterminate");
  });

  test("the header checkbox selects all loaded rows and clears them again", () => {
    const { selected } = mountBulk();
    fireEvent.click(byId("select-all"));
    expect(selected()).toEqual(["r1", "r2", "r3"]);
    fireEvent.click(byId("select-all"));
    expect(selected()).toEqual([]);
    expect(absent("bulk-bar")).toBe(true);
  });

  test("Space on a focused row toggles its selection when keyboard navigation is on", () => {
    const { selected } = mountBulk([archive()], {
      view: viewOptions({ keyboardNavigation: true }),
    });
    byId("row-r2").focus();
    const scrolls = fireEvent.keyDown(byId("row-r2"), { key: " " });
    expect(scrolls).toBe(false);
    expect(selected()).toEqual(["r2"]);
    fireEvent.keyDown(byId("row-r2"), { key: " " });
    expect(selected()).toEqual([]);
  });
});

describe("DataTable bulk run", () => {
  test("writes each applicable row, keeps failed rows selected and reloads once", async () => {
    const written: string[] = [];
    const { reload, selected } = mountBulk([
      archive({
        appliesTo: (row) => row.values["locked"] !== true,
        writeRow: async (row) => {
          written.push(row.id);
          return row.id === "r3" ? { kind: "failed", message: "No access" } : { kind: "succeeded" };
        },
      }),
    ]);
    await selectAllAndArchive();
    expect(written.sort()).toEqual(["r1", "r3"]);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(textOf("bulk-result-succeeded")).toBe("Succeeded: 1");
    expect(textOf("bulk-result-failed")).toBe("Failed: 1");
    expect(textOf("bulk-result-skipped")).toBe("Skipped: 1");
    expect(textOf("bulk-result-error")).toBe("No access");
    expect(byId("bulk-result").getAttribute("data-variant")).toBe("warning");
    expect(selected()).toEqual(["r3"]);
  });

  test("cancel lets running writes finish, starts no new ones and keeps unstarted rows selected", async () => {
    const pending: ((outcome: BulkRowOutcome) => void)[] = [];
    const writeRow = () => new Promise<BulkRowOutcome>((resolve) => pending.push(resolve));
    const rows = rowsOf(...Array.from({ length: 6 }, (_, index) => ({ name: `Row ${index}` })));
    const { selected } = mountBulk([archive({ writeRow })], { rows });
    await selectAllAndArchive();
    expect(textOf("bulk-progress")).toBe("0 of 6 done");
    expect(pending).toHaveLength(BULK_WRITE_CONCURRENCY);

    fireEvent.click(byId("bulk-cancel"));
    expect(byId("bulk-cancel").hasAttribute("disabled")).toBe(true);
    expect(textOf("bulk-cancel")).toBe("Cancelling…");

    await act(async () => {
      for (const settle of pending.splice(0)) settle({ kind: "succeeded" });
    });
    expect(textOf("bulk-result-succeeded")).toBe("Succeeded: 4");
    expect(textOf("bulk-result-not-started")).toBe("Not run: 2");
    expect(byId("bulk-result").getAttribute("data-variant")).toBe("info");
    expect(selected()).toEqual(["r5", "r6"]);
  });
});

describe("DataTable bulk bar", () => {
  test("offers only the actions that apply to at least one selected row", () => {
    const appliesWhen = (locked: boolean) => (row: { values: Record<string, unknown> }) =>
      row.values["locked"] === locked;
    mountBulk([
      archive({ id: "lock", label: "Lock", appliesTo: appliesWhen(false) }),
      archive({ id: "unlock", label: "Unlock", appliesTo: appliesWhen(true) }),
    ]);
    select("r1");
    expect(["bulk-action-lock", "bulk-action-unlock"].map(absent)).toEqual([false, true]);
    expect(screen.queryByText(NONE_APPLICABLE)).toBeNull();
    select("r2");
    expect(["bulk-action-lock", "bulk-action-unlock"].map(absent)).toEqual([false, false]);
  });

  test("without any applicable action a hint stands next to the count and the clear button", () => {
    mountBulk([archive({ appliesTo: () => false })]);
    select("r1");
    expect(absent("bulk-action-archive")).toBe(true);
    screen.getByText(NONE_APPLICABLE);
    byId("bulk-selected-count");
    byId("bulk-clear");
  });

  test("a form action without appliesTo stays visible and receives every selected row", () => {
    const opened: string[][] = [];
    const openForm = (rows: readonly { id: string }[]) => {
      opened.push(rows.map((row) => row.id));
    };
    mountBulk([{ id: "reassign", label: "Reassign", openForm }]);
    select("r1");
    select("r2");
    fireEvent.click(byId("bulk-action-reassign"));
    expect(opened).toEqual([["r1", "r2"]]);
    expect(screen.queryByText(NONE_APPLICABLE)).toBeNull();
  });
});
