import { describe, expect, jest, mock, test } from "bun:test";
import type {
  ActionFormScreenDefinition,
  EntityDefinition,
  EntityEditScreenDefinition,
  EntityListScreenDefinition,
  RowAction,
  ScreenDefinition,
  ToolbarAction,
} from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import type { ReactElement, ReactNode } from "react";
import { LIVE_REFETCH_COALESCE_MS } from "../../hooks/live-refetch-scheduler.ts";
import type { LiveEventSubscriber, NavApi, NavTarget } from "../../index.ts";
import {
  DispatcherProvider,
  HomeScreenProvider,
  KumikoScreen,
  LIVE_RESYNC_EVENT_TYPE,
  LiveEventsProvider,
  NavProvider,
  UserRolesProvider,
} from "../../index.ts";
import { createStubNav } from "../../testing.ts";
import { useBrowserNavApi } from "../app/nav.tsx";
import { ToastProvider } from "../primitives/toast.tsx";
import {
  clickSubmitOnceEnabled,
  defaultEnText,
  editScreen,
  listScreen,
  schema,
} from "./_kumiko-screen-helpers.tsx";
import {
  act,
  fireEvent,
  type MountScreenOptions,
  makeDispatcher,
  mountScreen,
  render,
  screen,
  taskEntity,
  waitFor,
} from "./test-utils.tsx";

const alpha = { id: "r1", title: "Alpha", count: 1, done: false };
const page = { rows: [alpha], nextCursor: null };
const task = { id: "task-1", version: 7, title: "loaded", count: 3, done: false };
const restrictedQn = "tasks:screen:task-list-restricted";

/** mountScreen inside feature `tasks`; `screens` are the further screens of the schema. */
function mount(
  definition: ScreenDefinition,
  { screens = [], ...options }: MountScreenOptions & { screens?: ScreenDefinition[] } = {},
) {
  return mountScreen(definition, {
    feature: { featureName: "tasks", entities: { task: taskEntity }, screens },
    appFeatures: [],
    ...options,
  });
}

// Edit and list tests run against the full shared schema, not just their own screen.
const restScreens = (definition: ScreenDefinition) =>
  schema.screens.filter((other) => other.id !== definition.id);
const mountEdit = (options: MountScreenOptions = {}) =>
  mount(editScreen, { screens: restScreens(editScreen), ...options });
const mountList = (options: MountScreenOptions = {}) =>
  mount(listScreen, { screens: restScreens(listScreen), ...options });

const taskList = (extra: Partial<EntityListScreenDefinition>): EntityListScreenDefinition => ({
  id: "task-list",
  type: "entityList",
  entity: "task",
  columns: ["title"],
  ...extra,
});

/** For wrappers mountScreen cannot add: the shared schema behind an own dispatcher. */
function taskScreen(qn: string, dispatcher = makeDispatcher()): ReactElement {
  return (
    <DispatcherProvider dispatcher={dispatcher}>
      <KumikoScreen schema={schema} qn={qn} />
    </DispatcherProvider>
  );
}

const loaded = () =>
  waitFor(() => expect(screen.queryByTestId("kumiko-screen-loading")).toBeNull());

const inputOf = (testId: string) =>
  screen.getByTestId(testId).querySelector("input") as HTMLInputElement;

function recordingWrite() {
  const writes: { type: string; payload: unknown }[] = [];
  const write = async (type: string, payload: unknown) => {
    writes.push({ type, payload });
    return { isSuccess: true as const, data: {} };
  };
  return { writes, write };
}

function recordingNav() {
  const order: string[] = [];
  const navigated: NavTarget[] = [];
  const searchParamUpdates: Record<string, string | null>[] = [];
  const nav: Partial<NavApi> = {
    route: { screenId: "task-list" },
    navigate: (target) => {
      order.push("navigate");
      navigated.push(target);
    },
    hrefFor: (target) => ("screenId" in target ? `/${target.screenId}` : ""),
    setSearchParams: (updates) => {
      order.push("setSearchParams");
      searchParamUpdates.push(updates);
    },
  };
  return { nav, order, navigated, searchParamUpdates };
}

