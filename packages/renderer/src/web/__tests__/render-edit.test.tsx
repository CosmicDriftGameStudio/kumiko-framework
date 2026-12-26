import { describe, expect, mock, test } from "bun:test";
import type { ActionFormScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import * as z from "zod";
import {
  synthesizeActionFormEntity,
  synthesizeActionFormScreen,
} from "../../app/action-form-shim.ts";
import { buildFormSchema } from "../../app/form-schema.ts";
import { resolveFieldText, type SubmitResult } from "../../headless/index.ts";
import {
  type EditOptions,
  type EditProps,
  editScreen,
  entityWith,
  failingOnce,
  mount,
  okWrite,
  press,
  rejectingWith,
  save,
  section,
  submitButton,
  submitForm,
  toggleUrgent,
  urgentSwitch,
} from "./_render-edit-stage.tsx";
import {
  createMockDispatcher,
  fireEvent,
  inputOf,
  type MockWriteHandler,
  screen,
  typeInto,
  waitFor,
} from "./test-utils.tsx";

const acme = { title: "Acme", count: 1, isUrgent: false };

describe("RenderEdit fields", () => {
  test("a conditional field and its grid cell exist only while the condition holds", () => {
    mount();
    const cells = () =>
      screen.getByTestId("section-Basics").querySelector(".grid")?.children.length;

    for (const field of ["title", "count", "isUrgent"]) screen.getByTestId(`field-${field}`);
    expect(screen.queryByTestId("field-notes")).toBeNull();
    expect(cells()).toBe(3);

    toggleUrgent();
    screen.getByTestId("field-notes");
    expect(cells()).toBe(4);
  });

  // The `case "locatedTimestamp"` was once missing, so the field fell through to plain text.
  test("a locatedTimestamp field renders the located picker, not plain text", () => {
    const pickup = {
      at: "2026-04-03T10:00:00",
      tz: "Europe/Lisbon",
      utc: "2026-04-03T09:00:00Z",
    };
    mount({
      screen: editScreen({ sections: [section("When", "pickup")] }),
      entity: entityWith({ pickup: { type: "locatedTimestamp", required: true } }),
      initial: { pickup },
    });

    const field = screen.getByTestId("field-pickup");
    expect(field.querySelector<HTMLInputElement>('input[type="time"]')?.value).toBe("10:00");
    expect(field.textContent).toMatch(/lokal|local/i);
  });

  test("label and description params follow the form values; an incomplete description drops", () => {
    const form: ActionFormScreenDefinition = {
      id: "offer",
      type: "actionForm",
      handler: "shop:write:offer",
      fields: { price: { type: "text" }, note: { type: "text" } },
      fieldLabels: { note: { key: "note.label", params: { price: "price" } } },
      fieldDescriptions: { note: { key: "note.help", params: { price: "price" } } },
      layout: { sections: [{ fields: ["price", "note"] }] },
    };
    const translate = (key: string, params?: Readonly<Record<string, unknown>>) =>
      key === "note.label" ? `Note for ${String(params?.["price"])}` : key;
    mount({
      screen: synthesizeActionFormScreen(form),
      entity: synthesizeActionFormEntity(form.fields),
      initial: { price: "", note: "" },
      translate,
      fieldDescription: (fieldName, values) => {
        const ref = form.fieldDescriptions?.[fieldName];
        if (ref === undefined) return undefined;
        const { text, complete } = resolveFieldText(ref, values, translate);
        return complete ? text : undefined;
      },
    });

    expect(screen.getByTestId("field-note").textContent).toContain("Note for ");
    expect(screen.queryByText("note.help")).toBeNull();
    typeInto("price", "15");
    expect(screen.getByTestId("field-note").textContent).toContain("Note for 15");
    screen.getByText("note.help");
  });
});

describe("RenderEdit valueDisplay", () => {
  function mountAccount(props: EditProps = {}, balance: object = { amount: 1250 }): void {
    const readOnly = (field: string) => ({ field, readOnly: true });
    mount({
      screen: editScreen({
        sections: [{ fields: ["name", readOnly("active"), readOnly("balance")] }],
      }),
      entity: entityWith({
        name: { type: "text" },
        active: { type: "boolean" },
        balance: { type: "money" },
      }),
      initial: { name: "Ada", active: true, balance },
      ...props,
    });
  }
  const shownValue = (field: string) => screen.getByTestId(`field-value-${field}`).textContent;

  test('"form" keeps a read-only field as a disabled input', () => {
    mountAccount({ valueDisplay: "form" });
    expect(inputOf("active").disabled).toBe(true);
  });

  test('"text" renders read-only fields as formatted text and leaves the others editable', () => {
    mountAccount({ valueDisplay: "text" });

    expect(screen.getByTestId("field-active").querySelector("input")).toBeNull();
    expect(shownValue("active")).toBe("Yes");
    expect(screen.getByTestId("field-balance").querySelector("input")).toBeNull();
    expect(shownValue("balance")).toContain("12.50");
    expect(inputOf("name").value).toBe("Ada");
  });

  test("a stored currency that is no ISO-4217 code falls back instead of crashing", () => {
    mountAccount({ valueDisplay: "text" }, { amount: 50000, currency: "XX!" });
    expect(shownValue("balance")).toContain("500.00");
  });

  test("an empty read-only field with a format renderer shows the placeholder", () => {
    const paidOn = { field: "paidOn", readOnly: true, renderer: { format: "date" as const } };
    mountAccount({
      screen: editScreen({ sections: [{ fields: [paidOn] }] }),
      entity: entityWith({ paidOn: { type: "date" } }),
      initial: { paidOn: null },
      valueDisplay: "text",
    });
    expect(shownValue("paidOn")).toBe("—");
  });
});

describe("RenderEdit read-only multiSelect", () => {
  function mountTags(field: Record<string, unknown>, options: EditOptions = {}): void {
    mount(
      {
        screen: editScreen({ sections: [{ fields: [{ field: "tags", readOnly: true }] }] }),
        entity: entityWith({ tags: { type: "multiSelect", options: ["a", "b"], ...field } }),
        initial: { tags: ["a", "b"] },
        translate: (key) => (key.includes(":option:") ? `Label ${key.split(":").at(-1)}` : key),
        valueDisplay: "text",
      },
      options,
    );
  }

  test("lists the translated option labels", () => {
    mountTags({});
    expect(screen.getByTestId("field-value-tags").textContent).toBe("Label a, Label b");
  });

  test("keeps the count display", () => {
    mountTags({ display: "count" });
    expect(screen.queryByTestId("field-value-tags")).toBeNull();
    expect(screen.getByTestId("field-tags").textContent).toContain("2 selected");
  });

  test("shows the queried labels instead of the stored ids", async () => {
    const dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: {
          rows: [
            { value: "a", label: "Alpha" },
            { value: "b", label: "Beta" },
          ],
        },
      }),
    });
    mountTags({ options: [], optionsQuery: "shop:query:tags" }, { dispatcher });
    await waitFor(() =>
      expect(screen.getByTestId("field-value-tags").textContent).toBe("Alpha, Beta"),
    );
  });
});

