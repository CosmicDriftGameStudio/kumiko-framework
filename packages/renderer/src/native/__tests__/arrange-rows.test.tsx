import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { type ComponentProps, type ReactNode, useEffect, useState } from "react";
import type { ArrangeApi, ArrangeMove } from "../../app/arrange-context.tsx";
import type { ListColumnViewModel, ListRowViewModel } from "../../headless/index.ts";
import { act, fireEvent, screen, waitFor, within } from "../../web/__tests__/test-utils.tsx";
import type { NativeSystemControls } from "../system-controls.ts";
import {
  onPlatform,
  recordedHeader,
  renderNative,
  restoreWindowSizeAfterEach,
  setWindowSize,
} from "./native-test-utils.tsx";

const { ArrangeProvider } = await import("../../app/arrange-context.tsx");
const { useArrangeBoard } = await import("../arrange-board.tsx");
const { stepAccessibilityProps } = await import("../arrange-rows.tsx");
const { arrangeStep } = await import("../../app/arrange-model.ts");
const { arrangeRowsOf } = await import("../arrange-step.ts");
const { NativeDataTable } = await import("../data-table.tsx");
const { RowDetailContext } = await import("../row-detail-store.ts");
const { RowDetailView } = await import("../row-detail.tsx");
const { ScreenTitleContext } = await import("../screen-title-context.ts");

const PHONE_WIDTH = 390;
const TABLET_WIDTH = 1180;
const ROW_HEIGHT = 40;

const columns: readonly ListColumnViewModel[] = [
  { field: "name", label: "Name", type: "text", sortable: false, cardTitle: true },
];
function rowOf(id: string, name: string, partCount?: number): ListRowViewModel {
  return {
    id,
    values: {
      name,
      ...(partCount !== undefined && { partCount, partLabel: `${partCount} parts` }),
    },
  };
}
const boxes = [rowOf("a", "Alpha", 2), rowOf("b", "Beta", 1), rowOf("c", "Gamma", 0)];
const parts: Readonly<Record<string, readonly ListRowViewModel[]>> = {
  a: [rowOf("a1", "Bolt"), rowOf("a2", "Nut")],
  b: [rowOf("b1", "Gear")],
};

type Handle = ComponentProps<NonNullable<NativeSystemControls["DragHandle"]>>;
const handles = new Map<string, Handle>();
function FakeDragHandle(props: Handle): ReactNode {
  return (
    <div
      ref={(node) => {
        const grip = node?.querySelector<HTMLElement>("[data-testid^=arrange-handle-]");
        handles.set(grip?.dataset["testid"]?.replace("arrange-handle-", "") ?? "", props);
      }}
    >
      {props.children}
    </div>
  );
}

let board: ReturnType<typeof useArrangeBoard>;
function BoardProbe(): ReactNode {
  board = useArrangeBoard();
  return <span />;
}

function Boxes({
  api,
  open = [],
}: {
  readonly api: ArrangeApi | undefined;
  readonly open?: readonly string[];
}): ReactNode {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set(open));
  return (
    <ScreenTitleContext value="Boxes">
      <RowDetailContext value={() => {}}>
        <ArrangeProvider api={api}>
          <NativeDataTable
            columns={columns}
            rows={boxes}
            phoneRow={{ countField: "partCount", countLabelField: "partLabel" }}
            toolbarTitle="Boxes"
            headerSlot={<BoardProbe />}
            expandedRowIds={expanded}
            onExpandedRowsChange={setExpanded}
            onToggleRowExpanded={(id) =>
              setExpanded((now) => new Set(now.has(id) ? [] : [...now, id]))
            }
            renderExpandedRow={(row) => (
              <ArrangeProvider api={api} parentId={row.id}>
                <NativeDataTable columns={columns} rows={parts[row.id] ?? []} />
              </ArrangeProvider>
            )}
          />
        </ArrangeProvider>
      </RowDetailContext>
    </ScreenTitleContext>
  );
}

const controls = { DragHandle: FakeDragHandle };

