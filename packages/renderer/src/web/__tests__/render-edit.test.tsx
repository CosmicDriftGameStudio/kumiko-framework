import { describe, expect, mock, test } from "bun:test";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { type ComponentProps, type ReactElement, type ReactNode, useState } from "react";
import * as z from "zod";
import { buildFormSchema } from "../../app/form-schema.ts";
import type { SubmitResult } from "../../headless/index.ts";
import {
  DispatcherProvider,
  type ExtensionSectionProps,
  ExtensionSectionsProvider,
  type ExtensionSubmitContext,
  RenderEdit,
  type RenderEditChangeState,
  useExtensionFormSubmit,
} from "../../index.ts";
import { ScreenWidthProvider } from "../primitives/index.tsx";
import {
  Button,
  makeDispatcher,
  makeScreen,
  orderEntity,
  type TestValues,
} from "./_render-edit-helpers.tsx";
import {
  act,
  fireEvent,
  type MockWriteHandler,
  render,
  screen,
  waitFor,
  within,
} from "./test-utils.tsx";

type Layout = EntityEditScreenDefinition["layout"];
type ScreenWidth = ComponentProps<typeof ScreenWidthProvider>["width"];
type MountOptions = {
  write?: MockWriteHandler;
  extensions?: ComponentProps<typeof ExtensionSectionsProvider>["value"];
  width?: ScreenWidth;
};

const blank = { title: "", count: 0, isUrgent: false };

function editView(
  props: Partial<ComponentProps<typeof RenderEdit<TestValues>>> = {},
  { write, extensions = {}, width }: MountOptions = {},
): ReactElement {
  return (
    <ScreenWidthProvider width={width}>
      <DispatcherProvider dispatcher={makeDispatcher(write)}>
        <ExtensionSectionsProvider value={extensions}>
          <RenderEdit<TestValues>
            screen={makeScreen()}
            entity={orderEntity}
            featureName="orders"
            initial={blank}
            writeCommand="order:create"
            {...props}
          />
        </ExtensionSectionsProvider>
      </DispatcherProvider>
    </ScreenWidthProvider>
  );
}

const mount = (...args: Parameters<typeof editView>) => render(editView(...args));

const editScreen = (
  layout: Layout,
  rest: Partial<EntityEditScreenDefinition> = {},
): EntityEditScreenDefinition => ({
  id: "orders:screen:order-edit",
  type: "entityEdit",
  entity: "order",
  layout,
  ...rest,
});

const entityWith = (fields: Record<string, unknown>) => ({ fields }) as unknown as EntityDefinition;

const emailProps = {
  entity: entityWith({ email: { type: "text", required: true } }),
  initial: { email: "" } as never,
};

// A tabs layout with its one section, the way the only real caller renders it.
const tabbed = (section: Layout["sections"][number], rest = {}) => ({
  ...emailProps,
  screen: editScreen({ mode: "tabs", sections: [section] }, rest),
  hideSectionTitles: true,
});

const extensionSection = (title: string, component: string) => ({
  kind: "extension" as const,
  title,
  component: { react: { __component: component } },
});

const okWrite = (id = "1") =>
  mock<MockWriteHandler>(async () => ({ isSuccess: true, data: { id } }));

// The first write is rejected, every later one succeeds.
function failingOnce(code: string, httpStatus: number, i18nKey: string, message: string) {
  const write = okWrite();
  write.mockImplementationOnce(async () => ({
    isSuccess: false,
    error: { code, httpStatus, i18nKey, message },
  }));
  return write;
}

// An update form of the stored record order-99.
const storedOrder = {
  entityId: "order-99",
  writeCommand: "order:update",
  initial: { title: "Existing", count: 0, isUrgent: false },
};

const payloadsOf = (write: MockWriteHandler) =>
  (write as unknown as { mock: { calls: [string, Record<string, unknown>][] } }).mock.calls.map(
    (call) => call[1],
  );

const fieldInput = (field: string) =>
  screen.getByTestId(`field-${field}`).querySelector("input") as HTMLInputElement;

const typeInto = (field: string, value: string) =>
  fireEvent.change(fieldInput(field), { target: { value } });

