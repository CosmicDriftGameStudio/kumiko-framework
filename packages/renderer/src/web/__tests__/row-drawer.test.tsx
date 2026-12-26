// rowActions kind:"drawer" renders the referenced actionForm in the Drawer primitive: the list stays
// mounted behind it, header/body/footer layout, a discard confirmation whenever input would be lost.
import { describe, expect, test } from "bun:test";
import type {
  EntityDefinition,
  EntityListScreenDefinition,
  ProjectionListScreenDefinition,
  RowAction,
} from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import {
  actionForm,
  alpha,
  clickSubmitOnceEnabled,
  openTasks,
  press,
  type TaskOptions,
  taskList,
} from "./_kumiko-screen-helpers.tsx";
import { click, inputOf, screen, typeInto, waitFor, within } from "./test-utils.tsx";

const DRAWER = "toolbar-drawer-add-note";
const DISCARD_DIALOG = "drawer-discard-dialog";
const label = "actions.addNote";
const addNote = { kind: "drawer", id: "add-note", label, screen: "note" } as const;
const noteForm = actionForm(
  "note",
  { note: { type: "text", required: true } },
  { description: "actions.noteHelp" },
);

const openList = (rowAction: RowAction, options: TaskOptions = {}) =>
  openTasks(taskList({ rowActions: [rowAction] }), {
    data: { rows: [alpha], nextCursor: null },
    screens: [noteForm],
    ...options,
  });

async function openDrawer(rowAction: RowAction = addNote, options?: TaskOptions) {
  const view = await openList(rowAction, options);
  await press("row-r1-action-add-note");
  await screen.findByTestId(DRAWER);
  return view;
}

const isOpen = (testId: string) => screen.queryByTestId(testId) !== null;
const closeByX = () => click(within(screen.getByTestId(DRAWER)).getByLabelText("Close"));
const clickInDialog = async (text: string) =>
  click(within(await screen.findByTestId(DISCARD_DIALOG)).getByText(text));

describe("rowActions kind:'drawer'", () => {
  test("opens the drawer with the form while the list stays mounted behind it", async () => {
    await openDrawer();
    screen.getByTestId("row-r1");
    within(screen.getByTestId(DRAWER)).getByTestId("field-note");
  });

  test("header, scrolling body and footer are siblings; the form has no title of its own", async () => {
    await openDrawer();
    const [header, body, scroll, footer] = [
      `${DRAWER}-header`,
      `${DRAWER}-body`,
      "render-edit-form-scroll",
      "render-edit-form-footer",
    ].map((testId) => screen.getByTestId(testId)) as [
      HTMLElement,
      HTMLElement,
      HTMLElement,
      HTMLElement,
    ];
    expect(header.parentElement).toBe(body.parentElement);
    expect(header.contains(body)).toBe(false);
    expect(scroll.parentElement).toBe(footer.parentElement);
    expect(scroll.contains(footer)).toBe(false);
    expect(scroll.className).toContain("overflow-y-auto");
    expect(footer.className).not.toContain("overflow");
    within(header).getByText(label);
    expect(isOpen("render-edit-form-title")).toBe(false);
    within(scroll).getByTestId("render-edit-form-subtitle");
    expect(isOpen("render-edit-cancel")).toBe(false);
    within(footer).getByTestId("render-edit-submit");
  });

  test("title and subtitle override the label and interpolate {param} from the row prefill", async () => {
    const texts = { "drawer.for": "Note for {title}", "drawer.selected": "Row {title} selected" };
    const titled = { ...addNote, title: "drawer.for", subtitle: "drawer.selected" };
    await openDrawer({ ...titled, params: { pick: ["title"] } }, { translations: { en: texts } });
    const header = within(screen.getByTestId(`${DRAWER}-header`));
    header.getByText("Note for Alpha");
    expect(header.queryByText(label)).toBeNull();
    expect(screen.getByTestId(`${DRAWER}-subtitle`).textContent).toBe("Row Alpha selected");
  });

  test("a successful submit writes and closes the drawer without a confirmation", async () => {
    const { writes } = await openDrawer();
    typeInto("note", "hello");
    await clickSubmitOnceEnabled();
    await waitFor(() => expect(isOpen(DRAWER)).toBe(false));
    expect(writes.map(({ type }) => type)).toEqual(["tasks:write:task:note"]);
    expect(isOpen(DISCARD_DIALOG)).toBe(false);
  });

  test("a successful submit refetches the chip counts with the rows", async () => {
    const status = { type: "select", options: ["open", "done"], filterable: true };
    const entity = { fields: { title: { type: "text" }, status } } as unknown as EntityDefinition;
    const list = taskList({
      columns: ["title", "status"],
      facets: { status: { display: "chips", showCounts: true } },
      rowActions: [addNote],
    });
    const groups = [{ key: "open", count: 1, measures: [] }];
    // More rows than one page holds: a short list offers no filters.
    const page = { rows: [{ ...alpha, status: "open" }], nextCursor: "next", total: 60 };
    await openTasks(list, {
      entity,
      screens: [noteForm],
      answers: {
        "tasks:query:task:list": ({ aggregate }) =>
          aggregate === undefined ? page : { groups: [...groups] },
      },
      write: () => {
        groups.push({ key: "done", count: 1, measures: [] });
        return { isSuccess: true, data: {} };
      },
    });
    await press("row-r1-action-add-note");
    expect(screen.getByTestId("facet-status-done").textContent).toContain("0");
    typeInto("note", "done now");
    await clickSubmitOnceEnabled();
    await waitFor(() => expect(isOpen(DRAWER)).toBe(false));
    await waitFor(() => expect(screen.getByTestId("facet-status-done").textContent).toContain("1"));
  });
});

