import { describe, expect, test } from "bun:test";
import type {
  ActionFormScreenDefinition,
  EntityListScreenDefinition,
  ProjectionDetailScreenDefinition,
  RowAction,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { NavTarget } from "../../index.ts";
import {
  actionForm,
  alpha,
  clickSubmitOnceEnabled,
  openTasks,
  press,
  type TaskOptions,
  taskList,
} from "./_kumiko-screen-helpers.tsx";
import { click, inputOf, precedes, screen, typeInto, waitFor, within } from "./test-utils.tsx";

const addNote = {
  kind: "drawer",
  id: "add-note",
  label: "actions.addNote",
  screen: "note",
} as const;
const note = { type: "text", required: true } as const;
const inToolbar = taskList({ toolbarActions: [addNote] });
const onRow = (extra: Partial<Extract<RowAction, { kind: "drawer" }>> = {}) =>
  taskList({ rowActions: [{ ...addNote, ...extra }] });
const toolbarButton = "render-list-toolbar-action-add-note";
const rowButton = "row-r1-action-add-note";
const drawer = "toolbar-drawer-add-note";

/** A list whose drawer action mounts the actionForm `note` instead of navigating. */
const openHost = (
  list: EntityListScreenDefinition,
  form: Partial<ActionFormScreenDefinition> = {},
  options: TaskOptions = {},
) =>
  openTasks(list, {
    data: { rows: [{ ...alpha, secret: "topsecret" }], nextCursor: null },
    screens: [actionForm("note", { note }, form)],
    ...options,
  });

describe("KumikoScreen list drawer: submit", () => {
  const detail = {
    id: "task-detail",
    type: "projectionDetail",
    query: "tasks:query:task:detail",
    fields: ["title"],
  } as unknown as ProjectionDetailScreenDefinition;
  const toDetail = { screen: "task-detail", idFrom: "id" };

  type SubmitCase = [
    string,
    string,
    EntityListScreenDefinition,
    ActionFormScreenDefinition["redirect"],
    NavTarget[],
  ];

  test.each<SubmitCase>([
    ["toolbar drawer", toolbarButton, inToolbar, undefined, []],
    ["row drawer", rowButton, onRow(), undefined, []],
    [
      "redirect takes the id from the result",
      toolbarButton,
      inToolbar,
      toDetail,
      [{ screenId: "task-detail", entityId: "new-1" }],
    ],
    ["redirect onto the host screen stays", toolbarButton, inToolbar, "task-list", []],
  ])("%s: writes, closes, reloads the list", async (_name, button, list, redirect, target) => {
    const form = actionForm("note", { note }, redirect === undefined ? {} : { redirect });
    const { queries, writes, navigated } = await openHost(
      list,
      {},
      {
        screens: [form, detail],
        nav: { route: { screenId: "task-list" } },
        write: () => ({ isSuccess: true, data: { id: "new-1" } }),
      },
    );
    expect(screen.queryByTestId("field-note")).toBeNull();
    await press(button);
    const queriesBeforeSubmit = queries.length;
    typeInto("note", "hello");
    await clickSubmitOnceEnabled();

    await waitFor(() => expect(screen.queryByTestId("render-edit-form")).toBeNull());
    expect(writes).toEqual([{ type: "tasks:write:task:note", payload: { note: "hello" } }]);
    await waitFor(() => expect(queries.length).toBeGreaterThan(queriesBeforeSubmit));
    await waitFor(() => expect(navigated).toEqual(target));
  });

  // Like kind:"navigate": access is enforced when the target renders, not by hiding the button.
  test("without access to the target screen the drawer says so instead of the form", async () => {
    await openHost(inToolbar, { access: { roles: ["Admin"] } }, { roles: ["Viewer"] });
    await press(toolbarButton);
    expect(screen.queryByTestId("kumiko-toolbar-drawer-access-denied")).not.toBeNull();
    expect(screen.queryByTestId("field-note")).toBeNull();
  });
});

describe("KumikoScreen list drawer: opened from a row", () => {
  const fields = {
    title: { type: "text" },
    note,
    secret: { type: "text", sensitive: true },
  } as const;

  test.each<
    [string, Extract<RowAction, { kind: "drawer" }>["params"], keyof typeof fields, string]
  >([
    ["pick prefills the field of the same name", { pick: ["title"] }, "title", "Alpha"],
    ["map prefills a differently named field", { map: { note: "title" } }, "note", "Alpha"],
    // The `sensitive` gate of mergeSearchParamsIntoInitial on the drawer's override path.
    ["a sensitive field is not prefilled", { pick: ["secret"] }, "secret", ""],
  ])("%s", async (_name, params, field, expected) => {
    await openHost(onRow({ params }), {}, { screens: [actionForm("note", fields)] });
    await press(rowButton);
    expect(inputOf(field).value).toBe(expected);
  });

  const openHeader = async (back?: true) => {
    await openHost(onRow(back && { back }));
    await press(rowButton);
    return within(await screen.findByTestId(`${drawer}-header`));
  };

  test("back: an arrow left of the title instead of the close cross closes the drawer", async () => {
    const header = await openHeader(true);
    expect(header.queryByLabelText("Close")).toBeNull();
    const back = header.getByLabelText("Back");
    expect(precedes(back, header.getByText("actions.addNote"))).toBe(true);

    await click(back);
    await waitFor(() => expect(screen.queryByTestId(drawer)).toBeNull());
  });

  test("without back the header keeps the close cross and no back arrow", async () => {
    const header = await openHeader();
    expect(header.queryByLabelText("Close")).not.toBeNull();
    expect(header.queryByLabelText("Back")).toBeNull();
  });
});

describe("KumikoScreen list drawer: shape", () => {
  test("width dialog shows the form in a dialog, columns stand side by side", async () => {
    await openHost(onRow({ width: "dialog" }), {
      fields: { note, due: note },
      layout: { sections: [{ columns: 2, fields: ["note", "due"] }] },
    });
    await press(rowButton);
    const dialog = screen.getByTestId(drawer);
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.querySelector(".\\@container .grid")?.children.length).toBe(2);
  });
});