/** The list "Boxes"; `bar` reads the button it puts into the navigation bar. */
function renderBoxes(api: ArrangeApi | undefined, open?: readonly string[]) {
  const header = recordedHeader();
  const view = renderNative(<Boxes api={api} open={open} />, { controls, header });
  const button = (key: string) => header.specs.at(-1)?.buttons?.find((b) => b.key === key);
  return {
    button,
    /** Handles and hint only show once "Sort" is picked from the bar's menu. */
    sort: () => {
      const entry = button("more")?.menu?.find((item) => item.key === "action:sort-rows");
      if (entry === undefined) throw new Error("the bar has no Sort entry");
      act(() => entry.onPress());
    },
    spec: () => header.specs.at(-1),
    bar: () => header.specs.at(-1)?.leading,
    arrange: (next: ArrangeApi) => view.update(<Boxes api={next} open={open} />),
  };
}

function arrangeApi(): { readonly api: ArrangeApi; readonly moves: ArrangeMove[] } {
  const moves: ArrangeMove[] = [];
  return {
    moves,
    api: {
      hint: "Hold the handle to sort",
      move: async (move) => moves.push(move) > 0,
    },
  };
}

const shows = (...testIds: string[]) => testIds.map((id) => screen.queryByTestId(id) !== null);

async function pickUp(id: string): Promise<void> {
  act(() => handles.get(id)?.onStart());
  await waitFor(() => expect(shows("arrange-float")).toEqual([true]));
}
const dragBy = (id: string, rows: number) => act(() => handles.get(id)?.onMove(ROW_HEIGHT * rows));
const drop = (id: string, cancelled = false) => act(async () => handles.get(id)?.onEnd(cancelled));

const ROW_SELECTOR = ["a", "b", "c", "a1", "a2", "b1"]
  .map((id) => `[data-testid=row-${id}]`)
  .join();

/** The rows on screen stand below each other, each of the same height. */
function stackRows(): () => void {
  const original = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function rectOf(this: Element): DOMRect {
    const index = [...document.querySelectorAll(ROW_SELECTOR)].indexOf(this);
    if (index < 0) return new DOMRect(0, 0, 0, 0);
    return new DOMRect(0, 200 + index * ROW_HEIGHT, PHONE_WIDTH, ROW_HEIGHT);
  };
  return () => {
    Element.prototype.getBoundingClientRect = original;
  };
}

restoreWindowSizeAfterEach();
beforeEach(() => {
  setWindowSize(PHONE_WIDTH);
  handles.clear();
});

function MountProbe({ onMount }: { readonly onMount: () => void }): ReactNode {
  useEffect(() => onMount(), [onMount]);
  return <span />;
}

describe("a list whose rows can be arranged", () => {
  test("a list nobody can arrange has no handle and nothing in the bar", () => {
    const { bar } = renderBoxes(undefined);
    expect(shows("arrange-handle-a", "row-a-toggle")).toEqual([false, false]);
    expect(bar()).toBeUndefined();
  });

  test("only while sorting a row has a handle and the hint stands above the list", () => {
    const { button, sort, arrange } = renderBoxes(undefined);
    arrange(arrangeApi().api);
    expect(shows("arrange-handle-a", "arrange-hint")).toEqual([false, false]);
    sort();
    expect(screen.getByTestId("arrange-handle-a").getAttribute("aria-label")).toContain("Alpha");
    expect(screen.getByTestId("arrange-hint").textContent).toBe("Hold the handle to sort");

    act(() => button("done")?.onPress());
    expect(shows("arrange-handle-a", "arrange-hint")).toEqual([false, false]);
  });

  test("starting to arrange keeps the list mounted", () => {
    const onMount = mock();
    const list = (api: ArrangeApi | undefined) => (
      <ArrangeProvider api={api}>
        <NativeDataTable
          columns={columns}
          rows={boxes}
          headerSlot={<MountProbe onMount={onMount} />}
        />
      </ArrangeProvider>
    );
    const view = renderNative(list(undefined), { controls });
    view.update(list(arrangeApi().api));
    expect(onMount).toHaveBeenCalledTimes(1);
  });

  test("the count stands beside the title, a row without sub-rows has nothing to open", () => {
    renderBoxes(arrangeApi().api);
    expect(screen.getByTestId("row-a").textContent).toContain("2 parts");
    expect(shows("row-a-toggle", "row-c-toggle")).toEqual([true, false]);
  });

  test("a row without sub-rows keeps its button, the others offer it once opened", () => {
    renderNative(
      <ArrangeProvider api={arrangeApi().api}>
        <NativeDataTable
          columns={columns}
          rows={boxes}
          phoneRow={{ countField: "partCount" }}
          rowActions={[{ id: "report", label: "Report", display: "button", onTrigger: () => {} }]}
          onToggleRowExpanded={() => {}}
          renderExpandedRow={() => null}
        />
      </ArrangeProvider>,
      { controls },
    );
    expect(shows("row-a-button-report", "row-c-button-report")).toEqual([false, true]);
  });

  test("the round button opens the sub-rows with their own handles and closes them again", () => {
    renderBoxes(arrangeApi().api).sort();
    fireEvent.click(screen.getByTestId("row-a-toggle"));
    const opened = within(screen.getByTestId("row-a-expansion"));
    opened.getByTestId("arrange-handle-a1");
    opened.getByText("Nut");
    fireEvent.click(screen.getByTestId("row-a-toggle"));
    expect(shows("row-a-expansion")).toEqual([false]);
  });

  test("the bar opens and closes all rows that have sub-rows", () => {
    const { bar } = renderBoxes(arrangeApi().api);
    const opened = () => shows("row-a-expansion", "row-b-expansion", "row-c-expansion");
    expect(bar()?.label).toBe("Expand all");
    act(() => bar()?.onPress());
    expect(opened()).toEqual([true, true, false]);
    expect(bar()?.label).toBe("Collapse all");
    act(() => bar()?.onPress());
    expect(opened()).toEqual([false, false, false]);
  });

  test("a wide window starts with all rows open", async () => {
    setWindowSize(TABLET_WIDTH);
    renderBoxes(arrangeApi().api);
    await waitFor(() => expect(shows("row-a-expansion", "row-b-expansion")).toEqual([true, true]));
  });
});