function BrowserNav({ children }: { readonly children: ReactNode }): ReactNode {
  const api = useBrowserNavApi({ hasWorkspaces: false });
  return <NavProvider value={api}>{children}</NavProvider>;
}

const TaskCustomFields = (props: {
  entityName: string;
  entityId: string | null;
  initialValues?: Readonly<Record<string, unknown>>;
}) => (
  <div data-testid="task-custom-fields">
    {props.entityName}:{props.entityId ?? "(create)"}:
    {String(props.initialValues?.["vendor"] ?? "(no-value)")}
  </div>
);

describe("KumikoScreen", () => {
  test("unknown qn → unavailable empty state", () => {
    render(taskScreen("tasks:screen:ghost"));
    screen.getByTestId("kumiko-screen-not-found");
  });

  test("unknown qn → home button from HomeScreenProvider navigates to the start page", () => {
    const navigate = mock((_target: unknown) => {});
    render(
      <NavProvider value={createStubNav({ navigate })}>
        <HomeScreenProvider homeScreenId="task-list">
          {taskScreen("tasks:screen:ghost")}
        </HomeScreenProvider>
      </NavProvider>,
    );
    fireEvent.click(screen.getByTestId("kumiko-screen-not-found-home"));
    expect(navigate).toHaveBeenCalledWith({ screenId: "task-list" });
  });

  test("role-gated screen, no UserRolesProvider mounted → access-denied placeholder", () => {
    render(taskScreen(restrictedQn));
    screen.getByTestId("kumiko-screen-access-denied");
  });

  test("role-gated screen, user without matching role → access-denied placeholder", () => {
    render(<UserRolesProvider roles={["Viewer"]}>{taskScreen(restrictedQn)}</UserRolesProvider>);
    screen.getByTestId("kumiko-screen-access-denied");
  });

  test("role-gated screen, user with matching role → renders normally", async () => {
    render(<UserRolesProvider roles={["Admin"]}>{taskScreen(restrictedQn)}</UserRolesProvider>);
    await loaded();
    expect(screen.queryByTestId("kumiko-screen-access-denied")).toBeNull();
    screen.getByTestId("render-list-table-toolbar");
  });

  test("entityEdit → renders RenderEdit form for the screen's entity", () => {
    mountEdit();
    screen.getByTestId("render-edit-form");
    screen.getByTestId("field-title");
    screen.getByTestId("field-count");
    screen.getByTestId("field-done");
  });

  test("entityList → queries the derived query QN and renders RenderList", async () => {
    const seenTypes: string[] = [];
    mountList({
      server: {
        query: async (type) => {
          seenTypes.push(type);
          return { isSuccess: true, data: { ...page, rows: [{ ...alpha, title: "hello" }] } };
        },
      },
    });
    await loaded();
    screen.getByTestId("render-list-table");
    expect(screen.getByTestId("cell-r1-title").textContent).toBe("hello");
    // Derived query QN matches the server-side qualification rule.
    expect(seenTypes).toEqual(["tasks:query:task:list"]);
  });

  // Without a server SearchAdapter the box is a dead toolbar slot and guarantees a 422.
  test.each<[string, boolean | undefined, boolean | undefined, boolean]>([
    ["auto-detected searchable field renders it without the flag", undefined, undefined, true],
    ["searchAdapterMissing hides it despite auto-detection", undefined, true, false],
    ["searchAdapterMissing hides it despite screen.searchable: true", true, true, false],
    ["screen.searchable: false stays hidden", false, false, false],
  ])("entityList search box: %s", async (_name, searchable, searchAdapterMissing, visible) => {
    const widget = {
      fields: { title: { type: "text", required: true, searchable: true } },
    } as unknown as EntityDefinition;
    const definition = taskList({
      id: "widget-list",
      entity: "widget",
      ...(searchable !== undefined && { searchable }),
    });
    mountScreen(definition, {
      feature: {
        entities: { widget },
        ...(searchAdapterMissing !== undefined && { searchAdapterMissing }),
      },
      appFeatures: [],
    });
    await loaded();
    expect(document.querySelector("#render-list-search") !== null).toBe(visible);
  });

  test("entityEdit with unknown entity on the screen → entity-missing placeholder", () => {
    const broken: EntityEditScreenDefinition = {
      id: "broken",
      type: "entityEdit",
      entity: "ghost-entity",
      layout: { sections: [{ title: "x", fields: [] }] },
    };
    mount(broken);
    screen.getByTestId("kumiko-screen-entity-missing");
  });

  test("entityEdit with entityId pre-fills the form, submits {id,version,changes}", async () => {
    const { writes, write } = recordingWrite();
    mountEdit({ entityId: "task-1", data: { ...task, title: "loaded-title" }, server: { write } });

    await loaded();
    screen.getByTestId("render-edit-form");
    expect(inputOf("field-title").value).toBe("loaded-title");

    fireEvent.change(inputOf("field-title"), { target: { value: "edited-title" } });
    await clickSubmitOnceEnabled();

    await waitFor(() => expect(writes.length).toBe(1));
    expect(writes[0]).toEqual({
      type: "tasks:write:task:update",
      payload: { id: "task-1", version: 7, changes: { title: "edited-title" } },
    });
  });

  // `id` is not a declared field, so only the forwarded route entityId tells the section it is
  // not in create mode; a hand-made `initial.id` would not cover the real detail path.
  test("entityEdit extension section receives the real entity-id and customFields", async () => {
    const definition: EntityEditScreenDefinition = {
      ...editScreen,
      id: "task-edit-ext",
      layout: {
        sections: [
          { title: "Basics", fields: ["title"] },
          {
            kind: "extension",
            title: "Custom Fields",
            component: { react: { __component: "TaskCustomFields" } },
          },
        ],
      },
    };
    mount(definition, {
      entityId: "task-1",
      data: { ...task, customFields: { vendor: "Hetzner" } },
      extensions: { TaskCustomFields },
    });

    await loaded();
    // Real route ID instead of "(create)", stored customFields instead of "(no-value)".
    expect(screen.getByTestId("task-custom-fields").textContent).toBe("task:task-1:Hetzner");
  });

  test("entityList onRowClick → callback fires with row view model", async () => {
    const clicks: { id: string }[] = [];
    mountList({ data: page, onRowClick: (row) => clicks.push({ id: row.id }) });
    await loaded();
    fireEvent.click(screen.getByTestId("row-r1"));
    expect(clicks).toEqual([{ id: "r1" }]);
  });

  test("entityEdit update-mode: Delete button opens confirm dialog + write('delete')", async () => {
    const user = userEvent.setup();
    const { writes, write } = recordingWrite();
    mountEdit({ entityId: "task-1", data: task, server: { write } });
    await loaded();

    // userEvent, because the Radix Dialog updates state asynchronously outside fireEvent's act().
    await user.click(screen.getByTestId("render-edit-delete"));
    screen.getByTestId("render-edit-delete-dialog");
    expect(writes.length).toBe(0);

    await user.click(screen.getByTestId("render-edit-delete-dialog-confirm"));
    await waitFor(() => expect(writes.length).toBe(1));
    expect(writes[0]).toEqual({ type: "tasks:write:task:delete", payload: { id: "task-1" } });
  });

  async function deleteRejectedWith(
    details: Record<string, unknown> | undefined,
    translate?: (key: string, params?: Record<string, unknown>) => string,
  ) {
    const user = userEvent.setup();
    const onNavigate = mock();
    mountEdit({
      entityId: "task-1",
      data: task,
      ...(translate !== undefined && { translate }),
      nav: { route: { screenId: "task-edit" }, navigate: onNavigate, replace: onNavigate },
      server: {
        write: async () => ({
          isSuccess: false,
          error: {
            code: "validation_error",
            httpStatus: 400,
            i18nKey: "errors.validation.failed",
            i18nParams: { limit: 3 },
            message: "Validation failed",
            ...(details !== undefined && { details }),
          },
        }),
      },
    });
    await loaded();
    await user.click(screen.getByTestId("render-edit-delete"));
    await user.click(screen.getByTestId("render-edit-delete-dialog-confirm"));
    return { onNavigate };
  }

  const fieldError = (i18nKey: string) => ({ path: "id", code: "custom", i18nKey });

  test("rejected Delete shows the field error, closes the dialog, no navigation", async () => {
    const { onNavigate } = await deleteRejectedWith({
      fields: [fieldError("tasks.errors.delete-blocked")],
    });

    const banner = await screen.findByTestId("render-edit-form-error-key");
    expect(banner.textContent).toContain("tasks.errors.delete-blocked");
    await waitFor(() => expect(screen.queryByTestId("render-edit-delete-dialog")).toBeNull());
    expect(onNavigate).not.toHaveBeenCalled();
    expect(screen.queryByTestId("render-edit-delete")).not.toBeNull();
  });

  test("rejected Delete with multiple field errors lists all of them in the banner", async () => {
    await deleteRejectedWith({
      fields: [fieldError("tasks.errors.blocked-by-a"), fieldError("tasks.errors.blocked-by-b")],
    });

    const banner = await screen.findByTestId("render-edit-form-error");
    expect(banner.textContent).toContain("tasks.errors.blocked-by-a");
    expect(banner.textContent).toContain("tasks.errors.blocked-by-b");
    expect(screen.getByTestId("render-edit-form-error-key").textContent).toBe(
      "tasks.errors.blocked-by-a",
    );
    const extras = screen.getAllByTestId("render-edit-form-error-extra");
    expect(extras.map((el) => el.textContent)).toEqual(["tasks.errors.blocked-by-b"]);
  });

  test("rejected Delete without field errors shows the top-level key", async () => {
    await deleteRejectedWith(undefined);
    const banner = await screen.findByTestId("render-edit-form-error-key");
    expect(banner.textContent).toContain("Validation failed");
  });

  test("rejected Delete interpolates its i18nParams in the banner", async () => {
    await deleteRejectedWith(
      { fields: [{ ...fieldError("tasks.errors.too-many"), params: { max: 5 } }] },
      (key, params) => `${key}|${JSON.stringify(params ?? {})}`,
    );
    const banner = await screen.findByTestId("render-edit-form-error-key");
    expect(banner.textContent).toContain('tasks.errors.too-many|{"max":5}');
  });

  test("entityEdit create-mode: no Delete button (nothing to delete)", () => {
    mountEdit();
    expect(screen.queryByTestId("render-edit-delete")).toBeNull();
  });

  // Only the wiring: URL build and clipboard live in renderer/web's RoutedScreen.
  test("entityEdit update-mode: Copy-Link fires onCopyLink and shows 'copied'", async () => {
    const user = userEvent.setup();
    const onCopyLink = mock(() => Promise.resolve());
    mountEdit({ entityId: "task-1", data: task, onCopyLink });
    await loaded();

    const button = screen.getByTestId("render-edit-copy-link");
    // Icon + visible label; accessible name comes from the label text itself.
    expect(button.textContent).toBe("Copy link");
    expect(button.querySelector("svg")).toBeTruthy();
    await user.click(button);
    expect(onCopyLink).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(button.textContent).toBe("Copied!"));
  });

  test("entityEdit create-mode: no Copy-Link button (no entity-id → no permalink)", () => {
    mountEdit({ onCopyLink: () => Promise.resolve() });
    expect(screen.queryByTestId("render-edit-copy-link")).toBeNull();
  });

  test("entityEdit update-mode without onCopyLink prop: no Copy-Link button", async () => {
    mountEdit({ entityId: "task-1", data: task });
    await loaded();
    expect(screen.queryByTestId("render-edit-copy-link")).toBeNull();
  });

  test("version_conflict → refetch and merge, input stays, no reload offer", async () => {
    let detailCalls = 0;
    mountEdit({
      entityId: "task-1",
      server: {
        query: async () => {
          detailCalls += 1;
          const data = { ...task, version: detailCalls, title: `v${detailCalls}` };
          return { isSuccess: true, data };
        },
        write: async () => ({
          isSuccess: false,
          error: {
            code: "version_conflict",
            httpStatus: 409,
            i18nKey: "errors.versionConflict",
            message: "stale",
          },
        }),
      },
    });
    await loaded();

    fireEvent.change(inputOf("field-title"), { target: { value: "edited" } });
    expect(detailCalls).toBe(1);
    await clickSubmitOnceEnabled();

    // The refetch runs by itself; the user keeps the input and is told which field changed.
    await waitFor(() => expect(detailCalls).toBe(2));
    await waitFor(() => expect(screen.queryByTestId("render-edit-live-notice")).toBeTruthy());
    expect(screen.queryByTestId("render-edit-form-error")).toBeNull();
    expect(screen.queryByTestId("render-edit-form-error-reload")).toBeNull();
    expect(inputOf("field-title").value).toBe("edited");
  });

  test.each([
    ["entityEdit update-mode", editScreen],
    ["entityList", listScreen],
  ])("%s: query error shows translated text, not the i18nKey", async (_name, definition) => {
    mount(definition, {
      screens: restScreens(definition),
      entityId: "task-1",
      server: {
        query: async () => ({
          isSuccess: false,
          error: {
            code: "access_denied",
            httpStatus: 403,
            i18nKey: "errors.access.denied",
            message: "",
          },
        }),
      },
    });

    await waitFor(() => expect(screen.queryByTestId("kumiko-screen-error")).toBeTruthy());
    const bannerText = screen.getByTestId("kumiko-screen-error").textContent;
    expect(bannerText).toContain(defaultEnText("errors.access.denied"));
    expect(bannerText).not.toContain("errors.access.denied");
  });

  test("entityList: a failed live refetch shows the banner above the kept rows", async () => {
    let queryCalls = 0;
    const dispatcher = makeDispatcher({
      query: async () => {
        queryCalls += 1;
        if (queryCalls === 1) return { isSuccess: true, data: page };
        return {
          isSuccess: false,
          error: { code: "unknown", httpStatus: 500, i18nKey: "errors.unknown", message: "boom" },
        };
      },
    });
    let emitLive: () => void = () => {};
    const subscribe: LiveEventSubscriber = (entity, listener) => {
      emitLive = () =>
        listener({
          type: entity,
          data: {
            aggregateType: entity,
            eventType: LIVE_RESYNC_EVENT_TYPE,
            createdAt: "2026-01-01T00:00:00.000Z",
          },
        });
      return () => {};
    };

    jest.useFakeTimers();
    try {
      render(
        <LiveEventsProvider value={subscribe}>
          {taskScreen("tasks:screen:task-list", dispatcher)}
        </LiveEventsProvider>,
      );
      await act(async () => {});
      screen.getByText("Alpha");
      expect(screen.queryByTestId("kumiko-screen-error")).toBeNull();

      emitLive();
      await act(async () => {
        jest.advanceTimersByTime(LIVE_REFETCH_COALESCE_MS);
      });

      screen.getByTestId("kumiko-screen-error");
      screen.getByTestId("kumiko-screen-retry");
      screen.getByText("Alpha");
    } finally {
      jest.useRealTimers();
    }
  });

  test("entityList rowActions: schema action is translated and dispatched", async () => {
    const { writes, write } = recordingWrite();
    const archive: RowAction = {
      id: "archive",
      label: "actions.archive",
      handler: "tasks:write:task:archive",
      payload: { pick: ["id"] },
    };
    mount(taskList({ rowActions: [archive] }), { data: page, server: { write } });
    await loaded();

    const button = screen.getByTestId("row-r1-action-archive");
    expect(button).toBeTruthy();
    fireEvent.click(button);
    await waitFor(() => expect(writes.length).toBe(1));
    expect(writes[0]).toEqual({ type: "tasks:write:task:archive", payload: { id: "r1" } });
  });

  test("rowActions: display pins an action inline, rowActionMode inline shows all", async () => {
    const rowActions: RowAction[] = [
      { id: "open", label: "actions.open", handler: "tasks:write:task:open", display: "button" },
      { id: "archive", label: "actions.archive", handler: "tasks:write:task:archive" },
      { id: "purge", label: "actions.purge", handler: "tasks:write:task:purge" },
    ];
    const adaptive = mount(taskList({ rowActions }), { data: page });
    await loaded();
    screen.getByTestId("row-r1-action-open");
    expect(screen.queryByTestId("row-r1-action-archive")).toBeNull();
    adaptive.unmount();

    mount(taskList({ rowActions, rowActionMode: "inline" }), { data: page });
    await loaded();
    screen.getByTestId("row-r1-action-archive");
    screen.getByTestId("row-r1-action-purge");
  });

  // dispatcher.write does not throw: a discarded failure result once closed the dialog silently.
  test.each([
    [
      "unknown i18nKey → falls back to error.message",
      {
        code: "conflict",
        httpStatus: 409,
        i18nKey: "tasks.errors.delete-conflict",
        message: "Version conflict for entity r1",
      },
      "Version conflict for entity r1",
    ],
    [
      "known i18nKey → translated toast with interpolated params",
      {
        code: "validation_error",
        httpStatus: 422,
        i18nKey: "kumiko.validation.too-short",
        i18nParams: { min: 5 },
        message: "raw fallback — must NOT appear",
      },
      "Too short (at least 5 characters).",
    ],
  ])("failed rowAction write: %s", async (_name, error, toastText) => {
    const user = userEvent.setup();
    const danger: RowAction = {
      id: "delete",
      label: "actions.delete",
      handler: "tasks:write:task:delete",
      confirm: "actions.delete-confirm",
      style: "danger",
    };
    render(
      <ToastProvider>
        <DispatcherProvider
          dispatcher={makeDispatcher({
            query: async () => ({ isSuccess: true, data: page }),
            write: async () => ({ isSuccess: false, error }),
          })}
        >
          <KumikoScreen
            schema={{ ...schema, screens: [taskList({ rowActions: [danger] })] }}
            qn="tasks:screen:task-list"
          />
        </DispatcherProvider>
      </ToastProvider>,
    );
    await loaded();

    // The danger style requires a confirmation dialog.
    await user.click(screen.getByTestId("row-r1-action-delete"));
    await screen.findByTestId("row-r1-action-delete-dialog");
    await user.click(screen.getByTestId("row-r1-action-delete-dialog-confirm"));

    // The dialog closes, but the error text must remain visible.
    await waitFor(() => expect(screen.queryByTestId("row-r1-action-delete-dialog")).toBeNull());
    await screen.findByText(toastText);
    expect(screen.queryByText("raw fallback — must NOT appear")).toBeNull();
  });

  // The target screen is itself the confirmation, so danger must not force a dialog.
  test("navigate rowAction with style=danger: red, navigates without dialog", async () => {
    const user = userEvent.setup();
    const { nav, navigated } = recordingNav();
    const terminate: RowAction = {
      kind: "navigate",
      id: "terminate",
      label: "actions.terminate",
      screen: "task-edit",
      style: "danger",
    };
    mount(taskList({ rowActions: [terminate] }), { data: page, nav });
    await loaded();

    const button = screen.getByTestId("row-r1-action-terminate");
    expect(button.className).toContain("text-destructive");
    await user.click(button);
    await waitFor(() => expect(navigated).toEqual([{ screenId: "task-edit" }]));
    expect(screen.queryByTestId("row-r1-action-terminate-dialog")).toBeNull();
  });

  const editAction: RowAction = {
    kind: "navigate",
    id: "edit",
    label: "actions.edit",
    screen: "task-edit",
  };
  const withEntityId = taskList({ rowActions: [{ ...editAction, entityId: "id" }] });
  const approveForm: ActionFormScreenDefinition = {
    id: "task-approve",
    type: "actionForm",
    handler: "tasks:write:task:approve",
    fields: { note: { type: "text" } },
    layout: { sections: [{ title: "x", fields: ["note"] }] },
  };
  // A declarative entityId survives GET /api/schema because it is a string, not a function.
  const roundtrip = <T,>(value: T): T => JSON.parse(JSON.stringify(value));
  const toEdit = { screenId: "task-edit" };
  const toEditRow = { screenId: "task-edit", entityId: "r1" };
  const onlyReturnTo = { returnTo: "task-list" };

  type NavigateCase = [
    string,
    EntityListScreenDefinition,
    ScreenDefinition[],
    NavTarget,
    Record<string, string>,
  ];

  // returnTo is "task-list": this KumikoScreen has no outer host, so it becomes its own.
  test.each<NavigateCase>([
    [
      "params map into string search params",
      taskList({ rowActions: [{ ...editAction, params: { map: { taskId: "id" } } }] }),
      [],
      toEdit,
      { taskId: "r1", returnTo: "task-list" },
    ],
    [
      "without own params only returnTo is set",
      taskList({ rowActions: [editAction] }),
      [],
      toEdit,
      onlyReturnTo,
    ],
    ["entityId lands in the NavTarget, not the params", withEntityId, [], toEditRow, onlyReturnTo],
    [
      "entityId survives a JSON roundtrip",
      roundtrip(withEntityId),
      [roundtrip(editScreen)],
      toEditRow,
      onlyReturnTo,
    ],
    [
      "non-entityEdit target gets no default entityId",
      taskList({ rowActions: [{ ...editAction, screen: "task-approve" }] }),
      [approveForm],
      { screenId: "task-approve" },
      onlyReturnTo,
    ],
  ])("navigate rowAction: %s", async (_name, definition, screens, target, params) => {
    const user = userEvent.setup();
    const { nav, order, navigated, searchParamUpdates } = recordingNav();
    mount(definition, { screens, data: page, nav });
    await loaded();

    await user.click(screen.getByTestId("row-r1-action-edit"));
    await waitFor(() => expect(navigated.length).toBe(1));
    expect(navigated[0]).toEqual(target);
    expect(searchParamUpdates).toEqual([params]);
    // pushState drops the query, so params set before navigate would stick to the old URL.
    expect(order).toEqual(["navigate", "setSearchParams"]);
  });

  test("navigate rowAction with real useBrowserNavApi → path + ?param on the new URL", async () => {
    window.history.replaceState(null, "", "/task-list");
    const user = userEvent.setup();
    const definition = taskList({
      rowActions: [{ ...editAction, entityId: "id", params: { map: { from: "title" } } }],
    });
    render(
      <BrowserNav>
        <DispatcherProvider
          dispatcher={makeDispatcher({ query: async () => ({ isSuccess: true, data: page }) })}
        >
          <KumikoScreen schema={{ ...schema, screens: [definition] }} qn="tasks:screen:task-list" />
        </DispatcherProvider>
      </BrowserNav>,
    );
    await loaded();

    await user.click(screen.getByTestId("row-r1-action-edit"));
    await waitFor(() => expect(window.location.pathname).toBe("/task-edit/r1"));
    expect(new URLSearchParams(window.location.search).get("from")).toBe("Alpha");
  });

  test.each<[string, ToolbarAction, boolean]>([
    ["plain", { kind: "navigate", id: "open", label: "actions.open", screen: "task-edit" }, false],
    [
      "style=danger",
      {
        kind: "navigate",
        id: "terminate-all",
        label: "actions.terminate-all",
        screen: "task-edit",
        style: "danger",
      },
      true,
    ],
  ])("navigate toolbarAction %s: navigates without dialog", async (_name, action, destructive) => {
    const user = userEvent.setup();
    const { nav, navigated } = recordingNav();
    mount(taskList({ toolbarActions: [action] }), { data: page, nav });
    await loaded();

    const button = screen.getByTestId(`render-list-toolbar-action-${action.id}`);
    expect(button.getAttribute("data-variant") === "destructive").toBe(destructive);
    await user.click(button);
    await waitFor(() => expect(navigated).toEqual([{ screenId: "task-edit" }]));
    expect(screen.queryByTestId(`render-list-toolbar-action-${action.id}-dialog`)).toBeNull();
  });

  test("entityList toolbarActions writeHandler-kind: Click → dispatcher.write", async () => {
    const user = userEvent.setup();
    const { writes, write } = recordingWrite();
    const sync: ToolbarAction = {
      kind: "writeHandler",
      id: "sync",
      label: "actions.sync",
      handler: "tasks:write:task:sync",
      payload: { all: true },
    };
    mount(taskList({ toolbarActions: [sync] }), { data: page, server: { write } });
    await loaded();

    await user.click(screen.getByTestId("render-list-toolbar-action-sync"));
    await waitFor(() => expect(writes.length).toBe(1));
    expect(writes[0]).toEqual({ type: "tasks:write:task:sync", payload: { all: true } });
  });
});