describe("RenderEdit submit", () => {
  test("submit writes the typed values and hands the result to onSubmit", async () => {
    const results: SubmitResult<unknown>[] = [];
    const { sent } = mount({ onSubmit: (result) => results.push(result) });

    typeInto("title", "Hello");
    expect(inputOf("title").value).toBe("Hello");
    await submitForm();

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ type: "order:create", payload: { title: "Hello" } });
    expect(results).toHaveLength(1);
    expect(results[0]?.isSuccess).toBe(true);
  });

  test("a field hidden by its condition inside a group does not block on its schema rule", async () => {
    const notes = { field: "notes", visible: { field: "isUrgent", eq: true } };
    const details = { title: "Details", fields: ["title", "isUrgent", notes] };
    const { sent } = mount({
      screen: editScreen({ sections: [{ groups: [details] }] }),
      schema: z.object({ title: z.string(), notes: z.string().min(1) }),
    });

    expect(screen.queryByTestId("field-notes")).toBeNull();
    typeInto("title", "Changed");
    await submitForm();
    expect(sent).toHaveLength(1);
  });

  test("a field with submit: false is rendered but not in the written payload", async () => {
    const notes = { field: "notes", submit: false as const };
    const { sent } = mount({
      screen: editScreen({ sections: [{ fields: ["title", notes] }] }),
      initial: { title: "", notes: "display only" },
    });

    screen.getByTestId("field-notes");
    typeInto("title", "Hello");
    await submitForm();

    expect(sent.map((write) => write.payload)).toEqual([{ title: "Hello" }]);
  });

  test("disabled locks the fields, the submit button, the Enter key and Delete", async () => {
    const onDelete = mock(async () => {});
    const { sent } = mount({ initial: acme, onDelete, disabled: true, valueDisplay: "form" });

    expect(inputOf("title").disabled).toBe(true);
    expect(inputOf("count").disabled).toBe(true);
    expect(urgentSwitch().disabled).toBe(true);
    expect(submitButton().disabled).toBe(true);
    const deleteButton = screen.getByTestId<HTMLButtonElement>("render-edit-delete");
    expect(deleteButton.disabled).toBe(true);

    fireEvent.click(deleteButton);
    await submitForm();
    expect(screen.queryByTestId("render-edit-delete-dialog")).toBeNull();
    expect(onDelete).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
  });

  test("without disabled the fields stay active", () => {
    mount({ initial: acme });
    expect(inputOf("title").disabled).toBe(false);
  });
});

