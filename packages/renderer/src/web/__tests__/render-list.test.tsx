import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import type {
  EntityDefinition,
  EntityListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useState } from "react";
import type { ExtensionSectionProps } from "../../index.ts";
import { ExtensionSectionsProvider, RenderList } from "../../index.ts";
import { type DataTableProps, PrimitivesProvider } from "../../primitives.tsx";
import { createStubPrimitives } from "../../testing.ts";
import { fireEvent, render, screen } from "./test-utils.tsx";

const taskEntity = {
  fields: {
    title: { type: "text", sortable: true },
    status: { type: "text" },
    isUrgent: { type: "boolean" },
    priority: { type: "number" },
  },
} as unknown as EntityDefinition;

const listScreen: EntityListScreenDefinition = {
  id: "tasks:screen:task-list",
  type: "entityList",
  entity: "task",
  columns: [
    "title",
    "status",
    "isUrgent",
    { field: "priority", renderer: { format: "priority" as const, prefix: "P" } },
  ],
};

const Counter = (): ReactNode => {
  const [count, setCount] = useState(0);
  return (
    <button type="button" data-testid="list-header-counter" onClick={() => setCount(count + 1)}>
      {count}
    </button>
  );
};

describe("RenderList", () => {
  test("empty state when rows is empty", () => {
    render(<RenderList screen={listScreen} entity={taskEntity} rows={[]} featureName="tasks" />);
    // Default-Primitive appends "-empty" to the DataTable testId.
    screen.getByTestId("render-list-table-empty");
    expect(screen.queryByTestId("render-list-table")).toBeNull();
  });

  test("custom emptyState overrides the default message", () => {
    render(
      <RenderList
        screen={listScreen}
        entity={taskEntity}
        rows={[]}
        featureName="tasks"
        emptyState={<span data-testid="custom-empty">nix da</span>}
      />,
    );
    screen.getByTestId("custom-empty");
  });

  test("renders a thead with one <th> per column, labeled via translate", () => {
    render(
      <RenderList
        screen={listScreen}
        entity={taskEntity}
        rows={[]}
        featureName="tasks"
        translate={(key) => `T(${key})`}
        emptyState={<span />}
      />,
    );
    // Empty-state branch short-circuits before thead; push a row in.
    render(
      <RenderList
        screen={listScreen}
        entity={taskEntity}
        rows={[{ id: "1", title: "Foo", status: "open", isUrgent: false, priority: 3 }]}
        featureName="tasks"
        translate={(key) => `T(${key})`}
      />,
    );
    expect(screen.getByTestId("column-title").textContent).toBe("T(tasks:entity:task:field:title)");
    expect(screen.getByTestId("column-priority").textContent).toBe(
      "T(tasks:entity:task:field:priority)",
    );
  });

  test("sortable column gets data-sortable attribute; non-sortable does not", () => {
    render(
      <RenderList
        screen={listScreen}
        entity={taskEntity}
        rows={[{ id: "1", title: "Foo", status: "open", isUrgent: false, priority: 3 }]}
        featureName="tasks"
      />,
    );
    expect(screen.getByTestId("column-title").getAttribute("data-sortable")).toBe("true");
    expect(screen.getByTestId("column-status").getAttribute("data-sortable")).toBeNull();
  });

  test("renders one row per item, one cell per column, with formatted values", () => {
    render(
      <RenderList
        screen={listScreen}
        entity={taskEntity}
        rows={[
          { id: "r1", title: "Alpha", status: "open", isUrgent: true, priority: 3 },
          { id: "r2", title: "Beta", status: "done", isUrgent: false, priority: 1 },
        ]}
        featureName="tasks"
      />,
    );

    // Row 1
    expect(screen.getByTestId("cell-r1-title").textContent).toBe("Alpha");
    expect(screen.getByTestId("cell-r1-isUrgent").textContent).toBe("Yes");
    expect(screen.getByTestId("cell-r1-priority").textContent).toBe("P3"); // custom renderer

    // Row 2
    expect(screen.getByTestId("cell-r2-isUrgent").textContent).toBe("—No"); // false → placeholder + sr-only No
    expect(screen.getByTestId("cell-r2-priority").textContent).toBe("P1");
  });

  test("onRowClick fires with the ListRowViewModel when present; no-op without", () => {
    const onClick = mock();
    render(
      <RenderList
        screen={listScreen}
        entity={taskEntity}
        rows={[{ id: "r1", title: "A", status: "open", isUrgent: false, priority: 0 }]}
        featureName="tasks"
        onRowClick={onClick}
      />,
    );
    fireEvent.click(screen.getByTestId("row-r1"));
    expect(onClick).toHaveBeenCalledTimes(1);
    const arg = onClick.mock.lastCall?.[0] as { id: string; values: Record<string, unknown> };
    expect(arg.id).toBe("r1");
    expect(arg.values["title"]).toBe("A");
  });

  test("throws on unknown field in a column — boot-validator miss should fail loud", () => {
    const badScreen: EntityListScreenDefinition = {
      id: "tasks:screen:bad-list",
      type: "entityList",
      entity: "task",
      columns: ["ghost"],
    };
    expect(() =>
      render(
        <RenderList
          screen={badScreen}
          entity={taskEntity}
          rows={[{ id: "r1", ghost: "x" }]}
          featureName="tasks"
        />,
      ),
    ).toThrow(/unknown field "ghost"/);
  });
});

const ListHeader = (props: ExtensionSectionProps) => (
  <div data-testid="list-header-slot">
    header for {props.entityName} (id={String(props.entityId)}) (screen=
    {String(props.screenId)})
  </div>
);

const seenHeaderSlots: ReactNode[] = [];
const CapturingTable = (props: DataTableProps): ReactNode => {
  seenHeaderSlots.push(props.headerSlot);
  return null;
};

