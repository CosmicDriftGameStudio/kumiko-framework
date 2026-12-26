// The list as a whole page: what its bar takes over, its notices, and where a tap on a row leads.
import { describe, expect, mock, test } from "bun:test";
import type {
  EntityDefinition,
  EntityListScreenDefinition,
  ProjectionListScreenDefinition,
  RowAction,
} from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import { type ReactElement, type ReactNode, useState } from "react";
import { ScreenStateFrameContext } from "../../app/screen-state-frame.tsx";
import { EmbeddedScreenProvider } from "../../context/embedded-screen-context.tsx";
import type { DispatcherError, QueryResult } from "../../headless/index.ts";
import {
  DispatcherProvider,
  ExtensionSectionsProvider,
  NavProvider,
  RenderList,
} from "../../index.ts";
import { createStubNav } from "../../testing.ts";
import { createMockDispatcher, screen, waitFor } from "../../web/__tests__/test-utils.tsx";
import { mockNativeStack } from "../test-setup/native-stack-fake.ts";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";
import { leaseTable, renderAsScreen, renderTable, toolbarAction } from "./_list-stage.tsx";
import { renderNative } from "./native-test-utils.tsx";

mockSafeAreaContext();
mockNativeStack();
const { NativeBanner } = await import("../banner.tsx");
const { NativeButton } = await import("../button.tsx");
const { NativeInput } = await import("../input.tsx");
const { ScreenEntry } = await import("../native-screen-entry.tsx");
const { NativeScreenStateFrame } = await import("../screen-state-frame.tsx");
const { ScreenHeaderContext } = await import("../screen-header.ts");
const { ScreenTitleContext } = await import("../screen-title-context.ts");
const { RowDetailContext } = await import("../row-detail-store.ts");
const { GapBoardContext } = await import("../shell-shared.ts");
const { createGapBoard } = await import("../gaps.ts");

