import { describe, expect, mock, test } from "bun:test";
import type {
  EntityDefinition,
  EntityEditAction,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ReactNode } from "react";
import { buildRecordActions } from "../../app/record-actions.ts";
import type { NavTarget } from "../../index.ts";
import { createStubNav } from "../../testing.ts";
import { PageHeaderSlotProvider, usePageHeaderSlot } from "../layout/page-header-slot.tsx";
import {
  actionForm,
  clickSubmitOnceEnabled,
  openTasks,
  press,
  storedTask,
  taskEdit,
  taskList,
} from "./_kumiko-screen-helpers.tsx";
import {
  click,
  createMockDispatcher,
  fireEvent,
  inputOf,
  type MockWriteHandler,
  screen,
  typeInto,
  waitFor,
  within,
} from "./test-utils.tsx";

const stored = { entityId: "task-1", data: storedTask };

// Same icon-only rule as the projectionDetail: more than two actions, each with an icon
// (here from ACTION_ICON_BY_ID).
describe("KumikoScreen: entityEdit header actions", () => {
  const labels = { publish: "Publish", archive: "Archive", duplicate: "Duplicate" };
  const headerActions: EntityEditAction[] = Object.entries(labels).map(([id, label]) => ({
    id,
    label,
    handler: `tasks:write:task:${id}`,
  }));
  const buttonOf = (id: string) => screen.getByTestId(`render-edit-${id}`);

  test("three actions collapse to icons with an ariaLabel, Copy-Link included", async () => {
    await openTasks(taskEdit({ actions: headerActions }), {
      ...stored,
      onCopyLink: () => Promise.resolve(),
    });
    const buttons = ["action-publish", "action-archive", "action-duplicate", "copy-link"].map(
      buttonOf,
    );
    expect(buttons.map((button) => button.textContent)).toEqual(["", "", "", ""]);
    expect(buttons.map((button) => button.getAttribute("aria-label"))).toEqual([
      "Publish",
      "Archive",
      "Duplicate",
      "Copy link",
    ]);
  });

  test("two actions keep their visible text", async () => {
    await openTasks(taskEdit({ actions: headerActions.slice(0, 2) }), stored);
    expect(buttonOf("action-publish").textContent).toBe("Publish");
    expect(buttonOf("action-archive").textContent).toBe("Archive");
  });

  // Actions target an existing record.
  test("create mode renders no header actions", async () => {
    await openTasks(taskEdit({ actions: headerActions }));
    screen.getByTestId("render-edit-form");
    expect(screen.queryAllByTestId(/^render-edit-action-/)).toEqual([]);
  });
});

function ActionsHost(): ReactNode {
  const slot = usePageHeaderSlot();
  return <div ref={slot?.setActionsElement} />;
}
describe("KumikoScreen: entityEdit actions in the header menu", () => {
  const open: EntityEditAction = {
    kind: "navigate",
    id: "open",
    label: "Open detail",
    screen: "task-detail",
  };
  const archive: EntityEditAction = {
    id: "archive",
    label: "Archive task",
    handler: "tasks:write:task:archive",
    confirm: "Really archive?",
  };

  const withHeaderMenu = (view: ReactNode) => (
    <PageHeaderSlotProvider>
      <ActionsHost />
      {view}
    </PageHeaderSlotProvider>
  );

  async function openMenuWith(action: EntityEditAction) {
    const view = await openTasks(taskEdit({ actions: [{ ...action, placement: "menu" }] }), {
      ...stored,
      screens: [taskEdit({ id: "task-detail" })],
      frame: withHeaderMenu,
    });
    const trigger = await screen.findByTestId("render-edit-header-menu");
    fireEvent.pointerDown(trigger, { button: 0 });
    fireEvent.click(trigger);
    return { ...view, menu: within(await screen.findByRole("menu")) };
  }

  test("a menu action sits in the menu, not the footer, and selecting it navigates", async () => {
    const { menu, navigated } = await openMenuWith(open);
    expect(screen.queryByTestId("render-edit-action-open")).toBeNull();
    fireEvent.click(menu.getByText("Open detail"));

    const target = { screenId: "task-detail", entityId: "task-1" };
    await waitFor(() => expect(navigated).toEqual([target]));
  });

  test("a confirm-gated menu action writes only after the dialog is confirmed", async () => {
    const { menu, writes } = await openMenuWith(archive);
    fireEvent.click(menu.getByText("Archive task"));

    const dialog = within(await screen.findByTestId("render-edit-action-archive-dialog"));
    expect(writes).toEqual([]);
    fireEvent.click(dialog.getByRole("button", { name: "Archive task" }));
    await waitFor(() => expect(writes.map((write) => write.type)).toEqual([archive.handler]));
  });

  test.each<[string, EntityEditAction, { frame?: typeof withHeaderMenu }]>([
    ["an action without placement", open, { frame: withHeaderMenu }],
    ["a menu action without a header menu", { ...open, placement: "menu" }, {}],
  ])("%s is a footer button", async (_name, action, options) => {
    await openTasks(taskEdit({ actions: [action] }), { ...stored, ...options });
    expect((await screen.findByTestId("render-edit-action-open")).textContent).toBe("Open detail");
  });
});

