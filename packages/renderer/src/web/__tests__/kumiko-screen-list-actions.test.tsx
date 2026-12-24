import { describe, expect, test } from "bun:test";
import type {
  EntityListScreenDefinition,
  RowAction,
  ScreenDefinition,
  ToolbarAction,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import type { DispatcherError } from "../../headless/index.ts";
import { NavProvider, type NavTarget } from "../../index.ts";
import { useBrowserNavApi } from "../app/nav.tsx";
import { ToastProvider } from "../primitives/toast.tsx";
import {
  actionForm,
  alpha,
  editScreen,
  failure,
  openTasks,
  press,
  taskEdit,
  taskList,
} from "./_kumiko-screen-helpers.tsx";
import { screen, waitFor } from "./test-utils.tsx";

const rows = { data: { rows: [alpha], nextCursor: null } };
const withRowActions = (...rowActions: RowAction[]) => taskList({ rowActions });
const noDialog = (testId: string) => expect(screen.queryByTestId(`${testId}-dialog`)).toBeNull();

describe("KumikoScreen: writing list actions", () => {
  test("a row action is dispatched with the payload picked from its row", async () => {
    const archive: RowAction = {
      id: "archive",
      label: "actions.archive",
      handler: "tasks:write:task:archive",
      payload: { pick: ["id"] },
    };
    const { writes } = await openTasks(withRowActions(archive), rows);
    await press("row-r1-action-archive");
    await waitFor(() =>
      expect(writes).toEqual([{ type: "tasks:write:task:archive", payload: { id: "r1" } }]),
    );
  });

  test("a toolbar action is dispatched with its static payload", async () => {
    const sync: ToolbarAction = {
      kind: "writeHandler",
      id: "sync",
      label: "actions.sync",
      handler: "tasks:write:task:sync",
      payload: { all: true },
    };
    const { writes } = await openTasks(taskList({ toolbarActions: [sync] }), rows);
    await press("render-list-toolbar-action-sync");
    await waitFor(() =>
      expect(writes).toEqual([{ type: "tasks:write:task:sync", payload: { all: true } }]),
    );
  });

  // dispatcher.write does not throw: a discarded failure result once closed the dialog silently.
  test.each<[string, Partial<DispatcherError>, string]>([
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
        message: "raw fallback, must NOT appear",
      },
      "Too short (at least 5 characters).",
    ],
  ])("failed row action write: %s", async (_name, error, toastText) => {
    const danger: RowAction = {
      id: "delete",
      label: "actions.delete",
      handler: "tasks:write:task:delete",
      confirm: "actions.delete-confirm",
      style: "danger",
    };
    await openTasks(withRowActions(danger), {
      ...rows,
      write: () => failure(error),
      frame: (view) => <ToastProvider>{view}</ToastProvider>,
    });
    // The danger style requires a confirmation dialog.
    await press("row-r1-action-delete");
    await screen.findByTestId("row-r1-action-delete-dialog");
    await press("row-r1-action-delete-dialog-confirm");

    // The dialog closes, but the error text must remain visible.
    await waitFor(() => noDialog("row-r1-action-delete"));
    expect((await screen.findByText(toastText)).textContent).toBe(toastText);
    expect(screen.queryByText("raw fallback, must NOT appear")).toBeNull();
  });
});

describe("KumikoScreen: which row actions a list shows", () => {
  const twoRows = [
    { id: "r1", title: "Alpha", status: "lost" },
    { id: "r2", title: "Beta", status: "open" },
  ];
  const statusData = { data: { rows: twoRows, nextCursor: null } };
  const lost = { field: "status", eq: "lost" } as const;
  const mark = {
    kind: "writeHandler",
    id: "mark",
    label: "Mark",
    handler: "tasks:write:task:mark",
    display: "button",
  } as const;
  const markOf = (row: string) => screen.queryByTestId<HTMLButtonElement>(`row-${row}-action-mark`);

  test("display pins an action inline, rowActionMode inline shows all", async () => {
    const rowActions: RowAction[] = [
      { id: "open", label: "actions.open", handler: "tasks:write:task:open", display: "button" },
      { id: "archive", label: "actions.archive", handler: "tasks:write:task:archive" },
      { id: "purge", label: "actions.purge", handler: "tasks:write:task:purge" },
    ];
    const shown = () =>
      rowActions
        .map((action) => action.id)
        .filter((id) => screen.queryByTestId(`row-r1-action-${id}`) !== null);
    const adaptive = await openTasks(taskList({ rowActions }), rows);
    expect(shown()).toEqual(["open"]);
    adaptive.unmount();

    await openTasks(taskList({ rowActions, rowActionMode: "inline" }), rows);
    expect(shown()).toEqual(["open", "archive", "purge"]);
  });

  test("visible hides an action on the rows that do not match", async () => {
    await openTasks(withRowActions({ ...mark, visible: lost }), statusData);
    expect(markOf("r1")).not.toBeNull();
    expect(markOf("r2")).toBeNull();
  });

  test.each<[string, Partial<EntityListScreenDefinition>, boolean]>([
    ["by default the list offers Edit by itself", { rowActions: [] }, true],
    ["allowEdit: false drops it, declared actions stay", { allowEdit: false }, false],
  ])("%s", async (_name, extra, hasEdit) => {
    await openTasks(taskList({ rowActions: [mark], ...extra }), {
      ...statusData,
      screens: [taskEdit()],
    });
    expect(screen.queryByTestId("row-r1-action-edit") !== null).toBe(hasEdit);
    expect(markOf("r1") !== null).toBe(!hasEdit);
  });

  test("active presses the button only on the rows matching the condition", async () => {
    await openTasks(withRowActions({ ...mark, active: { when: lost } }), statusData);
    const buttons = [markOf("r1"), markOf("r2")];
    expect(buttons.map((button) => button?.getAttribute("aria-pressed"))).toStrictEqual([
      "true",
      "false",
    ]);
    expect(buttons.map((button) => button?.classList.contains("bg-accent"))).toStrictEqual([
      true,
      false,
    ]);
  });

  test("an action without active declares no aria-pressed", async () => {
    await openTasks(withRowActions(mark), statusData);
    expect(markOf("r1")?.hasAttribute("aria-pressed")).toBe(false);
  });

  test("active with style danger is destructive; disabled keeps the colour, no write", async () => {
    const active = { when: lost, style: "danger" } as const;
    const enabled = await openTasks(withRowActions({ ...mark, active }), statusData);
    expect(markOf("r1")?.className).toMatch(/(^| )bg-destructive( |$)/);
    expect(markOf("r1")?.className).toMatch(/(^| )text-destructive-foreground( |$)/);
    enabled.unmount();

    const { writes } = await openTasks(
      withRowActions({ ...mark, active, disabled: lost }),
      statusData,
    );
    expect(markOf("r1")?.disabled).toBe(true);
    expect(markOf("r1")?.className).toMatch(/(^| )bg-destructive( |$)/);
    expect(markOf("r1")?.className).not.toContain("disabled:opacity-50");
    await press("row-r1-action-mark");
    expect(writes).toEqual([]);
  });
});