describe("RenderList — slots.header", () => {
  const screenWithHeader: EntityListScreenDefinition = {
    ...listScreen,
    slots: { header: { react: { __component: "list-cap-header" } } },
  };

  test("renders the header component in the toolbar, not above the title", () => {
    render(
      <ExtensionSectionsProvider value={{ "list-cap-header": ListHeader }}>
        <RenderList screen={screenWithHeader} entity={taskEntity} rows={[]} featureName="tasks" />
      </ExtensionSectionsProvider>,
    );
    const header = screen.getByTestId("list-header-slot");
    expect(header.textContent).toContain("header for task");
    // List context → no row → entityId is null.
    expect(header.textContent).toContain("id=null");
    // Core edit: the header slot gets THIS list's screenId so a control like
    // the tags TagFilter can drive its url-filter state (useListUrlState).
    expect(header.textContent).toContain(`screen=${screenWithHeader.id}`);
    // Placement regression: the header slot lives INSIDE the
    // Toolbar container (toolbarEnd), NOT as a loose node above the
    // screen title.
    const toolbar = screen.getByTestId("render-list-table-toolbar");
    expect(toolbar.contains(header)).toBe(true);
    expect(screen.getAllByTestId("list-header-slot")).toHaveLength(1);
  });

  test("the header component keeps its local state when notices appear and disappear", () => {
    const mountList = (notices: ReactNode) => (
      <ExtensionSectionsProvider value={{ "list-cap-header": Counter }}>
        <RenderList
          screen={screenWithHeader}
          entity={taskEntity}
          rows={[]}
          featureName="tasks"
          notices={notices}
        />
      </ExtensionSectionsProvider>
    );
    const { rerender } = render(mountList(undefined));
    fireEvent.click(screen.getByTestId("list-header-counter"));
    expect(screen.getByTestId("list-header-counter").textContent).toBe("1");

    rerender(mountList(<div data-testid="list-notice">failed</div>));
    expect(screen.getByTestId("list-header-counter").textContent).toBe("1");

    rerender(mountList(undefined));
    expect(screen.getByTestId("list-header-counter").textContent).toBe("1");
  });

  test("without slots.header, nothing is rendered (no crash)", () => {
    render(<RenderList screen={listScreen} entity={taskEntity} rows={[]} featureName="tasks" />);
    expect(screen.queryByTestId("list-header-slot")).toBeNull();
  });

  test("slots.header set, but component not registered → no crash, no header", () => {
    spyOn(console, "warn").mockImplementation(() => {});
    render(
      <ExtensionSectionsProvider value={{}}>
        <RenderList screen={screenWithHeader} entity={taskEntity} rows={[]} featureName="tasks" />
      </ExtensionSectionsProvider>,
    );
    expect(screen.queryByTestId("list-header-slot")).toBeNull();
  });

  test("an unregistered header slot passes no headerSlot and still warns", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    seenHeaderSlots.length = 0;
    render(
      <PrimitivesProvider value={createStubPrimitives({ DataTable: CapturingTable })}>
        <ExtensionSectionsProvider value={{}}>
          <RenderList screen={screenWithHeader} entity={taskEntity} rows={[]} featureName="tasks" />
        </ExtensionSectionsProvider>
      </PrimitivesProvider>,
    );
    expect(seenHeaderSlots.at(-1)).toBeUndefined();
    expect(String(warn.mock.calls[0]?.[0])).toContain('"list-cap-header"');
  });
});

// 573/1: a mid-test assertion throw would skip the trailing warn.mockRestore()
// above, leaking the spy into every later test — this backstop restores
// unconditionally regardless of how the test exited.
afterEach(() => {
  // biome-ignore lint/suspicious/noConsole: reading the spy handle to restore it, not logging
  const warn = console.warn as unknown as { mockRestore?: () => void };
  warn.mockRestore?.();
});

// The audit log declares a dateRange facet and nothing else, so the
// toolbar's facet cluster must render for a screen with no option-dropdown
// facets at all — otherwise the whole filter is invisible on the one screen
// the feature exists for.
describe("RenderList dateRange facet", () => {
  const rows = [{ id: "1", title: "Foo", status: "open", isUrgent: false, priority: 3 }];

  test("renders both date inputs when it is the only facet", () => {
    render(
      <RenderList
        screen={listScreen}
        entity={taskEntity}
        rows={rows}
        featureName="tasks"
        dateRangeFacets={[{ field: "createdAt", label: "When", from: "", to: "" }]}
        onDateRangeChange={() => {}}
      />,
    );
    expect(screen.getByTestId("facet-daterange-createdAt-from").getAttribute("type")).toBe("date");
    expect(screen.getByTestId("facet-daterange-createdAt-to").getAttribute("type")).toBe("date");
  });

  test("a picked bound reaches onDateRangeChange and constrains the other input", () => {
    const onDateRangeChange = mock();
    render(
      <RenderList
        screen={listScreen}
        entity={taskEntity}
        rows={rows}
        featureName="tasks"
        dateRangeFacets={[{ field: "createdAt", label: "When", from: "2020-06-10", to: "" }]}
        onDateRangeChange={onDateRangeChange}
      />,
    );
    // The `from` bound is the `to` input's floor, so the picker can't offer
    // an inverted range.
    expect(screen.getByTestId("facet-daterange-createdAt-to").getAttribute("min")).toBe(
      "2020-06-10",
    );
    fireEvent.change(screen.getByTestId("facet-daterange-createdAt-to"), {
      target: { value: "2020-06-14" },
    });
    expect(onDateRangeChange).toHaveBeenCalledWith("createdAt", "to", "2020-06-14");
  });
});