// The update form and the form in the drawer are mounted at once, hence the scoped queries.
test("entityEdit drawer action: prefilled, submit closes without navigating and reloads", async () => {
  const noteForm = actionForm("note", {
    title: { type: "text" },
    note: { type: "text", required: true },
  });
  const addNote: EntityEditAction = {
    kind: "drawer",
    id: "add-note",
    label: "Add note",
    screen: "note",
    params: { pick: ["title"] },
  };
  const { queries, writes, navigated } = await openTasks(taskEdit({ actions: [addNote] }), {
    ...stored,
    screens: [noteForm],
  });
  expect(screen.queryByTestId("field-note")).toBeNull();

  await press("render-edit-action-add-note");
  await screen.findByTestId("field-note");
  const drawer = screen.getByTestId("toolbar-drawer-add-note");
  expect(inputOf("title", drawer).value).toBe("loaded");
  const queriesBeforeSubmit = queries.length;
  typeInto("note", "hello");
  await clickSubmitOnceEnabled(() => within(drawer));

  await waitFor(() => expect(writes.map((write) => write.type)).toEqual(["tasks:write:task:note"]));
  await waitFor(() => expect(screen.queryByTestId("field-note")).toBeNull());
  await waitFor(() => expect(queries.length).toBeGreaterThan(queriesBeforeSubmit));
  expect(navigated).toStrictEqual([]);
});