describe("an arranged list on Android", () => {
  onPlatform("android");

  test("opens and closes all rows from the menu of the bar", () => {
    const { spec } = renderBoxes(arrangeApi().api);
    const entry = () =>
      spec()
        ?.buttons?.find((button) => button.key === "more")
        ?.menu?.find((item) => item.key === "expand-all");
    expect(spec()?.leading).toBeUndefined();
    expect(entry()?.label).toBe("Expand all");
    act(() => entry()?.onPress());
    expect(shows("row-a-expansion", "row-b-expansion")).toEqual([true, true]);
    expect(entry()?.label).toBe("Collapse all");
  });
});

describe("arranging without dragging", () => {
  test("the handle offers a step up and a step down", () => {
    const steps: string[] = [];
    const props = stepAccessibilityProps(
      (key) => key,
      (direction) => steps.push(direction),
    );
    expect(props.accessibilityActions?.map((action) => action.name)).toEqual(["up", "down"]);
    for (const actionName of ["down", "other", "up"]) {
      props.onAccessibilityAction?.({ nativeEvent: { actionName } } as never);
    }
    expect(steps).toEqual(["down", "up"]);
  });

  const at = (parentId: string | null, beforeId: string | null) => ({ parentId, beforeId });
  test.each<
    [
      string,
      readonly string[],
      Parameters<NonNullable<typeof board>["step"]>[0],
      Partial<ArrangeMove>,
    ]
  >([
    [
      "a step stores where the row came from and where it goes",
      [],
      { id: "a", parentId: null, label: "Alpha" },
      { id: "a", from: at(null, "b"), to: at(null, "c") },
    ],
    [
      "a sub-row steps on into the next row and names it",
      ["a", "b"],
      { id: "a2", parentId: "a", label: "Nut" },
      { id: "a2", from: at("a", null), to: at("b", "b1"), parentLabel: "Beta" },
    ],
  ])("%s", async (_name, open, row, expected) => {
    const { api, moves } = arrangeApi();
    renderBoxes(api, open);
    await act(async () => board?.step(row, "down", api.move));
    expect(moves).toMatchObject([expected]);
  });

  const titled = (id: string) => ({ id, title: id });
  const listed = arrangeRowsOf(
    new Map([
      [null, ["a", "b"].map(titled)],
      ["a", [titled("a1")]],
    ]),
  );
  test.each<[string, "up" | "down", ReturnType<typeof arrangeStep>]>([
    ["a", "up", undefined],
    ["b", "down", undefined],
    ["a1", "up", undefined],
    ["b", "up", { parentId: null, beforeId: "a" }],
  ])("the ends of the list are the ends of the way: %s %s", (id, direction, target) => {
    expect(arrangeStep(listed, id, direction)).toEqual(target);
  });
});

