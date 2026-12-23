// A reference field can create a missing target record right from
// the combobox. Covers the full chain in one test — every link (screen
// resolution across features, dialog host, create dispatch, returning the
// new id, refetching the lookup list) fails the test if it breaks.

import { describe, expect, test } from "bun:test";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import type { Dispatcher } from "../../headless/index.ts";
import {
  AppFeaturesProvider,
  DispatcherProvider,
  type FeatureSchema,
  KumikoScreen,
} from "../../index.ts";
import { createMockDispatcher, render, screen, waitFor } from "./test-utils.tsx";

const taskEntity = {
  fields: {
    title: { type: "text", required: true },
    assignee: { type: "reference", entity: "catalog:widget" },
    tags: { type: "reference", entity: "catalog:widget", multiple: true },
  },
} as unknown as EntityDefinition;

const taskEditScreen: EntityEditScreenDefinition = {
  id: "task-edit",
  type: "entityEdit",
  entity: "task",
  layout: { sections: [{ title: "Basics", fields: ["title", "assignee", "tags"] }] },
};

const tasksSchema: FeatureSchema = {
  featureName: "tasks",
  entities: { task: taskEntity },
  screens: [taskEditScreen],
};

const widgetEntity = {
  fields: { name: { type: "text", required: true } },
} as unknown as EntityDefinition;

const widgetCreateScreen: EntityEditScreenDefinition = {
  id: "widget-edit",
  type: "entityEdit",
  entity: "widget",
  layout: { sections: [{ title: "Basics", fields: ["name"] }] },
};

const catalogSchema: FeatureSchema = {
  featureName: "catalog",
  entities: { widget: widgetEntity },
  screens: [widgetCreateScreen],
};

// returnsId false mimics a custom create handler whose success payload has no
// `id`: the record exists, but the reference field cannot select it.
function makeDispatcher({ returnsId = true }: { readonly returnsId?: boolean } = {}): Dispatcher & {
  readonly writes: string[];
} {
  const writes: string[] = [];
  // The lookup query only knows about newly created widgets AFTER the
  // create-write — pins the refetch: without it, the options list (and
  // thus the label of the newly selected value) would stay empty.
  const createdIds: string[] = [];
  const dispatcher = createMockDispatcher({
    query: async () => ({
      isSuccess: true,
      data: { rows: createdIds.map((id) => ({ id })) },
    }),
    write: async (type: string) => {
      writes.push(type);
      const id = `widget-${createdIds.length + 1}`;
      createdIds.push(id);
      return { isSuccess: true, data: returnsId ? { kind: "save", id } : { kind: "save" } };
    },
  });
  return { ...dispatcher, writes };
}

type User = ReturnType<typeof userEvent.setup>;

async function renderTaskForm(
  dispatcher: Dispatcher = makeDispatcher(),
  features: { readonly tasks?: FeatureSchema; readonly catalog?: FeatureSchema } = {},
) {
  const { tasks = tasksSchema, catalog = catalogSchema } = features;
  render(
    <AppFeaturesProvider features={[tasks, catalog]}>
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={tasks} qn="tasks:screen:task-edit" />
      </DispatcherProvider>
    </AppFeaturesProvider>,
  );
  await waitFor(() => screen.getByTestId("render-edit-form"));
}

const combobox = (field: "assignee" | "tags") =>
  screen.getByTestId(`combobox-kumiko-edit-${field}`);
const createFooter = (field: "assignee" | "tags") =>
  screen.queryByTestId(`combobox-kumiko-edit-${field}-create`);
const dialogClosed = () => waitFor(() => expect(screen.queryByTestId("field-name")).toBeNull());

async function openCreateDialog(user: User, field: "assignee" | "tags") {
  await user.click(combobox(field));
  await user.click(await screen.findByTestId(`combobox-kumiko-edit-${field}-create`));
}

/** The dialog portal mounts after the host form, so its button is the last one in the DOM. */
async function clickDialogButton(user: User, testId: "render-edit-submit" | "render-edit-cancel") {
  await user.click(screen.getAllByTestId(testId).at(-1) as HTMLElement);
}

