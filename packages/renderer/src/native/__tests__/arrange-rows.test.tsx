import { afterAll, afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { type ComponentProps, type ReactNode, useState } from "react";
import type { ArrangeApi, ArrangeMove } from "../../app/arrange-context.tsx";
import type { ListColumnViewModel, ListRowViewModel } from "../../headless/index.ts";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "../../web/__tests__/test-utils.tsx";
import type { HeaderSpec } from "../header-spec.ts";
import type { NativeSystemControls } from "../system-controls.ts";

await import("../test-setup/react-native-web-alias.ts");
const { Dimensions } = await import("react-native");
const { ArrangeProvider } = await import("../../app/arrange-context.tsx");
const { useArrangeBoard } = await import("../arrange-board.tsx");
const { stepAccessibilityProps } = await import("../arrange-rows.tsx");
const { arrangeRowsOf, arrangeStep } = await import("../arrange-step.ts");
const { NativeDataTable } = await import("../data-table.tsx");
const { RowDetailContext } = await import("../row-detail-store.ts");
const { RowDetailView } = await import("../row-detail.tsx");
const { ScreenHeaderContext } = await import("../screen-header.ts");
const { ScreenTitleContext } = await import("../screen-title-context.ts");
const { SystemControlsContext } = await import("../system-controls.ts");

const PHONE_WIDTH = 390;
const TABLET_WIDTH = 1180;
const ROW_HEIGHT = 40;

const columns: readonly ListColumnViewModel[] = [
  { field: "name", label: "Name", type: "text", sortable: false, cardTitle: true },
];
const phoneRow = { countField: "partCount", countLabelField: "partLabel" };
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
        const id = node
          ?.querySelector('[data-testid^="arrange-handle-"]')
          ?.getAttribute("data-testid");
        if (id != null) handles.set(id.replace("arrange-handle-", ""), props);
      }}
    >
      {props.children}
    </div>
  );
}
function handleOf(id: string): Handle {
  const handle = handles.get(id);
  if (handle === undefined) throw new Error(`no handle on ${id}`);
  return handle;
}

let board: ReturnType<typeof useArrangeBoard>;
function BoardProbe(): ReactNode {
  board = useArrangeBoard();
  return <span />;
}

let headerSpec: HeaderSpec = {};
const header = {
  setSpec: (spec: HeaderSpec) => {
    headerSpec = spec;
  },
  enableLargeTitle: () => {},
};

function Boxes({
  api,
  open = [],
}: {
  readonly api: ArrangeApi | undefined;
  readonly open?: readonly string[];
}): ReactNode {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set(open));
  return (
    <SystemControlsContext value={{ DragHandle: FakeDragHandle }}>
      <ScreenTitleContext value="Boxes">
        <ScreenHeaderContext value={header}>
          <RowDetailContext value={() => {}}>
            <ArrangeProvider api={api}>
              <NativeDataTable
                columns={columns}
                rows={boxes}
                phoneRow={phoneRow}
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
        </ScreenHeaderContext>
      </ScreenTitleContext>
    </SystemControlsContext>
  );
}

function arrangeApi(): { readonly api: ArrangeApi; readonly moves: ArrangeMove[] } {
  const moves: ArrangeMove[] = [];
  return {
    moves,
    api: {
      hint: "Hold the handle to sort",
      move: async (move) => {
        moves.push(move);
        return true;
      },
    },
  };
}

/** The rows on screen stand below each other, each of the same height. */
function stackRows(): () => void {
  const original = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function rectOf(this: Element): DOMRect {
    const isRow = (node: Element): boolean =>
      /^row-(a|b|c|a1|a2|b1)$/.test(node.getAttribute("data-testid") ?? "");
    const index = [...document.querySelectorAll('[data-testid^="row-"]')]
      .filter(isRow)
      .indexOf(this);
    return index < 0
      ? new DOMRect(0, 0, 0, 0)
      : new DOMRect(0, 200 + index * ROW_HEIGHT, PHONE_WIDTH, ROW_HEIGHT);
  };
  return () => {
    Element.prototype.getBoundingClientRect = original;
  };
}

// react-native-web refuses Dimensions.set; useWindowDimensions reads get("window").
const windowSize = spyOn(Dimensions, "get");
function setWindowWidth(width: number): void {
  windowSize.mockReturnValue({ width, height: 900, scale: 2, fontScale: 1 });
}
afterAll(() => windowSize.mockRestore());