const toggleUrgent = () =>
  fireEvent.click(
    screen.getByTestId("field-isUrgent").querySelector('[role="switch"]') as HTMLElement,
  );

// `act` flushes the state updates React makes after the submit promise resolves.
async function flush(interaction: () => void): Promise<void> {
  await act(async () => {
    interaction();
    await Promise.resolve();
  });
}

const submitForm = () => flush(() => fireEvent.submit(screen.getByTestId("render-edit-form")));
const clickAndFlush = (testId: string) => flush(() => fireEvent.click(screen.getByTestId(testId)));
const saveButton = () => screen.getByTestId("render-edit-submit") as HTMLButtonElement;
const formShell = () => screen.getByTestId("render-edit-form").firstElementChild;

const MyCustomFieldsForm = ({ entityName, entityId }: ExtensionSectionProps) => (
  <div data-testid="my-custom-fields-form">
    {entityName}:{entityId ?? "(create)"}
  </div>
);

describe("RenderEdit", () => {
  test("renders a field per visible section entry with its resolved label", () => {
    mount();

    // Visible: title, count, isUrgent. notes hidden because isUrgent=false.
    screen.getByTestId("field-title");
    screen.getByTestId("field-count");
    screen.getByTestId("field-isUrgent");
    expect(screen.queryByTestId("field-notes")).toBeNull();
  });

  // submitStyle "danger" of an actionForm marks a destructive handler (terminate, revoke).
  test("submitVariant='danger' renders the destructive submit button; default stays primary", () => {
    const { rerender } = mount({ submitVariant: "danger" });
    expect(saveButton().getAttribute("data-variant")).toBe("destructive");

    rerender(editView());
    expect(saveButton().getAttribute("data-variant")).toBe("default");
  });

  // A hidden field must not leave an empty grid cell behind.
  test("a hidden field claims no grid cell; toggling visibility adds/removes exactly one cell", () => {
    mount();

    const grid = screen.getByTestId("section-Basics").querySelector(".grid");
    expect(grid).toBeTruthy();
    // notes is hidden (isUrgent=false): title, count, isUrgent → 3 cells.
    expect(grid?.children.length).toBe(3);

    toggleUrgent();

    // notes becomes visible → 4 cells, no leftover empty cell from before.
    expect(grid?.children.length).toBe(4);
  });

  test("section.description renders as the section subtitle; field.icon renders a prefix icon", () => {
    mount({
      screen: editScreen({
        sections: [
          {
            title: "Contact",
            description: "How we'll reach you.",
            columns: 1,
            fields: [{ field: "email", icon: "mail" }],
          },
        ],
      }),
      ...emailProps,
    });

    expect(screen.getByTestId("section-Contact-subtitle").textContent).toBe("How we'll reach you.");
    const fieldEl = screen.getByTestId("field-email");
    expect(fieldEl.querySelector("svg[aria-hidden='true']")).not.toBeNull();
    expect(fieldEl.querySelector("input")?.className).toContain("pl-8");
  });

  // hideSectionTitles blanks each section's own title because the active tab names it; the
  // head card already carries screen.description, so it must not render again here.
  test("tabs layout (hideSectionTitles) keeps the section title hidden and drops the screen's own subtitle", () => {
    const section = { id: "contact", title: "Contact", fields: [{ field: "email" }] };
    mount(tabbed(section, { description: "Everything about this order in one place." }));

    expect(screen.queryByTestId("render-edit-form-title")).toBeNull();
    expect(screen.queryByTestId("section-Contact-title")).toBeNull();
    expect(screen.queryByTestId("render-edit-form-subtitle")).toBeNull();
    // The section has no actions, so its Card renders with no header row at all.
    const card = screen.getByTestId("section-Contact");
    expect(card.querySelector("h3")).toBeNull();
    expect(card.textContent).not.toContain("Contact");
  });

  // `groups` only render in the tabs branch (hideSectionTitles).
  test("a section with two groups renders two titled cards in tabs mode, each with its own fields", () => {
    const groups = [
      { title: "Contact", fields: [{ field: "email" }] },
      { title: "Billing", fields: [{ field: "plan" }] },
    ];
    mount({
      ...tabbed({ id: "overview", title: "Overview", groups }),
      entity: entityWith({ email: { type: "text", required: true }, plan: { type: "text" } }),
      initial: { email: "", plan: "" } as never,
    });

    const contactCard = screen.getByTestId("section-Overview-group-0");
    const billingCard = screen.getByTestId("section-Overview-group-1");
    expect(contactCard.querySelector("h3")?.textContent).toBe("Contact");
    expect(billingCard.querySelector("h3")?.textContent).toBe("Billing");
    within(contactCard).getByTestId("field-email");
    within(billingCard).getByTestId("field-plan");
    expect(within(contactCard).queryByTestId("field-plan")).toBeNull();

    // Default columns per group is 2 (--grid-cols CSS var), unless overridden.
    const contactGrid = contactCard.querySelector(".grid") as HTMLElement | null;
    expect(contactGrid?.style.getPropertyValue("--grid-cols")).toBe("repeat(2, minmax(0, 1fr))");
  });

  test("a tabs-mode section without groups renders a single card", () => {
    mount(tabbed({ id: "overview", title: "Overview", fields: [{ field: "email" }] }));

    screen.getByTestId("section-Overview");
    expect(screen.queryByTestId("section-Overview-group-0")).toBeNull();
    within(screen.getByTestId("section-Overview")).getByTestId("field-email");
  });

  // The `case "locatedTimestamp"` was once missing, so the field fell through to plain text.
  test("locatedTimestamp field renders the located picker (date + time + zone), not plain text", () => {
    const pickup = {
      at: "2026-04-03T10:00:00",
      tz: "Europe/Lisbon",
      utc: "2026-04-03T09:00:00Z",
    };
    mount({
      screen: editScreen({ sections: [{ title: "When", columns: 1, fields: ["pickup"] }] }),
      entity: entityWith({ pickup: { type: "locatedTimestamp", required: true } }),
      initial: { pickup } as never,
    });

    const fieldEl = screen.getByTestId("field-pickup");
    const timeInput = fieldEl.querySelector<HTMLInputElement>('input[type="time"]');
    expect(timeInput).toBeTruthy();
    expect(timeInput?.value).toBe("10:00");
    expect(fieldEl.textContent ?? "").toMatch(/lokal|local/i);
  });

  test("typing in an input updates the form snapshot (controller + view-model round-trip)", () => {
    mount();

    expect(fieldInput("title")).toBeTruthy();
    typeInto("title", "Acme");
    expect(fieldInput("title").value).toBe("Acme");
  });

  test("toggling isUrgent reveals the notes field (conditional predicate re-evaluates)", () => {
    mount();

    expect(screen.queryByTestId("field-notes")).toBeNull();
    toggleUrgent();
    expect(screen.queryByTestId("field-notes")).toBeTruthy();
  });

  test("a group-only field hidden by its visible condition does not block submit on its schema rule", async () => {
    const write = okWrite("42");
    const fields = [
      "title",
      "isUrgent",
      { field: "notes", visible: { field: "isUrgent", eq: true } },
    ];
    mount(
      {
        screen: editScreen({ sections: [{ groups: [{ title: "Details", fields }] }] }),
        initial: { title: "Order", count: 0, isUrgent: false },
        schema: z.object({ title: z.string(), notes: z.string().min(1) }),
      },
      { write },
    );

    expect(screen.queryByTestId("field-notes")).toBeNull();
    typeInto("title", "Changed");
    await submitForm();
    expect(write).toHaveBeenCalledTimes(1);
  });

  test("submit fires dispatcher.write with the current values; onSubmit receives the result", async () => {
    const write = okWrite("42");
    const seenResults: SubmitResult<unknown>[] = [];
    mount({ onSubmit: (result) => seenResults.push(result) }, { write });

    typeInto("title", "Hello");
    await submitForm();

    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith("order:create", expect.anything(), expect.anything());
    expect(seenResults).toHaveLength(1);
    expect(seenResults[0]?.isSuccess).toBe(true);
  });

  test("a field with submit:false is rendered and validated but not in the written payload", async () => {
    const write = okWrite();
    mount(
      {
        screen: editScreen({
          sections: [{ fields: ["title", { field: "notes", submit: false }] }],
        }),
        initial: { title: "", notes: "display only" },
      },
      { write },
    );

    screen.getByTestId("field-notes");
    typeInto("title", "Hello");
    await submitForm();

    expect(write).toHaveBeenCalledTimes(1);
    const payload = payloadsOf(write)[0];
    expect(payload?.["title"]).toBe("Hello");
    expect(payload).not.toHaveProperty("notes");
  });

  describe("writeExcludedFields", () => {
    const excludedScreen = editScreen(
      { sections: [{ fields: ["title", "notes"] }] },
      { writeExcludedFields: { create: ["notes"], update: ["notes"] } },
    );

    async function submitWith(entityId: string | undefined, initial: TestValues) {
      const write = okWrite();
      mount(
        {
          screen: excludedScreen,
          initial,
          writeCommand: "order:write",
          ...(entityId !== undefined && { entityId }),
        },
        { write },
      );
      typeInto("title", "Changed");
      await submitForm();
      expect(write).toHaveBeenCalledTimes(1);
      return payloadsOf(write)[0];
    }

    test("create hides the excluded field and never submits its seeded value", async () => {
      const payload = await submitWith(undefined, { title: "", notes: "seeded default" });
      expect(screen.queryByTestId("field-notes")).toBeNull();
      expect(payload?.["title"]).toBe("Changed");
      expect(payload).not.toHaveProperty("notes");
    });

    test("update shows the excluded field read-only and omits its unchanged value from the payload", async () => {
      const payload = await submitWith("42", { title: "Old", notes: "stored value" });
      const notesInput = fieldInput("notes");
      expect(notesInput.value).toBe("stored value");
      expect(notesInput.disabled || notesInput.readOnly).toBe(true);
      expect(payload?.["title"]).toBe("Changed");
      expect(payload).not.toHaveProperty("notes");
    });

    test("create does not block on a required field it hides, and never submits it", async () => {
      const requiredEntity = entityWith({
        title: { type: "text", required: true },
        slug: { type: "text", required: true },
      });
      const requiredScreen = editScreen(
        { sections: [{ fields: ["title", "slug"] }] },
        { writeExcludedFields: { create: ["slug"] } },
      );
      const write = okWrite();
      mount(
        {
          screen: requiredScreen,
          entity: requiredEntity,
          initial: { title: "", slug: "" },
          schema: buildFormSchema(requiredEntity, requiredScreen, "create"),
          writeCommand: "order:write",
        },
        { write },
      );
      expect(screen.queryByTestId("field-slug")).toBeNull();
      typeInto("title", "Hello");
      expect(saveButton().disabled).toBe(false);
      await clickAndFlush("render-edit-submit");
      expect(write).toHaveBeenCalledTimes(1);
      const payload = payloadsOf(write)[0];
      expect(payload?.["title"]).toBe("Hello");
      expect(payload).not.toHaveProperty("slug");
    });
  });

  const titleOnly = editScreen({ sections: [{ fields: ["title"] }] });
  const footerActions = [{ id: "mark-urgent", label: "Mark urgent", patch: { isUrgent: true } }];
  const mountFooter = (props: Parameters<typeof mount>[0], write: MockWriteHandler) =>
    mount({ screen: titleOnly, footerActions, ...props }, { write });
  const markUrgent = () => clickAndFlush("render-edit-footer-action-mark-urgent");

  test("a footer action applies its patch to the values, then submits them", async () => {
    const write = okWrite();
    mountFooter({ initial: { title: "" } }, write);

    typeInto("title", "Hello");
    expect(write).toHaveBeenCalledTimes(0);
    await markUrgent();

    expect(write).toHaveBeenCalledTimes(1);
    const payload = payloadsOf(write)[0];
    expect(payload?.["title"]).toBe("Hello");
    expect(payload?.["isUrgent"]).toBe(true);
  });

  test("a footer action repeated after a version_conflict sends its patch again", async () => {
    const write = failingOnce("version_conflict", 409, "errors.versionConflict", "stale");
    const reload = { adoptServerChanges: true, onReload: async () => {} };
    mountFooter({ initial: { title: "Hello" }, writeCommand: "order:update", ...reload }, write);

    await markUrgent();
    await waitFor(() => expect(write).toHaveBeenCalledTimes(2));

    expect(payloadsOf(write).map((payload) => payload["isUrgent"])).toEqual([true, true]);
  });

  test("a failed footer action leaves its patch out of the form, so the next Save does not send it", async () => {
    const write = failingOnce("internal_error", 500, "errors.internal", "boom");
    mountFooter({ initial: { title: "", isUrgent: false } }, write);

    typeInto("title", "Hello");
    await markUrgent();
    await clickAndFlush("render-edit-submit");

    const payloads = payloadsOf(write);
    expect(payloads).toHaveLength(2);
    expect(payloads[0]).toMatchObject({ title: "Hello", isUrgent: true });
    expect(payloads[1]).toMatchObject({ title: "Hello", isUrgent: false });
  });

  test("a saved footer action keeps its patch in the form, so the next Save does not undo it", async () => {
    const write = okWrite();
    const stored = { entityId: "1", initial: { title: "Hello", isUrgent: false } };
    mountFooter({ ...stored, writeCommand: "order:update" }, write);

    await markUrgent();
    typeInto("title", "Hello again");
    await clickAndFlush("render-edit-submit");

    const payloads = payloadsOf(write);
    expect(payloads).toHaveLength(2);
    expect(payloads[0]).toMatchObject({ isUrgent: true });
    expect(payloads[1]).toMatchObject({ title: "Hello again", isUrgent: true });
  });

  type ShellCase = [string, Layout["width"], ScreenWidth, string, string];

  test.each<ShellCase>([
    [
      "layout.width defaults the form shell to max-w-4xl when unset",
      undefined,
      undefined,
      "max-w-4xl",
      "max-w-3xl",
    ],
    [
      "layout.width: '3xl' narrows the form shell when set",
      "3xl",
      undefined,
      "max-w-3xl",
      "max-w-full",
    ],
    [
      "ScreenWidthProvider width='full' widens the form shell when layout.width is unset",
      undefined,
      "full",
      "max-w-full",
      "max-w-4xl",
    ],
    [
      "layout.width: '3xl' overrides ScreenWidthProvider width='full'",
      "3xl",
      "full",
      "max-w-3xl",
      "max-w-full",
    ],
  ])("%s", (_name, layoutWidth, screenWidth, expected, excluded) => {
    const base = makeScreen();
    const layout = { ...base.layout, ...(layoutWidth !== undefined && { width: layoutWidth }) };
    mount({ screen: { ...base, layout } }, { width: screenWidth });

    expect(formShell()?.className).toContain(expected);
    expect(formShell()?.className).not.toContain(excluded);
  });

  test.each<[string, ScreenWidth, string, string]>([
    [
      "ScreenWidthProvider width='full' widens the screen-form column of a default entityEdit",
      "full",
      "max-w-full",
      "max-w-[640px]",
    ],
    [
      "a screen-form column without screenWidth keeps the 640px default",
      undefined,
      "max-w-[640px]",
      "max-w-full",
    ],
  ])("%s", (_name, width, expected, excluded) => {
    mount({ fillScreenHeight: true }, { width });
    const column = screen
      .getByTestId("render-edit-form-scroll")
      .querySelector<HTMLElement>(".max-w-full, .max-w-\\[640px\\]");

    expect(column?.className).toContain(expected);
    expect(column?.className).not.toContain(excluded);
  });

  test("Cancel button renders with the same hover-class family as a secondary button, not the link look", () => {
    render(
      <>
        <Button testId="secondary-reference" variant="secondary">
          Reference
        </Button>
        {editView({ onCancel: () => {} })}
      </>,
    );

    const reference = screen.getByTestId("secondary-reference");
    const cancel = screen.getByTestId("render-edit-cancel");
    const referenceHoverClass = reference.className
      .split(" ")
      .find((token) => token.startsWith("hover:"));

    expect(referenceHoverClass).toBeDefined();
    expect(cancel.className).toContain(referenceHoverClass as string);
    expect(cancel.className).not.toContain("h-auto");
    expect(cancel.className).not.toContain("px-0");
  });

  test("title resolved from i18n key `screen:<id>.title` with screenId as fallback", () => {
    mount();
    // No bundle for screen:*.title → i18n returns the key, so RenderEdit shows the screenId
    // instead of a hardcoded "Untitled".
    const formTitle = screen.getByTestId("render-edit-form-title");
    expect(formTitle.textContent).toContain("orders:screen:order-edit");
  });

  const basics = { title: "Basics", columns: 2, fields: [{ field: "title", span: 2 }] };

  // The update form omits `id` from the values (not a declared field) and passes the route ID
  // as the entityId prop; without it the section would wrongly use create mode while editing.
  test.each<[string, TestValues, { entityId?: string }, string]>([
    [
      "extension section renders the registered Component with entityName + entityId",
      { ...blank, id: "row-42" } as TestValues,
      {},
      "order:row-42",
    ],
    [
      "extension section uses the entityId prop when id is absent from form values",
      { title: "Existing", count: 0, isUrgent: false },
      { entityId: "order-99" },
      "order:order-99",
    ],
  ])("%s", (_name, initial, idProps, expected) => {
    mount(
      {
        screen: editScreen({
          sections: [basics, extensionSection("Custom Fields", "MyCustomFieldsForm")],
        }),
        initial,
        writeCommand: "order:update",
        ...idProps,
      },
      { extensions: { MyCustomFieldsForm } },
    );

    screen.getByTestId("section-extension-Custom Fields");
    expect(screen.getByTestId("my-custom-fields-form").textContent).toBe(expected);
  });

  test("extension section without registered component shows the placeholder banner", () => {
    mount({
      screen: editScreen({
        sections: [basics, extensionSection("Custom Fields", "UnregisteredComp")],
      }),
    });

    const placeholder = screen.getByTestId("section-extension-placeholder-Custom Fields");
    expect(placeholder.textContent).toContain("UnregisteredComp");
  });

  // Same controller functions as RenderEditControls, handed to the extension section.
  test("extension section sees current form values and its patch(...) lands in the form + outer onChange", () => {
    // biome-ignore lint/correctness/noComponentHookFactories: closes over the test-local lastValidateResult; defined once per test run, never during a render
    const VinDecodeSection = ({
      values,
      patch,
      validate,
    }: {
      values?: Readonly<Record<string, unknown>>;
      patch?: (partial: Readonly<Record<string, unknown>>) => void;
      validate?: () => boolean;
    }) => (
      <div data-testid="vin-decode-section">
        <span data-testid="vin-decode-sees-title">{String(values?.["title"])}</span>
        <button type="button" onClick={() => patch?.({ notes: "decoded-from-vin" })}>
          Decode
        </button>
        <button
          type="button"
          data-testid="vin-decode-validate"
          onClick={() => {
            lastValidateResult = validate?.() ?? true;
          }}
        >
          Validate
        </button>
      </div>
    );
    const seen: RenderEditChangeState<TestValues>[] = [];
    let lastValidateResult = true;
    const write = okWrite();
    mount(
      {
        screen: editScreen({
          sections: [
            { ...basics, fields: [...basics.fields, "notes"] },
            extensionSection("VIN Decode", "VinDecodeSection"),
          ],
        }),
        schema: z.object({
          title: z.string().min(1),
          count: z.number().optional(),
          isUrgent: z.boolean().optional(),
        }),
        onChange: (state) => seen.push(state),
      },
      { write, extensions: { VinDecodeSection } },
    );

    act(() => {
      fireEvent.click(screen.getByTestId("vin-decode-validate"));
    });
    expect(lastValidateResult).toBe(false);
    expect(write).not.toHaveBeenCalled();
    screen.getByTestId("field-title-errors");

    typeInto("title", "Acme");
    expect(screen.getByTestId("vin-decode-sees-title").textContent).toBe("Acme");

    act(() => {
      fireEvent.click(screen.getByText("Decode"));
    });

    expect(fieldInput("notes").value).toBe("decoded-from-vin");
    expect(seen.at(-1)?.values.notes).toBe("decoded-from-vin");
  });
});

