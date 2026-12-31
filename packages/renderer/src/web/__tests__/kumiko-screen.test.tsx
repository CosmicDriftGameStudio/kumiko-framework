import { describe, expect, jest, mock, test } from "bun:test";
import type {
  EntityDefinition,
  EntityListScreenDefinition,
  ProjectionListScreenDefinition,
  ScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import { LIVE_REFETCH_COALESCE_MS } from "../../hooks/live-refetch-scheduler.ts";
import {
  CustomScreensProvider,
  DispatcherProvider,
  HomeScreenProvider,
  KumikoScreen,
  LIVE_RESYNC_EVENT_TYPE,
  lazyScreen,
  NavProvider,
  UserRolesProvider,
} from "../../index.ts";
import { createStubNav } from "../../testing.ts";
import {
  alpha,
  defaultEnText,
  editScreen,
  failure,
  listScreen,
  liveEvents,
  mountTasks,
  openTasks,
  press,
  schema,
  taskEdit,
  taskList,
} from "./_kumiko-screen-helpers.tsx";
import {
  act,
  fireEvent,
  makeDispatcher,
  mountScreen,
  render,
  screen,
  waitFor,
} from "./test-utils.tsx";

/** By qualified name and without the providers of mountScreen. */
const bareScreen = (qn: string) => (
  <DispatcherProvider dispatcher={makeDispatcher()}>
    <KumikoScreen schema={schema} qn={qn} />
  </DispatcherProvider>
);

describe("KumikoScreen: which screen may be shown", () => {
  test("unknown qn shows the unavailable state, its button leads to the start page", () => {
    const navigate = mock((_target: unknown) => {});
    render(
      <NavProvider value={createStubNav({ navigate })}>
        <HomeScreenProvider homeScreenId="task-list">
          {bareScreen("tasks:screen:ghost")}
        </HomeScreenProvider>
      </NavProvider>,
    );
    screen.getByTestId("kumiko-screen-not-found");
    fireEvent.click(screen.getByTestId("kumiko-screen-not-found-home"));
    expect(navigate).toHaveBeenCalledWith({ screenId: "task-list" });
  });

  test("unknown qn without a start page still shows the unavailable state", () => {
    render(bareScreen("tasks:screen:ghost"));
    expect(screen.queryByTestId("kumiko-screen-not-found")).not.toBeNull();
  });

  const restricted = bareScreen("tasks:screen:task-list-restricted");

  test.each<[string, readonly string[] | undefined]>([
    ["without any roles", undefined],
    ["without a matching role", ["Viewer"]],
  ])("role-gated screen %s is denied", (_name, roles) => {
    render(roles ? <UserRolesProvider roles={roles}>{restricted}</UserRolesProvider> : restricted);
    expect(screen.queryByTestId("kumiko-screen-access-denied")).not.toBeNull();
  });

  test("role-gated screen with a matching role renders", async () => {
    render(<UserRolesProvider roles={["Admin"]}>{restricted}</UserRolesProvider>);
    await screen.findByTestId("render-list-table-toolbar");
    expect(screen.queryByTestId("kumiko-screen-access-denied")).toBeNull();
  });

  test("entityEdit with an unknown entity shows the entity-missing placeholder", () => {
    mountTasks(taskEdit({ id: "broken", entity: "ghost-entity" }));
    expect(screen.queryByTestId("kumiko-screen-entity-missing")).not.toBeNull();
  });

  test("custom screen without a registered component: placeholder names feature + screen", () => {
    const dashboard: ScreenDefinition = {
      id: "dashboard",
      type: "custom",
      renderer: { react: "Dashboard" },
    };
    mountTasks(dashboard);

    const placeholder = screen.getByTestId("kumiko-screen-custom-placeholder");
    expect(placeholder.getAttribute("data-variant")).toBe("error");
    expect(placeholder.textContent).toContain("dashboard");
    expect(placeholder.textContent).toContain("tasks");
    expect(placeholder.textContent).toContain("clientFeatures");
  });

  test("custom screen placeholder says which file and which key to add", () => {
    mountTasks({
      id: "board",
      type: "custom",
      renderer: { react: { __component: "TaskBoard" } },
    });

    const text = screen.getByTestId("kumiko-screen-custom-placeholder").textContent;
    expect(text).toContain("src/features/tasks/web/index.ts");
    expect(text).toContain("key board to components");
  });

  test("custom screen registered with lazyScreen: loading banner until its code has arrived", async () => {
    const dashboard: ScreenDefinition = {
      id: "dashboard",
      type: "custom",
      renderer: { react: "Dashboard" },
    };
    let codeArrived: (module: { default: () => ReactNode }) => void = () => {};
    const LazyDashboard = lazyScreen(
      () => new Promise<{ default: () => ReactNode }>((resolve) => (codeArrived = resolve)),
    );
    mountTasks(dashboard, {
      frame: (view) => (
        <CustomScreensProvider value={{ dashboard: LazyDashboard }}>{view}</CustomScreensProvider>
      ),
    });

    expect(screen.queryByTestId("kumiko-screen-loading")).not.toBeNull();

    await act(async () => codeArrived({ default: () => <p>dashboard content</p> }));
    expect((await screen.findByText("dashboard content")).textContent).toBe("dashboard content");
    expect(screen.queryByTestId("kumiko-screen-loading")).toBeNull();
  });
});

describe("KumikoScreen: entityEdit and entityList", () => {
  test("entityEdit renders the form with the fields of its layout", () => {
    mountTasks(editScreen);
    screen.getByTestId("render-edit-form");
    const fields = ["title", "count", "done"].map((field) =>
      screen.queryByTestId(`field-${field}`),
    );
    expect(fields).not.toContain(null);
  });

  test("entityList asks the derived query and passes the clicked row on", async () => {
    const onRowClick = mock((_row: { id: string }) => {});
    const { queries } = await openTasks(listScreen, {
      data: { rows: [alpha], nextCursor: null },
      onRowClick,
    });
    screen.getByTestId("render-list-table");
    expect(screen.getByTestId("cell-r1-title").textContent).toBe("Alpha");
    // Derived query QN matches the server-side qualification rule.
    expect(queries.map((query) => query.type)).toEqual(["tasks:query:task:list"]);

    fireEvent.click(screen.getByTestId("row-r1"));
    expect(onRowClick.mock.calls.map(([row]) => row.id)).toEqual(["r1"]);
  });

  // Without a server SearchAdapter the box is a dead toolbar slot and guarantees a 422.
  test.each<[string, boolean | undefined, boolean | undefined, boolean]>([
    ["shown for a searchable field without the flag", undefined, undefined, true],
    ["searchAdapterMissing beats the auto-detection", undefined, true, false],
    ["searchAdapterMissing beats screen.searchable: true", true, true, false],
    ["screen.searchable: false hides it", false, false, false],
  ])("entityList search box: %s", async (_name, searchable, searchAdapterMissing, visible) => {
    const widget = {
      fields: { title: { type: "text", required: true, searchable: true } },
    } as unknown as EntityDefinition;
    mountScreen(taskList({ entity: "widget", ...(searchable !== undefined && { searchable }) }), {
      feature: {
        entities: { widget },
        ...(searchAdapterMissing !== undefined && { searchAdapterMissing }),
      },
      // Short lists draw no search field.
      data: {
        rows: Array.from({ length: 6 }, (_, i) => ({ id: `r${i}`, title: "Foo" })),
        nextCursor: null,
      },
    });
    await screen.findByTestId("row-r0");
    expect(document.querySelector("#render-list-search") !== null).toBe(visible);
  });

  test.each([
    ["entityEdit", editScreen, "tasks:query:task:detail"],
    ["entityList", listScreen, "tasks:query:task:list"],
  ])("%s: a query error shows translated text, not the i18nKey", async (_name, shown, query) => {
    const denied = failure({ code: "access_denied", i18nKey: "errors.access.denied", message: "" });
    mountTasks(shown, { entityId: "task-1", answers: { [query]: denied } });

    const banner = await screen.findByTestId("kumiko-screen-error");
    expect(banner.textContent).toContain(defaultEnText("errors.access.denied"));
    expect(banner.textContent).not.toContain("errors.access.denied");
  });

  test("entityList: a failed live refetch shows the banner above the kept rows", async () => {
    const live = liveEvents();
    let isOffline = false;
    jest.useFakeTimers();
    try {
      mountTasks(listScreen, {
        frame: live.frame,
        answers: { "tasks:query:task:list": () => (isOffline ? failure() : [alpha]) },
      });
      await act(async () => {});
      screen.getByText("Alpha");
      expect(screen.queryByTestId("kumiko-screen-error")).toBeNull();

      isOffline = true;
      live.emit("task", { eventType: LIVE_RESYNC_EVENT_TYPE });
      await act(async () => {
        jest.advanceTimersByTime(LIVE_REFETCH_COALESCE_MS);
      });
      expect(screen.queryByTestId("kumiko-screen-error")).not.toBeNull();
      screen.getByTestId("kumiko-screen-retry");
      screen.getByText("Alpha");
    } finally {
      jest.useRealTimers();
    }
  });

  // The registry stores short ids; a QN-form id must be stripped, or the URL gets double-qualified.
  test.each([
    ["the short id", "task-edit"],
    ["a QN-form id, stripped to the short one", "tasks:screen:task-edit"],
  ])("entityList New button navigates with %s", async (_name, id) => {
    const { navigated } = await openTasks(listScreen, { screens: [taskEdit({ id })] });

    await press("render-list-create");
    await waitFor(() => expect(navigated).toEqual([{ screenId: "task-edit" }]));
  });

  test.each([
    ["on the edit screen", { allowCreate: false }, {}],
    ["on the list, the edit screen keeps its create branch", {}, { allowCreate: false }],
  ])("allowCreate: false %s hides the New button", async (_name, edit, list) => {
    await openTasks(taskList(list), { screens: [taskEdit(edit)] });
    expect(screen.queryByTestId("render-list-create")).toBeNull();
  });
});

describe("KumikoScreen: entityList query payload", () => {
  const listQuery = async (
    extra: Partial<EntityListScreenDefinition>,
    searchParams: Record<string, string> = {},
  ) => {
    const { queries } = await openTasks(taskList(extra), { nav: { searchParams } });
    return queries[0];
  };

  // Several buckets ("scheduled" / "active" / "done") share one query handler.
  test("the filter of the screen is sent along", async () => {
    const filter = { field: "status", op: "eq" as const, value: "scheduled" };
    const query = await listQuery({ filter });
    expect(query?.type).toBe("tasks:query:task:list");
    expect(query?.payload).toHaveProperty("filter", filter);
  });

  // A `filter: undefined` would be rejected by Zod strict as 400.
  test("without a screen filter there is no filter field", async () => {
    const query = await listQuery({});
    expect(query?.payload).toBeDefined();
    expect(query?.payload).not.toHaveProperty("filter");
  });

  // `id` is a base column, not in entity.fields; it was silently dropped before, so a
  // header-slot control (TagFilter) could not narrow a list to a set of row ids.
  test("a faceted id filter from the URL becomes an op:'in' id-set", async () => {
    const query = await listQuery({}, { "task-list.f.id": "r1,r2" });
    const byId = [{ field: "id", op: "in", value: ["r1", "r2"] }];
    expect(query?.payload).toHaveProperty("filters", byId);
  });
});

describe("KumikoScreen: list cells", () => {
  const order = {
    fields: {
      title: { type: "text", required: true },
      status: { type: "select", options: ["active", "unmapped-value", "constructor"] },
    },
  } as unknown as EntityDefinition;
  const toned = "text-status-ok";
  const neutral = "text-muted-foreground";

  test.each([
    ["a known status is toned", "active", "Active", toned, neutral],
    ["an unmapped value stays neutral", "unmapped-value", "Unmapped value", neutral, toned],
    ["an Object.prototype key is no tone", "constructor", "Constructor", neutral, toned],
  ])("status badge: %s", async (_name, status, label, expected, other) => {
    await openTasks(taskList({ columns: ["title", "status"] }), {
      entity: order,
      data: { rows: [{ id: "r1", title: "First", status }], nextCursor: null },
    });
    const badge = screen.getByTestId("cell-r1-status").firstElementChild;
    expect(badge?.textContent).toBe(label);
    expect(badge?.className).toContain(expected);
    expect(badge?.className).not.toContain(other);
  });

  const actions = (...ids: string[]) =>
    ids.map((id) => ({
      kind: "writeHandler" as const,
      id,
      label: `Label ${id}`,
      handler: `tasks:write:task:${id}`,
    }));
  const three = actions("publish", "archive", "duplicate");
  // projectionList reaches the same RenderList/DataTable path.
  const projectionList: ProjectionListScreenDefinition = {
    id: "task-projection",
    type: "projectionList",
    query: "tasks:query:task:list",
    columns: [{ field: "title", label: "Title" }],
    rowActions: three,
  };

  // No action is id:"edit", so the primary+kebab split (bedienkonzept L3/L4) falls back to the
  // first declared one. "review" has no icon in ACTION_ICON_BY_ID: the split must not need one.
  test.each<[string, ScreenDefinition, string[]]>([
    ["entityList", taskList({ rowActions: three }), ["archive", "duplicate"]],
    ["projectionList", projectionList, ["archive", "duplicate"]],
    [
      "a member without an icon",
      taskList({ rowActions: actions("publish", "archive", "review") }),
      ["archive", "review"],
    ],
  ])("three row actions, first as button, rest in the kebab: %s", async (_name, list, kebab) => {
    await openTasks(list, { data: { rows: [alpha], nextCursor: null } });
    expect(screen.getByTestId("row-r1-action-publish").textContent).toBe("Label publish");
    const inline = kebab.map((id) => screen.queryByTestId(`row-r1-action-${id}`));
    expect(inline).toEqual([null, null]);
    expect(screen.queryByTestId("row-r1-actions-menu")).not.toBeNull();
  });
});
