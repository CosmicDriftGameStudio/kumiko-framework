// A reference field can create a missing target record right from its combobox, in a dialog that
// hosts the target's create screen.

import { describe, expect, test } from "bun:test";
import type {
  EditFieldSpec,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import { ReferenceCreateDialog } from "../../components/reference-create-dialog.tsx";
import {
  createStaticLocaleResolver,
  DispatcherProvider,
  type FeatureSchema,
  LocaleProvider,
} from "../../index.ts";
import { picker, pickerShows } from "./_picker-stage.tsx";
import { entityWith } from "./_render-edit-stage.tsx";
import {
  click,
  createMockDispatcher,
  inputOf,
  type MockDispatcherOptions,
  mountScreen,
  render,
  screen,
  typeInto,
  waitFor,
} from "./test-utils.tsx";

const formOf = (
  entity: string,
  fields: EditFieldSpec[],
  extra: Partial<EntityEditScreenDefinition> = {},
): EntityEditScreenDefinition => ({
  id: `${entity}-edit`,
  type: "entityEdit",
  entity,
  layout: { sections: [{ title: "Basics", fields }] },
  ...extra,
});

describe("create-in-place from a reference field", () => {
  const taskEntity = entityWith({
    title: { type: "text", required: true },
    assignee: { type: "reference", entity: "catalog:widget" },
    tags: { type: "reference", entity: "catalog:widget", multiple: true },
  });

  type Setup = {
    readonly assignee?: EditFieldSpec;
    readonly target?: Partial<EntityEditScreenDefinition>;
    /** Success payload of the create; `null` mimics a custom handler that returns no id. */
    readonly returnedId?: null;
  };

  async function showTaskForm({ assignee = "assignee", target, returnedId }: Setup = {}) {
    // The list knows a new widget only after its create, so the label depends on the refetch.
    const created: { id: string }[] = [];
    const catalog: FeatureSchema = {
      featureName: "catalog",
      entities: { widget: entityWith({ name: { type: "text", required: true } }) },
      screens: [formOf("widget", ["name"], target)],
    };
    const view = mountScreen(formOf("task", ["title", assignee, "tags"]), {
      feature: { featureName: "tasks", entities: { task: taskEntity } },
      appFeatures: [catalog],
      server: {
        query: async () => ({ isSuccess: true, data: { rows: [...created] } }),
        write: async () => {
          const id = `widget-${created.length + 1}`;
          created.push({ id });
          return { isSuccess: true, data: returnedId === null ? {} : { id } };
        },
      },
    });
    await screen.findByTestId("render-edit-form");
    return view.dispatcher;
  }

  const createFooter = (field: string) =>
    screen.queryByTestId(`combobox-kumiko-edit-${field}-create`);
  const dialogClosed = () => waitFor(() => expect(screen.queryByTestId("field-name")).toBeNull());

  async function openDialog(field: string): Promise<void> {
    await click(picker(field));
    await click(await screen.findByTestId(`combobox-kumiko-edit-${field}-create`));
    await screen.findByTestId("field-name");
  }
  /** The dialog mounts after the host form, so its button is the last one in the DOM. */
  const pressInDialog = (action: "submit" | "cancel") =>
    click(screen.getAllByTestId(`render-edit-${action}`).at(-1) as HTMLElement);

  async function createWidget(field: string): Promise<void> {
    await openDialog(field);
    typeInto("name", "Widget");
    await pressInDialog("submit");
    await dialogClosed();
  }

  test("Submit writes to the target feature, selects the new id and refetches", async () => {
    const { sent } = await showTaskForm();
    await createWidget("assignee");
    expect(sent.map(({ type }) => type)).toEqual(["catalog:write:widget:create"]);
    // No labelField set, so the trigger shows the id itself.
    await pickerShows("assignee", "widget-1");
  });

  // The new id is appended to a value read from a closure: a stale one would drop the first id.
  test("a multiple field keeps both ids of two creates in a row", async () => {
    await showTaskForm();
    await createWidget("tags");
    await pickerShows("tags", "widget-1");
    await createWidget("tags");
    await pickerShows("tags", "widget-2");
    expect(picker("tags").textContent).toContain("widget-1");
  });

  test("a create without an id closes the dialog, warns and leaves the field empty", async () => {
    const { sent } = await showTaskForm({ returnedId: null });
    await createWidget("assignee");
    expect(sent).toHaveLength(1);
    await screen.findByText(
      "Record was created but could not be selected automatically. Please select it manually.",
    );
    expect(picker("assignee").textContent).not.toContain("widget-1");
  });

  test("Cancel closes without writing, the field stays empty", async () => {
    const { sent } = await showTaskForm();
    await openDialog("assignee");
    await pressInDialog("cancel");
    await dialogClosed();
    expect(sent).toEqual([]);
    expect(picker("assignee").textContent).not.toContain("widget");
  });

  // A regression here shows a create button the server would reject.
  test.each<[string, Setup]>([
    ["the target screen has allowCreate: false", { target: { allowCreate: false } }],
    ["the user lacks the target screen's role", { target: { access: { roles: ["Admin"] } } }],
  ])("no create footer when %s", async (_name, setup) => {
    await showTaskForm(setup);
    await click(picker("assignee"));
    expect(createFooter("assignee")).toBeNull();
  });

  test("a readOnly reference field is text, without a picker to create from", async () => {
    await showTaskForm({ assignee: { field: "assignee", readOnly: true } });
    expect(screen.getByTestId("field-assignee").querySelector("button, input")).toBeNull();
  });
});

describe("ReferenceCreateDialog", () => {
  function showDialog(
    fields: Record<string, unknown>,
    { texts = {}, ...server }: MockDispatcherOptions & { texts?: Record<string, string> } = {},
  ) {
    const dispatcher = createMockDispatcher(server);
    const bundle = { de: { "kumiko.actions.create": "Neu", ...texts } };
    render(
      <LocaleProvider
        resolver={createStaticLocaleResolver({ locale: "de" })}
        fallbackBundles={[bundle]}
      >
        <DispatcherProvider dispatcher={dispatcher}>
          <ReferenceCreateDialog
            open
            onClose={() => {}}
            onCreated={() => {}}
            featureName="billing"
            screen={formOf("invoice", Object.keys(fields))}
            entity={{ defaultCurrency: "EUR", ...entityWith(fields) }}
          />
        </DispatcherProvider>
      </LocaleProvider>,
    );
    return dispatcher.sent;
  }

  test.each<[string, Record<string, string>, string]>([
    ["the name of the form", { "screen:invoice-edit.title": "Rechnung" }, "Rechnung"],
    ["New when the screen has no name", {}, "Neu"],
  ])("is titled with %s", (_name, texts, title) => {
    showDialog({ name: { type: "text" } }, { texts });
    expect(screen.getByRole("dialog", { name: title }).hasAttribute("aria-describedby")).toBe(
      false,
    );
  });

  // Same as the entityEdit create screen: not entity.defaultCurrency.
  test("a tenant-declared money field submits with the tenant's currency", async () => {
    const sent = showDialog(
      { price: { type: "money", currency: { kind: "tenant" } }, cost: { type: "money" } },
      {
        query: async () => ({
          isSuccess: true,
          data: {
            "tenant-settings:config:currency": {
              value: "GBP",
              scope: "tenant",
              source: "tenant-row",
            },
          },
        }),
      },
    );
    await screen.findByTestId("render-edit-form");
    await userEvent.type(inputOf("price"), "10,00");
    await userEvent.type(inputOf("cost"), "20,00");
    await click(screen.getByTestId("render-edit-submit"));
    expect(sent.map(({ payload }) => payload)).toEqual([
      { price: { amount: 1000, currency: "GBP" }, cost: { amount: 2000, currency: "EUR" } },
    ]);
  });
});