describe("dragging at the handle", () => {
  let restoreRects = (): void => {};
  beforeEach(() => {
    restoreRects = stackRows();
  });
  afterEach(() => restoreRects());

  test("shows the floating row and the gap, and stores the place it was dropped at", async () => {
    const { api, moves } = arrangeApi();
    renderBoxes(api).sort();
    await pickUp("a");
    within(screen.getByTestId("arrange-float")).getByText("Alpha");
    expect(shows("arrange-gap")).toEqual([true]);

    dragBy("a", 3);
    await drop("a");
    await waitFor(() => expect(moves).toHaveLength(1));
    expect(moves[0]).toMatchObject({ from: { beforeId: "b" }, to: { beforeId: null } });
    await waitFor(() => expect(shows("arrange-gap")).toEqual([false]));
  });

  test("a sub-row over another row marks it and says where it goes", async () => {
    setWindowSize(TABLET_WIDTH);
    const { api, moves } = arrangeApi();
    renderBoxes(api, ["a", "b"]).sort();
    await pickUp("a1");
    expect(shows("arrange-destination")).toEqual([false]);

    // Rows from the top: a, a1, a2, b, b1, c.
    dragBy("a1", 2);
    await waitFor(() => expect(shows("arrange-target-b")).toEqual([true]));
    expect(screen.getByTestId("arrange-destination").textContent).toContain("Beta");
    await drop("a1");
    await waitFor(() => expect(moves).toHaveLength(1));
    expect(moves[0]).toMatchObject({ to: { parentId: "b", beforeId: "b1" }, parentLabel: "Beta" });
  });

  test("a row at the lower edge scrolls the list only once it is dragged down", async () => {
    setWindowSize(PHONE_WIDTH, 300);
    const scrolled = spyOn(HTMLElement.prototype, "scroll").mockImplementation(() => {});
    try {
      renderBoxes(arrangeApi().api).sort();
      await pickUp("b");
      dragBy("b", -0.2);
      for (let frame = 0; frame < 3; frame += 1) await new Promise(requestAnimationFrame);
      expect(scrolled).not.toHaveBeenCalled();

      dragBy("b", 0.2);
      await waitFor(() => expect(scrolled).toHaveBeenCalled());
      await drop("b");
    } finally {
      scrolled.mockRestore();
    }
  });

  test.each<[string, boolean, number]>([
    ["a drag the system takes away stores nothing", true, 0],
    ["when nothing was stored the row stands where it was", false, 1],
  ])("%s", async (_name, cancelled, stored) => {
    const move = mock(async (_move: ArrangeMove) => false);
    renderBoxes({ hint: undefined, move }).sort();
    await pickUp("a");
    dragBy("a", 3);
    await drop("a", cancelled);
    await waitFor(() => expect(shows("arrange-float", "arrange-gap")).toEqual([false, false]));
    expect(move).toHaveBeenCalledTimes(stored);
    const order = screen.getAllByTestId(/^row-[abc]$/).map((node) => node.dataset["testid"]);
    expect(order).toEqual(["row-a", "row-b", "row-c"]);
  });
});

function renderRowPage(subRows: readonly ListRowViewModel[]): void {
  const { api } = arrangeApi();
  const content = () => (
    <ArrangeProvider api={api} parentId="a">
      <NativeDataTable columns={columns} rows={subRows} />
    </ArrangeProvider>
  );
  const related = { title: "Parts", content, add: undefined, arrange: api };
  const detail = { title: "Alpha", row: rowOf("a", "Alpha", 2), entries: [], actions: [] };
  const header = recordedHeader();
  renderNative(
    <RowDetailView
      onActionDone={() => {}}
      detail={{ ...detail, related: { ...related, openDetail: () => {} } }}
    />,
    { controls, header },
  );
  const more = header.specs.at(-1)?.buttons?.find((button) => button.key === "more");
  const entry = more?.menu?.find((item) => item.key === "action:sort-rows");
  if (entry !== undefined) act(() => entry.onPress());
}

// The arrange hint describes the whole list, so the page of one row shows none.
test("the page of a row being sorted has handles on its sub-rows and no hint", () => {
  renderRowPage(parts["a"] ?? []);
  expect(shows("row-detail-related", "arrange-hint")).toEqual([true, false]);
  within(screen.getByTestId("row-detail-related")).getByTestId("arrange-handle-a1");
});
