import { describe, expect, mock, test } from "bun:test";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { type ArrangeApi, ArrangeProvider } from "../../../app/arrange-context.tsx";
import type { DataTableProps } from "../../../index.ts";
import { atViewportWidth } from "../../__tests__/test-utils.tsx";
import { defaultPrimitives } from "../index.tsx";

const { DataTable } = defaultPrimitives;

const columns = [{ field: "name", label: "Name", type: "string", sortable: false }] as const;

const rows = [
  { id: "r1", values: { name: "Spring" } },
  { id: "r2", values: { name: "Summer" } },
];

const ROW_HEIGHT = 40;

function renderArranged(overrides: Partial<DataTableProps> = {}) {
  const move = mock<ArrangeApi["move"]>(async () => true);
  render(
    <ArrangeProvider api={{ hint: "Drag to reorder", move }}>
      <DataTable columns={columns} rows={rows} testId="t" {...overrides} />
    </ArrangeProvider>,
  );
  return { move };
}

// The test DOM has no layout: each row gets its place from its position in `ids`.
function layOutRows(ids: readonly string[]): void {
  ids.forEach((id, index) => {
    const row = screen.getByTestId(`row-${id}`);
    row.getBoundingClientRect = () => new DOMRect(0, index * ROW_HEIGHT, 300, ROW_HEIGHT);
  });
}

const GRIP = /arrange.handle|^Move /;

function gripOf(id: string): HTMLElement {
  const grip = within(screen.getByTestId(`row-${id}`)).getByRole("button", { name: GRIP });
  grip.setPointerCapture = () => {};
  grip.releasePointerCapture = () => {};
  grip.hasPointerCapture = () => false;
  return grip;
}

function dragTo(grip: HTMLElement, fromY: number, toY: number): void {
  fireEvent.pointerDown(grip, { button: 0, pointerId: 1, clientY: fromY });
  fireEvent.pointerMove(grip, { pointerId: 1, clientY: toY });
}