describe("closing a row drawer", () => {
  test("without input needs no confirmation", async () => {
    await openDrawer();
    await closeByX();
    await waitFor(() => expect(isOpen(DRAWER)).toBe(false));
    expect(isOpen(DISCARD_DIALOG)).toBe(false);
  });

  test.each([
    ["X button", closeByX],
    ["Escape", () => userEvent.setup().keyboard("{Escape}")],
  ])(
    "%s after input asks before discarding; 'Keep editing' preserves the input",
    async (_name, close) => {
      await openDrawer();
      typeInto("note", "draft text");
      await close();
      const dialog = within(await screen.findByTestId(DISCARD_DIALOG));
      dialog.getByText("Discard changes?");
      dialog.getByText("Your input in this form will be lost.");
      expect(document.activeElement).toBe(screen.getByTestId(`${DISCARD_DIALOG}-cancel`));
      await clickInDialog("Keep editing");
      await waitFor(() => expect(isOpen(DISCARD_DIALOG)).toBe(false));
      expect(inputOf("note", screen.getByTestId(DRAWER)).value).toBe("draft text");
    },
  );

  test("'Discard' closes the drawer; reopened it is clean and closes without confirmation", async () => {
    await openDrawer();
    typeInto("note", "draft text");
    await closeByX();
    await clickInDialog("Discard");
    await waitFor(() => expect(isOpen(DRAWER)).toBe(false));
    expect(isOpen(DISCARD_DIALOG)).toBe(false);

    await press("row-r1-action-add-note");
    await screen.findByTestId(DRAWER);
    expect(inputOf("note").value).toBe("");
    await closeByX();
    await waitFor(() => expect(isOpen(DRAWER)).toBe(false));
    expect(isOpen(DISCARD_DIALOG)).toBe(false);
  });
});

test.each<[string, RowAction, unknown[], string[]]>([
  [
    "navigate still navigates",
    { kind: "navigate", id: "add-note", label, screen: "note" },
    [{ screenId: "note" }],
    [],
  ],
  [
    "writeHandler still writes",
    { kind: "writeHandler", id: "add-note", label, handler: "tasks:write:task:note" },
    [],
    ["tasks:write:task:note"],
  ],
])("a row action %s and opens no drawer", async (_name, rowAction, targets, handlers) => {
  const { navigated, writes } = await openList(rowAction, {
    nav: { route: { screenId: "task-list" } },
  });
  await press("row-r1-action-add-note");
  await waitFor(() => expect(navigated).toEqual(targets));
  await waitFor(() => expect(writes.map(({ type }) => type)).toEqual(handlers));
  expect(isOpen(DRAWER)).toBe(false);
});

describe("drawer row action with rowClick", () => {
  const rename = {
    kind: "drawer",
    id: "rename",
    label: "actions.rename",
    screen: "rename",
    params: { pick: ["title"] },
    rowClick: true,
  } as const;
  const locked = { ...rename, disabled: { field: "title", eq: "Alpha" } } as const;
  const projectionList = (rowAction: RowAction): ProjectionListScreenDefinition => ({
    id: "overview",
    type: "projectionList",
    query: "tasks:query:task:overview",
    columns: ["title"],
    rowActions: [rowAction],
  });

  async function clickRowBody(list: EntityListScreenDefinition | ProjectionListScreenDefinition) {
    const data = { rows: [alpha], nextCursor: null };
    await openTasks(list, { data, screens: [actionForm("rename")] });
    await press("row-r1");
  }

  test.each([
    ["entityList", taskList({ rowActions: [rename] })],
    ["projectionList", projectionList(rename)],
  ])("clicking an %s row opens the drawer with that row's params", async (_kind, list) => {
    await clickRowBody(list);
    const drawer = await screen.findByTestId("toolbar-drawer-rename");
    expect(inputOf("title", drawer).value).toBe("Alpha");
  });

  test.each([
    ["entityList", taskList({ rowActions: [locked] })],
    ["projectionList", projectionList(locked)],
  ])("clicking a disabled %s row does not open the drawer", async (_kind, list) => {
    await clickRowBody(list);
    // The click handler is synchronous; a drawer would be mounted on the next tick.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(isOpen("toolbar-drawer-rename")).toBe(false);
  });
});