async function createWidget(user: User, field: "assignee" | "tags", name: string) {
  await openCreateDialog(user, field);
  const nameInput = (await screen.findByTestId("field-name")).querySelector("input");
  if (!nameInput) throw new Error("expected name input in create dialog");
  await user.type(nameInput, name);
  await clickDialogButton(user, "render-edit-submit");
}

describe("Reference-field create-in-place", () => {
  test("+ Create opens the target feature's create screen, Submit selects the new id and refetches the list", async () => {
    const user = userEvent.setup();
    const dispatcher = makeDispatcher();
    await renderTaskForm(dispatcher);
    await createWidget(user, "assignee", "Widget A");

    // Dispatch went to the TARGET feature's ("catalog") qualified create
    // handler, not the host feature's ("tasks").
    await waitFor(() => expect(dispatcher.writes.length).toBe(1));
    expect(dispatcher.writes[0]).toBe("catalog:write:widget:create");

    // No labelField set, so the trigger text of the selected value is the id itself.
    await dialogClosed();
    expect(combobox("assignee").textContent).toContain("widget-1");
  });

  // multi-mode's handleCreated appends to a value it reads from the
  // `field.value` closure — pins that the SECOND create doesn't drop the
  // first id (stale closure would overwrite instead of append).
  test("multi-mode: zwei Creates hintereinander behalten beide ids", async () => {
    const user = userEvent.setup();
    await renderTaskForm();

    for (const expectedId of ["widget-1", "widget-2"]) {
      await createWidget(user, "tags", `Widget ${expectedId}`);
      await dialogClosed();
      await waitFor(() => expect(combobox("tags").textContent).toContain(expectedId));
    }

    expect(combobox("tags").textContent).toContain("widget-1");
    expect(combobox("tags").textContent).toContain("widget-2");
  });

  test("a create without an id closes the dialog, warns and leaves the field empty", async () => {
    const user = userEvent.setup();
    const dispatcher = makeDispatcher({ returnsId: false });
    await renderTaskForm(dispatcher);
    await createWidget(user, "assignee", "Widget A");

    await waitFor(() => expect(dispatcher.writes.length).toBe(1));
    await dialogClosed();
    await screen.findByText(
      "Record was created but could not be selected automatically. Please select it manually.",
    );
    expect(combobox("assignee").textContent).not.toContain("widget-1");
  });

  test("Cancel in the create dialog closes without writing, reference field remains empty", async () => {
    const user = userEvent.setup();
    const dispatcher = makeDispatcher();
    await renderTaskForm(dispatcher);
    await openCreateDialog(user, "assignee");
    await screen.findByTestId("field-name");
    await clickDialogButton(user, "render-edit-cancel");

    await dialogClosed();
    expect(dispatcher.writes).toHaveLength(0);
    expect(combobox("assignee").textContent).not.toContain("widget");
  });

  // The three negative gates that decide whether the "+ Create" footer
  // renders at all (render-field.tsx ReferenceInput.canCreate). A regression
  // here silently shows a create button the server would reject.
  describe("create-footer gates: no combobox-*-create in the DOM", () => {
    test.each<[string, Partial<EntityEditScreenDefinition>]>([
      ["allowCreate: false on the target screen", { allowCreate: false }],
      [
        "target screen gated by a role the user doesn't have (no UserRolesProvider mounted)",
        { access: { roles: ["Admin"] } },
      ],
    ])("%s", async (_name, patch) => {
      const catalog = { ...catalogSchema, screens: [{ ...widgetCreateScreen, ...patch }] };
      await renderTaskForm(makeDispatcher(), { catalog });
      await userEvent.setup().click(combobox("assignee"));
      expect(createFooter("assignee")).toBeNull();
    });

    test("field.readOnly on the reference field itself", async () => {
      const fields = ["title", { field: "assignee", readOnly: true }, "tags"];
      const screens = [{ ...taskEditScreen, layout: { sections: [{ title: "Basics", fields }] } }];
      await renderTaskForm(makeDispatcher(), { tasks: { ...tasksSchema, screens } });
      expect(createFooter("assignee")).toBeNull();
    });
  });
});