beforeEach(() => {
  setWindowWidth(PHONE_WIDTH);
  handles.clear();
  headerSpec = {};
});
afterEach(() => {
  cleanup();
});

describe("a list whose rows can be arranged", () => {
  test("only then a row has a handle, and the hint stands above the list", () => {
    const { rerender } = render(<Boxes api={undefined} />);
    expect(screen.queryByTestId("arrange-handle-a")).toBeNull();
    expect(screen.queryByTestId("row-a-toggle")).toBeNull();
    expect(headerSpec.leading).toBeUndefined();

    rerender(<Boxes api={arrangeApi().api} />);
    expect(screen.getByTestId("arrange-handle-a").getAttribute("aria-label")).toContain("Alpha");
    expect(screen.getByTestId("arrange-hint").textContent).toBe("Hold the handle to sort");
  });

  test("the count stands beside the title, a row without sub-rows has nothing to open", () => {
    render(<Boxes api={arrangeApi().api} />);
    expect(screen.getByTestId("row-a").textContent).toContain("2 parts");
    expect(screen.queryByTestId("row-a-toggle")).not.toBeNull();
    expect(screen.queryByTestId("row-c-toggle")).toBeNull();
  });

  test("the round button opens the sub-rows with their own handles and closes them again", () => {
    render(<Boxes api={arrangeApi().api} />);
    fireEvent.click(screen.getByTestId("row-a-toggle"));
    const opened = within(screen.getByTestId("row-a-expansion"));
    expect(opened.getByTestId("arrange-handle-a1")).toBeDefined();
    expect(opened.getByText("Nut")).toBeDefined();
    fireEvent.click(screen.getByTestId("row-a-toggle"));
    expect(screen.queryByTestId("row-a-expansion")).toBeNull();
  });

  test("the bar opens and closes all rows that have sub-rows", () => {
    render(<Boxes api={arrangeApi().api} />);
    expect(headerSpec.leading?.label).toBe("Expand all");
    act(() => headerSpec.leading?.onPress());
    expect(screen.queryByTestId("row-a-expansion")).not.toBeNull();
    expect(screen.queryByTestId("row-b-expansion")).not.toBeNull();
    expect(screen.queryByTestId("row-c-expansion")).toBeNull();
    expect(headerSpec.leading?.label).toBe("Collapse all");
    act(() => headerSpec.leading?.onPress());
    expect(screen.queryByTestId("row-a-expansion")).toBeNull();
  });

  test("a wide window starts with all rows open", async () => {
    setWindowWidth(TABLET_WIDTH);
    render(<Boxes api={arrangeApi().api} />);
    await waitFor(() => expect(screen.queryByTestId("row-b-expansion")).not.toBeNull());
    expect(screen.queryByTestId("row-a-expansion")).not.toBeNull();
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

  test("a step stores where the row came from and where it goes", async () => {
    const { api, moves } = arrangeApi();
    render(<Boxes api={api} />);
    await act(async () =>
      board?.step({ id: "a", parentId: null, label: "Alpha" }, "down", api.move),
    );
    expect(moves).toEqual([
      {
        id: "a",
        label: "Alpha",
        from: { parentId: null, beforeId: "b" },
        to: { parentId: null, beforeId: "c" },
      },
    ]);
  });

  test("a sub-row steps on into the next row and names it", async () => {
    const { api, moves } = arrangeApi();
    render(<Boxes api={api} open={["a", "b"]} />);
    await act(async () => board?.step({ id: "a2", parentId: "a", label: "Nut" }, "down", api.move));
    expect(moves[0]).toEqual({
      id: "a2",
      label: "Nut",
      from: { parentId: "a", beforeId: null },
      to: { parentId: "b", beforeId: "b1" },
      parentLabel: "Beta",
    });
  });

  test("the ends of the list are the ends of the way", () => {
    const rows = arrangeRowsOf(
      new Map([
        [
          null,
          [
            { id: "a", title: "Alpha" },
            { id: "b", title: "Beta" },
          ],
        ],
        ["a", [{ id: "a1", title: "Bolt" }]],
      ]),
    );
    expect(arrangeStep(rows, "a", "up")).toBeUndefined();
    expect(arrangeStep(rows, "b", "down")).toBeUndefined();
    expect(arrangeStep(rows, "a1", "up")).toBeUndefined();
    expect(arrangeStep(rows, "b", "up")).toEqual({ parentId: null, beforeId: "a" });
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
    render(<Boxes api={api} />);
    act(() => handleOf("a").onStart());
    await waitFor(() => expect(screen.queryByTestId("arrange-float")).not.toBeNull());
    expect(within(screen.getByTestId("arrange-float")).getByText("Alpha")).toBeDefined();
    expect(screen.queryByTestId("arrange-gap")).not.toBeNull();

    act(() => handleOf("a").onMove(ROW_HEIGHT * 3));
    await act(async () => handleOf("a").onEnd(false));
    await waitFor(() => expect(moves).toHaveLength(1));
    expect(moves[0]?.from).toEqual({ parentId: null, beforeId: "b" });
    expect(moves[0]?.to).toEqual({ parentId: null, beforeId: null });
    await waitFor(() => expect(screen.queryByTestId("arrange-gap")).toBeNull());
  });

  test("a sub-row over another row marks it and says where it goes", async () => {
    setWindowWidth(TABLET_WIDTH);
    const { api, moves } = arrangeApi();
    render(<Boxes api={api} open={["a", "b"]} />);
    act(() => handleOf("a1").onStart());
    await waitFor(() => expect(screen.queryByTestId("arrange-float")).not.toBeNull());
    expect(screen.queryByTestId("arrange-destination")).toBeNull();

    // Rows from the top: a, a1, a2, b, b1, c.
    act(() => handleOf("a1").onMove(ROW_HEIGHT * 2));
    await waitFor(() => expect(screen.queryByTestId("arrange-target-b")).not.toBeNull());
    expect(screen.getByTestId("arrange-destination").textContent).toContain("Beta");
    await act(async () => handleOf("a1").onEnd(false));
    await waitFor(() => expect(moves).toHaveLength(1));
    expect(moves[0]).toMatchObject({ to: { parentId: "b", beforeId: "b1" }, parentLabel: "Beta" });
  });

  test("a drag the system takes away stores nothing", async () => {
    const { api, moves } = arrangeApi();
    render(<Boxes api={api} />);
    act(() => handleOf("a").onStart());
    await waitFor(() => expect(screen.queryByTestId("arrange-float")).not.toBeNull());
    act(() => handleOf("a").onMove(ROW_HEIGHT * 3));
    await act(async () => handleOf("a").onEnd(true));
    expect(screen.queryByTestId("arrange-float")).toBeNull();
    expect(moves).toEqual([]);
  });

  test("when nothing was stored the row stands where it was", async () => {
    const move = mock(async (_move: ArrangeMove) => false);
    render(<Boxes api={{ hint: undefined, move }} />);
    act(() => handleOf("a").onStart());
    await waitFor(() => expect(screen.queryByTestId("arrange-float")).not.toBeNull());
    act(() => handleOf("a").onMove(ROW_HEIGHT * 3));
    await act(async () => handleOf("a").onEnd(false));
    await waitFor(() => expect(screen.queryByTestId("arrange-gap")).toBeNull());
    expect(move).toHaveBeenCalledTimes(1);
    const order = screen.getAllByTestId(/^row-[abc]$/).map((node) => node.dataset["testid"]);
    expect(order).toEqual(["row-a", "row-b", "row-c"]);
  });
});

test("the page of a row has the handles on its sub-rows and the hint below them", () => {
  const { api } = arrangeApi();
  render(
    <SystemControlsContext value={{ DragHandle: FakeDragHandle }}>
      <RowDetailView
        onActionDone={() => {}}
        detail={{
          title: "Alpha",
          row: rowOf("a", "Alpha", 2),
          entries: [],
          actions: [],
          related: {
            title: "Parts",
            content: () => (
              <ArrangeProvider api={api} parentId="a">
                <NativeDataTable columns={columns} rows={parts["a"] ?? []} />
              </ArrangeProvider>
            ),
            add: undefined,
            nav: undefined,
            openDetail: () => {},
            arrange: api,
          },
        }}
      />
    </SystemControlsContext>,
  );
  const card = within(screen.getByTestId("row-detail-related"));
  expect(card.getByTestId("arrange-handle-a1")).toBeDefined();
  expect(
    screen
      .getByTestId("row-detail-related")
      .compareDocumentPosition(screen.getByTestId("arrange-hint")) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
});