describe("KumikoScreen: entityEdit redirect after saving", () => {
  const list = taskList();
  const toDetail = taskEdit({ redirect: "task-detail" });
  // A screen in another feature; the router resolves short ids app-wide.
  const toOtherFeature = taskEdit({ redirect: "statements:screen:statement-upload-list" });
  // The task stands in for a child record whose parentId names the redirect target.
  const toParent = taskEdit({
    layout: { sections: [{ fields: ["title", "parentId"] }] },
    redirect: { screen: "parent-detail", idFrom: "parentId" },
    urlPrefillFields: ["parentId"],
  });
  const text = { type: "text", allowPlaintext: "test fixture value, not personal data" };
  const childEntity = { fields: { title: text, parentId: text } } as unknown as EntityDefinition;
  const parent = (entityId: string) => ({ screenId: "parent-detail", entityId });

  type RedirectCase = {
    name: string;
    edit: EntityEditScreenDefinition;
    /** The record makes it an update, otherwise the screen creates. */
    record?: Record<string, unknown>;
    written?: Record<string, unknown>;
    formParent?: string;
    expected: NavTarget;
  };

  test.each<RedirectCase>([
    {
      name: "create: goes to the redirect, not to the list",
      edit: toDetail,
      expected: { screenId: "task-detail" },
    },
    {
      name: "create: carries the new entityId along",
      edit: toDetail,
      written: { id: "new-99" },
      expected: { screenId: "task-detail", entityId: "new-99" },
    },
    {
      name: "create: without redirect goes to the list",
      edit: taskEdit(),
      expected: { screenId: "task-list" },
    },
    {
      name: "create: a cross-feature QN becomes its short id",
      edit: toOtherFeature,
      expected: { screenId: "statement-upload-list" },
    },
    {
      name: "update: goes to the redirect, not to the list",
      edit: toDetail,
      record: storedTask,
      expected: { screenId: "task-detail" },
    },
    {
      name: "update: a cross-feature QN becomes its short id",
      edit: toOtherFeature,
      record: storedTask,
      expected: { screenId: "statement-upload-list" },
    },
    {
      name: "update: without redirect goes to the list",
      edit: taskEdit(),
      record: storedTask,
      expected: { screenId: "task-list" },
    },
    // The update handler reports only its own id (event-store-executor-write.ts).
    {
      name: "update, idFrom: the loaded record, if the payload lacks the field",
      edit: toParent,
      record: { ...storedTask, parentId: "parent-1" },
      written: { id: "task-1" },
      expected: parent("parent-1"),
    },
    {
      name: "update, idFrom: the payload before the loaded record",
      edit: toParent,
      record: { ...storedTask, parentId: "record-parent" },
      written: { id: "task-1", parentId: "payload-parent" },
      expected: parent("payload-parent"),
    },
    {
      name: "update, idFrom: the saved projection before the loaded record",
      edit: toParent,
      record: { ...storedTask, parentId: "old-parent" },
      written: { kind: "save", id: "task-1", data: { id: "task-1", parentId: "new-parent" } },
      expected: parent("new-parent"),
    },
    {
      name: "create, idFrom: reads the payload",
      edit: toParent,
      written: { id: "new-1", parentId: "parent-1" },
      expected: parent("parent-1"),
    },
    // Create nests the new record under `data` instead of exposing the parent id flatly.
    {
      name: "create, idFrom: the submitted values, if the payload lacks the field",
      edit: toParent,
      written: { kind: "created", id: "new-1", data: { id: "new-1", parentId: "parent-1" } },
      formParent: "parent-1",
      expected: parent("parent-1"),
    },
    {
      name: "create, idFrom: the payload before the submitted values",
      edit: toParent,
      written: { id: "new-1", parentId: "payload-parent" },
      formParent: "form-parent",
      expected: parent("payload-parent"),
    },
  ])("$name", async ({ edit, record, written = {}, formParent, expected }) => {
    const { navigated } = await openTasks(edit, {
      entity: childEntity,
      screens: [taskEdit({ id: "parent-detail" }), list],
      write: () => ({ isSuccess: true, data: written }),
      ...(record !== undefined && { entityId: "task-1", data: record }),
      ...(formParent !== undefined && { nav: { searchParams: { parentId: formParent } } }),
    });
    typeInto("title", "Widget");
    fireEvent.submit(screen.getByTestId("render-edit-form"));
    await waitFor(() => expect(navigated).toEqual([expected]));
  });

  test("update: delete navigates to the list even with a redirect", async () => {
    const { navigated } = await openTasks(toDetail, { ...stored, screens: [list] });
    await click(screen.getByTestId("render-edit-delete"));
    await click(screen.getByTestId("render-edit-delete-dialog-confirm"));
    await waitFor(() => expect(navigated).toEqual([{ screenId: "task-list" }]));
  });
});

test("a submitWith action without its mounted form writes nothing and names the problem", async () => {
  const write = mock<MockWriteHandler>(async () => ({ isSuccess: true, data: {} }));
  const actions = buildRecordActions({
    actions: [
      { kind: "writeHandler", id: "approve", label: "Approve", handler: "shop:write:approve" },
    ],
    record: { id: "r1" },
    translate: (key) => key,
    nav: createStubNav(),
    host: undefined,
    dispatcher: createMockDispatcher({ write }),
    openDrawer: () => {},
    onWriteSuccess: () => {},
    writeForms: new Map(),
    submitWithIds: new Set(["approve"]),
  });
  await expect(actions?.[0]?.onPress()).rejects.toThrow("kumiko.writeForm.unavailable");
  expect(write).not.toHaveBeenCalled();
});