describe("RenderEdit server validation errors (single-section)", () => {
  test.each([
    {
      name: "issue path matches a rendered field — field shows the error, no banner",
      issue: { path: "title", code: "too_small", i18nKey: "kumiko.errors.required" },
      shown: "field-title-errors",
      absent: "render-edit-form-error",
    },
    {
      name: "issue path matches no rendered field — banner shows",
      issue: { path: "version", code: "custom", i18nKey: "kumiko.errors.stale" },
      shown: "render-edit-form-error",
      absent: "field-title-errors",
    },
  ])("$name", async ({ issue, shown, absent }) => {
    const write = mock<MockWriteHandler>(
      async () =>
        ({
          isSuccess: false,
          error: {
            code: "validation_failed",
            httpStatus: 422,
            i18nKey: "kumiko.errors.validation",
            message: "Validation failed",
            details: { fields: [issue] },
          },
        }) as never,
    );
    mount({ initial: { title: "Acme", count: 0, isUrgent: false } }, { write });

    // Save stays disabled on an unchanged form.
    typeInto("title", "Acme Corp");
    await clickAndFlush("render-edit-submit");

    screen.getByTestId(shown);
    expect(screen.queryByTestId(absent)).toBeNull();
  });
});

describe("RenderEdit — composed extension save", () => {
  test("Section-dirty enables the main save; CF-only save calls the handler without a main write", async () => {
    const submitSpy = mock((_: ExtensionSubmitContext) => {});
    const writeSpy = okWrite("order-99");
    // biome-ignore lint/correctness/noComponentHookFactories: closes over the test-local submitSpy; defined once per test run, never during a render
    const ComposedCF = (_: ExtensionSectionProps) => {
      const [touched, setTouched] = useState(false);
      useExtensionFormSubmit({
        dirty: touched,
        onSubmit: async (ctx) => {
          submitSpy(ctx);
          return { isSuccess: true as const };
        },
      });
      return (
        <button type="button" data-testid="composed-touch" onClick={() => setTouched(true)}>
          touch
        </button>
      );
    };
    mount(
      {
        screen: editScreen({
          sections: [
            { title: "Basics", columns: 2, fields: [{ field: "title", span: 2 }] },
            { ...extensionSection("Custom Fields", "ComposedCF"), contributesToFormSubmit: true },
          ],
        }),
        ...storedOrder,
      },
      { write: writeSpy, extensions: { ComposedCF } },
    );

    // The main form is unchanged and the section is not dirty, so Save is disabled.
    expect(saveButton().disabled).toBe(true);

    act(() => {
      fireEvent.click(screen.getByTestId("composed-touch"));
    });
    expect(saveButton().disabled).toBe(false);

    // The section handler receives entityId; the unchanged main form writes nothing.
    await clickAndFlush("render-edit-submit");
    expect(submitSpy).toHaveBeenCalledWith({ entityId: "order-99", saveNow: false });
    expect(writeSpy).not.toHaveBeenCalled();
  });
});

function SelfSavingSection(_: ExtensionSectionProps): ReactNode {
  const composed = useExtensionFormSubmit({
    dirty: false,
    onSubmit: async () => ({ isSuccess: true as const }),
  });
  return <span data-testid="self-saving-composed">{String(composed)}</span>;
}

describe("RenderEdit — a self-saving extension without a host Save", () => {
  test("in view mode the section keeps its own save, since the host shows none", () => {
    mount(
      {
        screen: editScreen({
          sections: [
            { title: "Basics", fields: ["title"] },
            extensionSection("Notes", "SelfSavingSection"),
          ],
        }),
        ...storedOrder,
        viewMode: true,
      },
      { extensions: { SelfSavingSection } },
    );

    expect(screen.getByTestId("self-saving-composed").textContent).toBe("false");
    expect(screen.queryByTestId("render-edit-submit")).toBeNull();
  });
});