describe("RenderEdit writeExcludedFields", () => {
  async function submitChangedTitle(props: EditProps) {
    const { sent } = mount({
      screen: editScreen(
        { sections: [{ fields: ["title", "notes"] }] },
        { writeExcludedFields: { create: ["notes"], update: ["notes"] } },
      ),
      ...props,
    });
    typeInto("title", "Changed");
    expect(submitButton().disabled).toBe(false);
    await save();
    return sent.map((write) => write.payload);
  }

  test("create hides the excluded field and never submits its seeded value", async () => {
    const payloads = await submitChangedTitle({ initial: { title: "", notes: "seeded" } });
    expect(screen.queryByTestId("field-notes")).toBeNull();
    expect(payloads).toEqual([{ title: "Changed" }]);
  });

  test("update shows the excluded field read-only and omits its unchanged value", async () => {
    const stored = { entityId: "42", initial: { title: "Old", notes: "stored value" } };
    const payloads = await submitChangedTitle(stored);
    expect(screen.getByTestId("field-value-notes").textContent).toBe("stored value");
    expect(payloads).toHaveLength(1);
    expect(payloads[0]).toMatchObject({ title: "Changed" });
    expect(payloads[0]).not.toHaveProperty("notes");
  });

  test("create does not block on a required field it hides, and never submits it", async () => {
    const text = { type: "text", required: true };
    const entity = entityWith({ title: text, slug: text });
    const slugScreen = editScreen(
      { sections: [{ fields: ["title", "slug"] }] },
      { writeExcludedFields: { create: ["slug"] } },
    );
    const payloads = await submitChangedTitle({
      screen: slugScreen,
      entity,
      initial: { title: "", slug: "" },
      schema: buildFormSchema(entity, slugScreen, "create"),
    });
    expect(screen.queryByTestId("field-slug")).toBeNull();
    expect(payloads).toEqual([{ title: "Changed" }]);
  });
});