const gone = (testId: string) => expect(screen.queryByTestId(testId)).toBeNull();
const expectAbove = (upper: Node, lower: Node) =>
  expect(upper.compareDocumentPosition(lower) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

const searchInput = (value: string, placeholder: string, onChange = (_text: string) => {}) => (
  <NativeInput
    kind="text"
    id="s"
    name="s"
    value={value}
    onChange={onChange}
    placeholder={placeholder}
  />
);

describe("a list that is the screen", () => {
  const primary = (id: string, onTrigger = () => {}) =>
    ({ id, label: "New lease", style: "primary", onTrigger }) as const;

  test.each([
    ["called create", { id: "create" }],
    ["with the create intent", { id: "invite", intent: "create" as const }],
  ])("an action %s is the bar's plus button and leaves the list", (_name, { id, ...intent }) => {
    const onTrigger = mock(() => {});
    const { bar, enableLargeTitle } = renderAsScreen({
      toolbarEnd: toolbarAction({ ...primary(id, onTrigger), ...intent }),
    });
    expect(enableLargeTitle).toHaveBeenCalled();
    expect(screen.queryByText("New lease")).toBeNull();
    const plus = bar().buttons?.[0];
    expect(plus).toMatchObject({ label: "New lease", symbol: "plus" });
    plus?.onPress();
    expect(onTrigger).toHaveBeenCalledTimes(1);
  });

  test("a primary action without a create intent stands in the bar by its name, without a plus", () => {
    const { bar, button } = renderAsScreen({ toolbarEnd: toolbarAction(primary("invite")) });
    expect(button("create").label).toBe("New lease");
    expect(bar().buttons?.map((entry) => entry.symbol)).not.toContain("plus");
  });

  test("a list short enough to scan has neither search nor filter in the bar", () => {
    const { bar } = renderAsScreen({
      hasMore: false,
      toolbarStart: searchInput("", "Search"),
      filterFacets: [{ field: "s", label: "Status", options: [{ value: "a", label: "A" }] }],
      onFilterChange: () => {},
    });
    expect(bar().search).toBeUndefined();
    expect(bar().buttons?.map((button) => button.key) ?? []).not.toContain("filter");
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  test.each(["Search", "Search…"])("the search leaves the list with its hint: %s", (hint) => {
    const onChange = mock((_text: string) => {});
    const { bar } = renderAsScreen({ toolbarStart: searchInput("", hint, onChange) });
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(bar().search?.placeholder).toBe("Search");
    bar().search?.onChangeText("api");
    expect(onChange).toHaveBeenCalledWith("api");
  });

  test("outside a navigation the search stays a normal input in the list", () => {
    renderTable({ toolbarStart: searchInput("", "Search") });
    screen.getByRole("textbox");
  });

  test("a search without hits says so with the search text", () => {
    renderAsScreen({ rows: [], toolbarStart: searchInput("zzz", "") });
    expect(screen.getByRole("heading").textContent).toBe("No results for “zzz”");
  });

  test.each([
    ["leaves the create action to the bar", undefined, 0],
    [
      "keeps the one create button it brings",
      <NativeButton key="own" testId="render-list-empty-create">
        New lease
      </NativeButton>,
      1,
    ],
  ])("an empty list %s", (_name, emptyState, inList) => {
    renderAsScreen({ rows: [], toolbarEnd: toolbarAction(primary("create")), emptyState });
    gone("list-empty-create");
    expect(screen.queryAllByText("New lease")).toHaveLength(inList);
  });

  test.each<[string, string | undefined, string, boolean]>([
    ["left out when the bar already shows it", "Leases", "Leases", false],
    ["kept beside another title in the bar", "Leases", "Old leases", true],
    ["kept without a bar title", undefined, "Leases", true],
  ])("the toolbar title is %s", (_name, barTitle, toolbarTitle, kept) => {
    renderNative(
      <ScreenTitleContext value={barTitle}>{leaseTable({ toolbarTitle })}</ScreenTitleContext>,
    );
    expect(screen.queryAllByText(toolbarTitle)).toHaveLength(kept ? 1 : 0);
  });

  test("stacked notices in the header slot keep a gap between them", () => {
    renderTable({
      headerSlot: (
        <>
          <NativeBanner variant="error">Refused</NativeBanner>
          <NativeBanner variant="info">Stale</NativeBanner>
        </>
      ),
    });
    const slot = screen.getByText("Refused").closest("[role=alert]")?.parentElement;
    expect(getComputedStyle(slot as HTMLElement).gap).toBe("12px");
  });
});

const TASK: EntityDefinition = {
  name: "task",
  fields: { title: { type: "text", allowPlaintext: "is_business_data" } },
};
const entityList: EntityListScreenDefinition = {
  id: "task-list",
  type: "entityList",
  entity: "task",
  columns: ["title"],
};
const projectionList: ProjectionListScreenDefinition = {
  id: "task-list",
  type: "projectionList",
  query: "tasks:query:task:overview",
  columns: ["title"],
};
const TASKS = [{ id: "t1", title: "Pay rent" }];

describe("an entity list drawn with the native blocks", () => {
  const taskList = (props: Partial<Parameters<typeof RenderList>[0]>) => (
    <RenderList screen={entityList} entity={TASK} rows={TASKS} featureName="tasks" {...props} />
  );
  const withHeaderSlot = (component: string) => (
    <ExtensionSectionsProvider value={{ "task-cap": () => <div data-testid="cap">2 / 10</div> }}>
      {taskList({
        screen: { ...entityList, slots: { header: { react: { __component: component } } } },
      })}
    </ExtensionSectionsProvider>
  );
  const asPage = (list: ReactElement) => (
    <ScreenTitleContext value="tasks:screen:task-list">
      <ScreenHeaderContext
        value={{ setSpec: () => {}, enableLargeTitle: () => {}, setTitle: () => {} }}
      >
        {list}
      </ScreenHeaderContext>
    </ScreenTitleContext>
  );

  test.each([
    ["inside another page", (list: ReactElement) => list],
    ["owning the navigation header", asPage],
  ])("%s it shows its header slot once, above the rows", (_name, frame) => {
    renderNative(frame(withHeaderSlot("task-cap")), { nativePrimitives: true });
    expectAbove(screen.getByTestId("cap"), screen.getByText("Pay rent"));
  });

  test("an unregistered header slot renders nothing and does not throw", () => {
    renderNative(withHeaderSlot("missing"), { nativePrimitives: true });
    gone("cap");
    screen.getByText("Pay rent");
  });

  test("a blocked create prints its reason once", () => {
    const blocked = { rows: [], onCreate: () => {}, createDisabledReason: "Limit reached" };
    renderNative(taskList(blocked), { nativePrimitives: true });
    expect(screen.getAllByText("Limit reached")).toHaveLength(1);
  });
});

type ListScreen = EntityListScreenDefinition | ProjectionListScreenDefinition;

/** The declared list as a page of the app; `show(false)` leaves it, `show(true)` opens it again. */
function renderEntry(
  list: ListScreen,
  query: () => Promise<QueryResult<unknown>>,
  frame = (page: ReactElement) => page,
  onQuery: (payload: unknown) => void = () => {},
) {
  const navigations: unknown[] = [];
  const drawnPages: string[] = [];
  const feature = {
    featureName: "tasks",
    entities: { task: TASK },
    screens: [
      list,
      {
        id: "task-file",
        type: "projectionDetail",
        detailFor: "task",
        query: "tasks:query:task:detail",
        layout: { sections: [] },
      },
      { id: "task-form", type: "entityEdit", entity: "task", layout: { sections: [] } },
    ],
  } as const;
  const dispatcher = createMockDispatcher({
    query: (_type: string, payload: unknown) => {
      onQuery(payload);
      return query();
    },
  });
  const page = (shown: boolean) =>
    frame(
      <DispatcherProvider dispatcher={dispatcher} retainedAnswers={5}>
        <ScreenStateFrameContext value={NativeScreenStateFrame}>
          <GapBoardContext value={createGapBoard()}>
            <RowDetailContext value={(detail) => void drawnPages.push(detail.title)}>
              {shown && (
                <ScreenEntry app={{ features: [feature] }} route={{ screenId: "task-list" }} />
              )}
            </RowDetailContext>
          </GapBoardContext>
        </ScreenStateFrameContext>
      </DispatcherProvider>,
    );
  const { update } = renderNative(page(true), {
    nativePrimitives: true,
    appFeatures: [feature],
    nav: { navigate: (target) => void navigations.push(target) },
  });
  return { navigations, drawnPages, show: (shown: boolean) => update(page(shown)) };
}

const OFFLINE: DispatcherError = {
  code: "network_error",
  httpStatus: 0,
  i18nKey: "dispatcher.errors.network",
  message: "offline",
};
const answered = async (): Promise<QueryResult<unknown>> => ({
  isSuccess: true,
  data: { rows: TASKS, nextCursor: null, total: 1 },
});
const failed = async (): Promise<QueryResult<unknown>> => ({ isSuccess: false, error: OFFLINE });

describe.each<[string, ListScreen]>([
  ["projectionList", projectionList],
  ["entityList", entityList],
])("the notices of a native %s", (_kind, list) => {
  test("a failed reload leads the scrolling list, above the old rows", async () => {
    let answer = answered;
    const { show } = renderEntry(list, () => answer());
    await waitFor(() => screen.getByText("Pay rent"));
    show(false);
    answer = failed;
    show(true);

    const notice = await screen.findByTestId("kumiko-screen-error");
    expect(screen.getByTestId("render-list-table").contains(notice)).toBe(true);
    expectAbove(notice, screen.getByText("Pay rent"));
    screen.getByTestId("kumiko-screen-retry");
  });

  test.each([
    ["error", failed],
    ["loading", () => new Promise<never>(() => {})],
  ])("without any answer the %s notice stands in a scroll area of its own", async (kind, query) => {
    renderEntry(list, query);
    const notice = await screen.findByTestId(`kumiko-screen-${kind}`);
    gone("render-list-table");
    expect(screen.getByTestId("screen-state-frame").contains(notice)).toBe(true);
  });

  test("embedded in another page the notice gets no scroll area of its own", async () => {
    renderEntry(list, failed, (page) => <EmbeddedScreenProvider>{page}</EmbeddedScreenProvider>);
    await screen.findByTestId("kumiko-screen-error");
    gone("screen-state-frame");
  });
});

describe("a tap on a row of a declared list", () => {
  const edit: RowAction = {
    kind: "navigate",
    id: "edit",
    label: "Edit",
    screen: "task-form",
    entityId: "id",
  };
  const open = { id: "open", label: "Open", rowClick: true } as const;
  const listWith = (action: RowAction): ListScreen => ({
    ...projectionList,
    rowActions: [action, edit],
  });
  const toScreen = (target: string) =>
    listWith({ ...open, kind: "navigate", screen: target, entityId: "id" });

  test.each<[string, ListScreen, object]>([
    [
      "a rowClick action naming a detail screen",
      toScreen("task-file"),
      { screenId: "task-file", entityId: "t1" },
    ],
    [
      "a rowClick action naming an entity",
      listWith({ ...open, kind: "navigate", entity: "task", entityId: "id" }),
      { entity: "task", id: "t1" },
    ],
    [
      "an entityList without a rowClick action",
      { ...entityList, rowActions: [edit] },
      { entity: "task", id: "t1" },
    ],
  ])("%s opens that page, not one drawn from the row", async (_name, list, target) => {
    const { navigations, drawnPages } = renderEntry(list, answered);
    await userEvent.click(await screen.findByText("Pay rent"));
    expect(navigations).toHaveLength(1);
    expect(navigations[0]).toMatchObject(target);
    expect(drawnPages).toEqual([]);
  });

  test.each<[string, ListScreen]>([
    ["naming a form", toScreen("task-form")],
    ["that is a drawer", listWith({ ...open, kind: "drawer", screen: "task-file" })],
  ])("a rowClick action %s stays an action of the page drawn from the row", async (_name, list) => {
    const { navigations, drawnPages } = renderEntry(list, answered);
    await userEvent.click(await screen.findByText("Pay rent"));
    expect(navigations).toStrictEqual([]);
    expect(drawnPages).toEqual(["Pay rent"]);
  });
});

function WithNavState({ children }: { readonly children: ReactNode }): ReactNode {
  const [searchParams, setParams] = useState<Record<string, string>>({});
  const nav = createStubNav({
    searchParams,
    setSearchParams: (next) =>
      setParams((current) => {
        const merged = { ...current };
        for (const [name, value] of Object.entries(next)) {
          if (value === null) delete merged[name];
          else merged[name] = value;
        }
        return merged;
      }),
  });
  return <NavProvider value={nav}>{children}</NavProvider>;
}

describe("named filters on a short list", () => {
  test("stand above the rows, and picking one changes the query", async () => {
    const payloads: unknown[] = [];
    renderEntry(
      {
        ...projectionList,
        namedFilters: [
          { id: "open", label: "Open" },
          { id: "resolved", label: "Resolved" },
        ],
        defaultNamedFilter: "open",
      },
      async () => answered(),
      (page) => (
        <ScreenTitleContext value="tasks:screen:task-list">
          <ScreenHeaderContext
            value={{ setSpec: () => {}, enableLargeTitle: () => {}, setTitle: () => {} }}
          >
            <WithNavState>{page}</WithNavState>
          </ScreenHeaderContext>
        </ScreenTitleContext>
      ),
      (payload) => payloads.push(payload),
    );
    const chip = (id: string) => screen.getByTestId(`list-filter-chip-__namedFilter-${id}`);
    await waitFor(() => screen.getByText("Pay rent"));
    expect(payloads.at(-1)).toMatchObject({ namedFilter: "open" });
    expect(chip("open").getAttribute("aria-selected")).toBe("true");

    await userEvent.setup().click(chip("resolved"));

    await waitFor(() => expect(payloads.at(-1)).toMatchObject({ namedFilter: "resolved" }));
    expect(chip("resolved").getAttribute("aria-selected")).toBe("true");
  });
});