describe("DataTable arranging rows", () => {
  test("without an ArrangeProvider there is no grip", () => {
    render(<DataTable columns={columns} rows={rows} testId="t" />);
    expect(screen.queryByRole("button", { name: GRIP })).toBeNull();
    expect(screen.queryByText("Drag to reorder")).toBeNull();
  });

  test("every row gets a named grip and the hint stands above the table", () => {
    renderArranged();
    expect(gripOf("r1").getAttribute("aria-label")).toContain("Spring");
    gripOf("r2");
    screen.getByText("Drag to reorder");
  });

  test("dragging shows the target before the drop, the drop moves the row there", () => {
    const { move } = renderArranged();
    layOutRows(["r1", "r2"]);
    const grip = gripOf("r2");

    dragTo(grip, 60, 5);
    expect(screen.getByTestId("row-r1").getAttribute("data-arrange-line")).toBe("top");
    expect(screen.getByTestId("row-r2").getAttribute("data-arrange-dragged")).toBe("true");
    expect(screen.getByRole("status").parentElement?.style.top).toBe("17px");
    expect(move).not.toHaveBeenCalled();

    fireEvent.pointerUp(grip, { pointerId: 1, clientY: 5 });
    expect(move).toHaveBeenCalledTimes(1);
    expect(move).toHaveBeenCalledWith({
      id: "r2",
      label: "Summer",
      from: { parentId: null, beforeId: null },
      to: { parentId: null, beforeId: "r1" },
    });
    expect(screen.getByTestId("row-r1").getAttribute("data-arrange-line")).toBeNull();
  });

  test("Escape ends the drag without moving", () => {
    const { move } = renderArranged();
    layOutRows(["r1", "r2"]);
    const grip = gripOf("r2");

    dragTo(grip, 60, 5);
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.pointerUp(grip, { pointerId: 1, clientY: 5 });

    expect(move).not.toHaveBeenCalled();
    expect(screen.getByTestId("row-r2").getAttribute("data-arrange-dragged")).toBeNull();
  });

  test("arrow keys move a row by one place", async () => {
    const { move } = renderArranged();
    layOutRows(["r1", "r2"]);

    fireEvent.keyDown(gripOf("r2"), { key: "ArrowUp" });
    expect(move.mock.calls[0]?.[0].to).toEqual({ parentId: null, beforeId: "r1" });

    await act(async () => {});
    fireEvent.keyDown(gripOf("r1"), { key: "ArrowDown" });
    expect(move.mock.calls[1]?.[0].to).toEqual({ parentId: null, beforeId: null });
  });

  test("while a move is stored neither a key nor a drag starts another one", async () => {
    const { move } = renderArranged();
    const stored = Promise.withResolvers<boolean>();
    move.mockImplementationOnce(() => stored.promise);
    layOutRows(["r1", "r2"]);
    const grip = gripOf("r2");

    fireEvent.keyDown(grip, { key: "ArrowUp" });
    fireEvent.keyDown(grip, { key: "ArrowUp" });
    dragTo(grip, 60, 5);
    fireEvent.pointerUp(grip, { pointerId: 1, clientY: 5 });
    expect(move).toHaveBeenCalledTimes(1);

    await act(async () => stored.resolve(true));
    fireEvent.keyDown(grip, { key: "ArrowUp" });
    expect(move).toHaveBeenCalledTimes(2);
  });

  test("a sub-row dropped on another row joins it and names it while dragging", () => {
    const move = mock<ArrangeApi["move"]>(async () => true);
    const api = { hint: undefined, move };
    render(
      <ArrangeProvider api={api}>
        <DataTable
          columns={columns}
          rows={rows}
          testId="t"
          expandedRowIds={new Set(["r1"])}
          onToggleRowExpanded={() => {}}
          renderExpandedRow={(row) => (
            <ArrangeProvider api={api} parentId={row.id}>
              <DataTable columns={columns} rows={[{ id: "s1", values: { name: "Seed" } }]} />
            </ArrangeProvider>
          )}
        />
      </ArrangeProvider>,
    );
    layOutRows(["r1", "s1", "r2"]);
    const grip = gripOf("s1");

    dragTo(grip, 60, 100);
    expect(screen.getByTestId("row-r2").getAttribute("data-arrange-target")).toBe("true");
    expect(screen.getByRole("status").textContent).toContain("Summer");

    fireEvent.pointerUp(grip, { pointerId: 1, clientY: 100 });
    expect(move).toHaveBeenCalledWith({
      id: "s1",
      label: "Seed",
      from: { parentId: "r1", beforeId: null },
      to: { parentId: "r2", beforeId: null },
      parentLabel: "Summer",
    });
  });

  test.each<[string, string, { parentId: string; beforeId: null }, [string][]]>([
    ["ArrowDown", "s2", { parentId: "r2", beforeId: null }, [["r2"]]],
    ["ArrowUp", "s3", { parentId: "r1", beforeId: null }, []],
  ])(
    "%s leads a sub-row across the edge of its group and opens a folded one",
    (key, id, target, opened) => {
      const onToggleRowExpanded = mock<(rowId: string) => void>();
      const move = mock<ArrangeApi["move"]>(async () => true);
      const api = { hint: undefined, move };
      const subRows: Readonly<Record<string, readonly string[]>> = {
        r1: ["s1", "s2"],
        r2: ["s3"],
      };
      render(
        <ArrangeProvider api={api}>
          <DataTable
            columns={columns}
            rows={rows}
            testId="t"
            expandedRowIds={new Set(key === "ArrowDown" ? ["r1"] : ["r1", "r2"])}
            onToggleRowExpanded={onToggleRowExpanded}
            renderExpandedRow={(row) => (
              <ArrangeProvider api={api} parentId={row.id}>
                <DataTable
                  columns={columns}
                  rows={(subRows[row.id] ?? []).map((sub) => ({ id: sub, values: { name: sub } }))}
                />
              </ArrangeProvider>
            )}
          />
        </ArrangeProvider>,
      );
      layOutRows(key === "ArrowDown" ? ["r1", "s1", "s2", "r2"] : ["r1", "s1", "s2", "r2", "s3"]);

      fireEvent.keyDown(gripOf(id), { key });
      expect(move.mock.calls[0]?.[0].to).toEqual(target);
      expect(onToggleRowExpanded.mock.calls).toEqual(opened);
    },
  );

  test("the toolbar unfolds every row at once", () => {
    const onExpandedRowsChange = mock();
    renderArranged({
      expandedRowIds: new Set<string>(),
      onToggleRowExpanded: () => {},
      onExpandedRowsChange,
      renderExpandedRow: () => null,
    });
    fireEvent.click(screen.getByRole("button", { name: /expand.all/i }));
    expect(onExpandedRowsChange).toHaveBeenCalledWith(new Set(["r1", "r2"]));
  });

  test("phone cards carry the grip too", () => {
    atViewportWidth(390, () => {
      renderArranged();
      gripOf("r1");
      gripOf("r2");
    });
  });

  test("on a phone a sort by a field without a column reads as the list's own order", () => {
    atViewportWidth(390, () => {
      renderArranged({
        columns: [{ field: "name", label: "Name", type: "string", sortable: true }],
        sort: { field: "position", dir: "asc" },
        onSortChange: () => {},
        // Short lists draw no sort line on a phone.
        rows: Array.from({ length: 11 }, (_, index) => ({ id: `r${index}`, values: {} })),
      });
      expect(screen.queryByText(/position/)).toBeNull();
      expect(screen.getAllByText("Own order").length).toBeGreaterThan(0);
    });
  });
});