describe("RenderEdit footer actions with a patch", () => {
  const markUrgent = () => press("render-edit-footer-action-mark-urgent");
  function mountFooter(props: EditProps, write?: MockWriteHandler) {
    const footerActions = [{ id: "mark-urgent", label: "Mark urgent", patch: { isUrgent: true } }];
    const { sent } = mount({ screen: editScreen(), footerActions, ...props }, { write });
    return () => sent.map((entry) => entry.payload);
  }

  test("the patch is applied to the values, then they are submitted", async () => {
    const payloads = mountFooter({ initial: { title: "" } });
    typeInto("title", "Hello");
    expect(payloads()).toStrictEqual([]);
    await markUrgent();
    expect(payloads()).toEqual([{ title: "Hello", isUrgent: true }]);
  });

  test("the repeat after a version_conflict sends the patch again", async () => {
    const reload = { adoptServerChanges: true, onReload: async () => {} };
    const stored = { initial: { title: "Hello" }, writeCommand: "order:update" };
    const payloads = mountFooter({ ...stored, ...reload }, failingOnce("version_conflict", 409));
    await markUrgent();
    expect(payloads()).toMatchObject([{ isUrgent: true }, { isUrgent: true }]);
  });

  test("a failed action leaves its patch out of the form: the next Save does not send it", async () => {
    const initial = { title: "", isUrgent: false };
    const payloads = mountFooter({ initial }, failingOnce("internal_error", 500));
    typeInto("title", "Hello");
    await markUrgent();
    await save();
    expect(payloads()).toMatchObject([
      { title: "Hello", isUrgent: true },
      { title: "Hello", isUrgent: false },
    ]);
  });

  test("a saved action keeps its patch in the form: the next Save does not undo it", async () => {
    const payloads = mountFooter({ entityId: "1", initial: { title: "Hello", isUrgent: false } });
    await markUrgent();
    typeInto("title", "Hello again");
    await save();
    expect(payloads()).toMatchObject([
      { isUrgent: true },
      { title: "Hello again", isUrgent: true },
    ]);
  });
});

describe("RenderEdit validation errors", () => {
  test.each([
    ["at its rendered field", "title", "field-title-errors", "render-edit-form-error"],
    ["in the banner without a field", "version", "render-edit-form-error", "field-title-errors"],
  ])("a server issue shows only %s", async (_where, path, shown, absent) => {
    const write = rejectingWith({ path, code: "custom", i18nKey: "kumiko.errors.stale" });
    mount({ initial: acme }, { write });
    // Save stays disabled on an unchanged form.
    typeInto("title", "Acme Corp");
    await save();

    screen.getByTestId(shown);
    expect(screen.queryByTestId(absent)).toBeNull();
  });

  test("a server root issue shows once, in the banner", async () => {
    const issue = { path: "(root)", code: "custom", i18nKey: "kumiko.errors.cross-field" };
    mount({ initial: acme }, { write: rejectingWith(issue) });
    await submitForm();

    const banner = screen.getByTestId("render-edit-form-error-root");
    expect(banner.textContent).toBe("kumiko.errors.cross-field");
    expect(screen.queryByTestId("render-edit-root-issue")).toBeNull();
  });

  test("a root-level refine issue blocks submit visibly", async () => {
    const schema = z
      .object({ title: z.string(), count: z.number().optional() })
      .refine((values) => values.title !== "bad", { message: "title must not be bad" });
    const { sent } = mount({ initial: { ...acme, title: "bad" }, schema });
    await submitForm();

    expect(screen.getAllByTestId("render-edit-root-issue")).not.toBeEmpty();
    expect(sent).toEqual([]);
  });
});

describe("RenderEdit fields filter", () => {
  // The user could not fix an empty `notes` that is not rendered.
  const schema = z.object({ title: z.string().min(1), notes: z.string().min(1) });
  const mountFiltered = (...fields: string[]) =>
    mount(
      {
        screen: editScreen({ sections: [section("Basics", "title"), section("Extra", "notes")] }),
        initial: { title: "Acme", notes: "" },
        fields,
        schema,
      },
      { write: okWrite() },
    );

  test("only the listed fields and their sections render, and only they are validated", async () => {
    const { sent } = mountFiltered("title");

    screen.getByTestId("field-title");
    screen.getByTestId("section-Basics");
    expect(screen.queryByTestId("field-notes")).toBeNull();
    expect(screen.queryByTestId("section-Extra")).toBeNull();
    await submitForm();
    expect(sent).toHaveLength(1);
    expect(screen.queryByTestId("render-edit-form-error")).toBeNull();
  });

  test("a schema-required field inside `fields` still blocks submit", async () => {
    const { sent } = mountFiltered("title", "notes");
    await submitForm();
    expect(sent).toEqual([]);
    screen.getByTestId("field-notes-errors");
  });

  // A typo or renamed field must not collapse the validation scope to an empty array, which
  // would filter out all issues and let submit through unvalidated.
  test("only unknown names fall back to validating everything", async () => {
    const { sent } = mountFiltered("doesNotExist");
    await submitForm();
    expect(sent).toEqual([]);
  });
});