describe("KumikoScreen: navigating list actions", () => {
  const edit = {
    kind: "navigate",
    id: "edit",
    label: "actions.edit",
    screen: "task-edit",
  } as const;
  const withEntityId = withRowActions({ ...edit, entityId: "id" });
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
      withRowActions({ ...edit, params: { map: { taskId: "id" } } }),
      [],
      toEdit,
      { taskId: "r1", returnTo: "task-list" },
    ],
    ["without own params only returnTo is set", withRowActions(edit), [], toEdit, onlyReturnTo],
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
      withRowActions({ ...edit, screen: "task-approve" }),
      [actionForm("task-approve")],
      { screenId: "task-approve" },
      onlyReturnTo,
    ],
  ])("row action: %s", async (_name, definition, screens, navTarget, params) => {
    const steps: unknown[] = [];
    await openTasks(definition, {
      ...rows,
      screens,
      nav: {
        navigate: (to) => steps.push({ navigate: to }),
        setSearchParams: (searchParams) => steps.push({ searchParams }),
      },
    });
    await press("row-r1-action-edit");
    // pushState drops the query, so params set before navigate would stick to the old URL.
    await waitFor(() => expect(steps).toEqual([{ navigate: navTarget }, { searchParams: params }]));
  });

  test("row action with the real useBrowserNavApi → path + ?param on the new URL", async () => {
    window.history.replaceState(null, "", "/task-list");
    const params = { map: { from: "title" } };
    await openTasks(withRowActions({ ...edit, entityId: "id", params }), {
      ...rows,
      frame: (view) => <BrowserNav>{view}</BrowserNav>,
    });
    await press("row-r1-action-edit");
    await waitFor(() => expect(window.location.pathname).toBe("/task-edit/r1"));
    expect(new URLSearchParams(window.location.search).get("from")).toBe("Alpha");
  });

  // The target screen is itself the confirmation, so danger must not force a dialog.
  test("row action with style danger: red, navigates without a dialog", async () => {
    const { navigated } = await openTasks(withRowActions({ ...edit, style: "danger" }), rows);
    expect(screen.getByTestId("row-r1-action-edit").className).toContain("text-destructive");
    await press("row-r1-action-edit");
    await waitFor(() => expect(navigated).toEqual([toEdit]));
    noDialog("row-r1-action-edit");
  });

  test.each<[string, ToolbarAction, boolean]>([
    ["plain", edit, false],
    ["style danger", { ...edit, style: "danger" }, true],
  ])("toolbar action %s: navigates without a dialog", async (_name, action, destructive) => {
    const { navigated } = await openTasks(taskList({ toolbarActions: [action] }), {
      ...rows,
      screens: [editScreen],
    });
    const button = screen.getByTestId("render-list-toolbar-action-edit");
    expect(button.getAttribute("data-variant") === "destructive").toBe(destructive);
    await press("render-list-toolbar-action-edit");
    await waitFor(() => expect(navigated).toEqual([toEdit]));
    noDialog("render-list-toolbar-action-edit");
  });
});

/** Real browser navigation, as opposed to the recording one of mountScreen. */
function BrowserNav({ children }: { readonly children: ReactNode }) {
  return <NavProvider value={useBrowserNavApi({ hasWorkspaces: false })}>{children}</NavProvider>;
}
