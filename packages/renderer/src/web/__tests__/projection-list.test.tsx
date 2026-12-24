// projectionList: its actions write and open drawers like those of an entityList, rowLink opens a screen.
import { describe, expect, mock, test } from "bun:test";
import type {
  ActionFormScreenDefinition,
  ProjectionListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { ToastProvider } from "../primitives/toast.tsx";
import { failure } from "./_kumiko-screen-helpers.tsx";
import {
  click,
  fireEvent,
  inputOf,
  type MockWriteHandler,
  type MountScreenOptions,
  mountScreen,
  screen,
  typeInto,
  waitFor,
} from "./test-utils.tsx";

const start = {
  kind: "writeHandler" as const,
  id: "start",
  label: "Start",
  handler: "app:write:maintenance:start",
};
const sync = {
  ...start,
  id: "sync",
  label: "Sync",
  handler: "app:write:maintenance:sync",
  payload: { source: "manual" },
};
const upgrade = { id: "m1", name: "DB-Upgrade" };

const maintenance = (
  extra: Partial<ProjectionListScreenDefinition> = {},
): ProjectionListScreenDefinition => ({
  id: "maintenance-list",
  type: "projectionList",
  query: "app:query:maintenance:upcoming",
  columns: [{ field: "name", label: "Name" }],
  ...extra,
});

async function openList(
  definition: ProjectionListScreenDefinition,
  write: MockWriteHandler,
  options: MountScreenOptions = {},
) {
  const view = mountScreen(definition, {
    data: { rows: [upgrade], nextCursor: null },
    server: { write },
    frame: (list) => <ToastProvider>{list}</ToastProvider>,
    ...options,
  });
  await screen.findByText("DB-Upgrade");
  return view;
}

const accepting = () => mock<MockWriteHandler>(async () => ({ isSuccess: true, data: {} }));
const written = (write: ReturnType<typeof accepting>) =>
  write.mock.calls.map(([type, payload]) => [type, payload]);

describe("projectionList actions", () => {
  const withActions = maintenance({ rowActions: [start], toolbarActions: [sync] });

  test.each([
    ["a row action sends the row id", "Start", start.handler, { id: "m1" }],
    ["a toolbar action sends its declared payload", "Sync", sync.handler, { source: "manual" }],
  ])("%s", async (_name, button, handler, payload) => {
    const write = accepting();
    await openList(withActions, write);
    fireEvent.click(screen.getByRole("button", { name: button }));
    await waitFor(() => expect(written(write)).toEqual([[handler, payload]]));
  });

  // A swallowed error looked to the user as if nothing had happened.
  test.each(["Start", "Sync"])("the error of %s is shown as a toast", async (button) => {
    await openList(withActions, async () =>
      failure({ i18nKey: "app.failed", message: `${button} failed` }),
    );
    fireEvent.click(screen.getByRole("button", { name: button }));
    expect((await screen.findByText(`${button} failed`)).textContent).toBe(`${button} failed`);
  });

  const addNote = { kind: "drawer" as const, id: "add-note", label: "Note", screen: "note" };
  const noteForm: ActionFormScreenDefinition = {
    id: "note",
    type: "actionForm",
    handler: "app:write:maintenance:note",
    fields: { name: { type: "text" }, note: { type: "text", required: true } },
    layout: { sections: [{ fields: ["name", "note"] }] },
  };

  test.each([
    ["toolbar", { toolbarActions: [addNote] }, "render-list-toolbar-action-add-note", ""],
    [
      "row",
      { rowActions: [{ ...addNote, params: { pick: ["name"] } }] },
      "row-m1-action-add-note",
      "DB-Upgrade",
    ],
  ])("a %s drawer opens its form, submit closes it and reloads the list", async (...drawer) => {
    const [_name, actions, opener, prefilled] = drawer;
    const write = accepting();
    const { queries } = await openList(maintenance(actions), write, {
      feature: { screens: [noteForm] },
    });
    expect(screen.queryByTestId("render-edit-form")).toBeNull();

    fireEvent.click(screen.getByTestId(opener));
    expect(inputOf("name").value).toBe(prefilled);
    typeInto("note", "hello");
    fireEvent.click(screen.getByTestId("render-edit-submit"));

    await waitFor(() => expect(screen.queryByTestId("render-edit-form")).toBeNull());
    expect(written(write)).toEqual([
      [noteForm.handler, expect.objectContaining({ note: "hello" })],
    ]);
    await waitFor(() => expect(queries.length).toBeGreaterThan(1));
  });
});

describe("projectionList rowLink", () => {
  const taskForm = {
    id: "task-form",
    type: "entityEdit" as const,
    entity: "task",
    layout: { sections: [] },
  };
  const linked = { ...upgrade, target: "app:screen:task-form", params: { entityId: "t1" } };
  const opened = [{ screenId: "task-form", entityId: "t1" }];
  const openLinks = (onRowClick?: () => void) =>
    openList(
      maintenance({ rowLink: { screenField: "target", paramsField: "params" } }),
      accepting(),
      {
        data: { rows: [linked, { id: "m2", name: "Nothing to open" }], nextCursor: null },
        feature: { screens: [taskForm] },
        ...(onRowClick && { onRowClick }),
      },
    );

  test.each([
    ["opens the screen and record the row names", "row-m1", opened],
    ["does nothing on a row that names no screen", "row-m2", []],
  ])("a click %s", async (_name, row, navigations) => {
    const { navigated } = await openLinks();
    await click(screen.getByTestId(row));
    expect(navigated).toEqual(navigations);
  });

  test("beats the app-wide row click handler", async () => {
    const onRowClick = mock();
    const { navigated } = await openLinks(onRowClick);
    await click(screen.getByTestId("row-m1"));
    expect(navigated).toEqual(opened);
    expect(onRowClick).not.toHaveBeenCalled();
  });
});
