import { describe, expect, test } from "bun:test";
import type {
  EditWriteFormSection,
  EntityDefinition,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { fireEvent, render, screen as rtlScreen, waitFor } from "@testing-library/react";
import type { ComponentType, ReactNode } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { createRouteMemoryStore, RouteMemoryScope } from "../../context/route-memory-context.tsx";
import {
  computeEditViewModel,
  type Dispatcher,
  type EditWriteFormSectionViewModel,
} from "../../headless/index.ts";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import { InsideDrawerProvider } from "../../inside-drawer.ts";
import {
  type BannerProps,
  type ButtonProps,
  type CardProps,
  type CorePrimitives,
  type InputProps,
  PrimitivesProvider,
  type SectionProps,
} from "../../primitives.tsx";
import {
  createMockDispatcher,
  createStubPrimitives,
  type MockWriteHandler,
} from "../../testing.ts";
import { WriteFormSection } from "../write-form-section.tsx";

const passChildren = ({ children }: { readonly children?: ReactNode }): ReactNode => children;
const noop = () => {};

const testFillContainer: CorePrimitives["FillContainer"] = ({ children, dataAttributes }) => (
  <div {...dataAttributes}>{children}</div>
);

const testButton: ComponentType<ButtonProps> = ({ children, onClick, testId, disabled, icon }) => (
  <button type="button" data-testid={testId} data-icon={icon} onClick={onClick} disabled={disabled}>
    {children}
  </button>
);

const testInput: ComponentType<InputProps> = (props) =>
  props.kind === "text" ? (
    <input
      aria-label={props.name}
      data-testid={`input-${props.name}`}
      value={props.value}
      onChange={(e) => props.onChange(e.target.value)}
    />
  ) : null;

const testBanner: ComponentType<BannerProps> = ({ children, testId }) => (
  <div data-testid={testId}>{children}</div>
);

// Mirrors DefaultSection's real actions slot closely enough to let tests
// assert caller actions land in the title row, apart from the body.
// Also renders subtitle into the DOM (like DefaultSection's own subtitle
// slot) so description-passthrough tests prove real render output, not just
// a captured prop.
const testSection: ComponentType<SectionProps> = ({ testId, subtitle, children, actions }) => (
  <div data-testid={testId}>
    {subtitle !== undefined && (
      <p data-testid={testId !== undefined ? `${testId}-subtitle` : undefined}>{subtitle}</p>
    )}
    <div data-testid={testId !== undefined ? `${testId}-body` : undefined}>{children}</div>
    {actions !== undefined && (
      <div data-testid={testId !== undefined ? `${testId}-actions` : undefined}>{actions}</div>
    )}
  </div>
);

// Mirrors DefaultCard's slots (title/subtitle/headerActions/footer) closely enough
// to distinguish "framed via Card" from "framed via Section" in tests —
// tabs mode (hideTitle) uses Card because Section flattens inside this
// component's host Form.
const testCard: ComponentType<CardProps> = ({ testId, slots, children }) => (
  <div data-testid={testId}>
    {slots?.title !== undefined && (
      <h3 data-testid={testId !== undefined ? `${testId}-title` : undefined}>{slots.title}</h3>
    )}
    {slots?.subtitle !== undefined && (
      <p data-testid={testId !== undefined ? `${testId}-subtitle` : undefined}>{slots.subtitle}</p>
    )}
    <div data-testid={testId !== undefined ? `${testId}-body` : undefined}>{children}</div>
    {slots?.headerActions !== undefined && (
      <div data-testid={testId !== undefined ? `${testId}-actions` : undefined}>
        {slots.headerActions}
      </div>
    )}
    {slots?.footer !== undefined && <div>{slots.footer}</div>}
  </div>
);

function testPrimitives(): CorePrimitives {
  return createStubPrimitives({
    Button: testButton,
    Banner: testBanner,
    Field: passChildren,
    Input: testInput,
    Section: testSection,
    Card: testCard,
    Grid: passChildren,
    GridCell: passChildren,
    FillContainer: testFillContainer,
  });
}

function stubDispatcher(writeImpl?: MockWriteHandler): {
  dispatcher: Dispatcher;
  writes: Array<{ type: string; payload: unknown }>;
} {
  const writes: Array<{ type: string; payload: unknown }> = [];
  const dispatcher: Dispatcher = createMockDispatcher({
    write: async (type, payload) => {
      writes.push({ type, payload });
      if (writeImpl) return writeImpl(type, payload);
      return { isSuccess: true, data: { id: "n1" } };
    },
    query: async () => ({ isSuccess: true, data: {} }),
    batch: async () => ({ isSuccess: true, results: [] }),
  });
  return { dispatcher, writes };
}

const noteSection: EditWriteFormSectionViewModel = {
  kind: "writeForm",
  title: "Add note",
  columns: 1,
  handler: "orders:write:add-note",
  fields: [
    {
      field: "note",
      label: "Note",
      type: "text",
      value: "",
      visible: true,
      readOnly: false,
      required: true,
    },
  ],
};

function renderWriteForm(
  section: EditWriteFormSectionViewModel,
  dispatcher: Dispatcher,
  onSubmitted: () => void,
) {
  return render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "en-US" })}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <DispatcherProvider dispatcher={dispatcher}>
        <PrimitivesProvider value={testPrimitives()}>
          <WriteFormSection section={section} featureName="orders" onSubmitted={onSubmitted} />
        </PrimitivesProvider>
      </DispatcherProvider>
    </LocaleProvider>,
  );
}

describe("WriteFormSection", () => {
  test("submit button renders in the body after the fields; caller actions stay in the title row", () => {
    const { dispatcher } = stubDispatcher();
    render(
      <LocaleProvider
        resolver={createStaticLocaleResolver({ locale: "en-US" })}
        fallbackBundles={[kumikoDefaultTranslations]}
      >
        <DispatcherProvider dispatcher={dispatcher}>
          <PrimitivesProvider value={testPrimitives()}>
            <WriteFormSection
              section={noteSection}
              featureName="orders"
              onSubmitted={noop}
              actions={<button type="button" data-testid="caller-action" />}
            />
          </PrimitivesProvider>
        </DispatcherProvider>
      </LocaleProvider>,
    );

    const actions = rtlScreen.getByTestId("write-form-Add note-actions");
    const body = rtlScreen.getByTestId("write-form-Add note-body");
    const button = rtlScreen.getByTestId("write-form-section-submit");
    const field = rtlScreen.getByTestId("input-note");

    expect(body.contains(button)).toBe(true);
    expect(actions.contains(button)).toBe(false);
    expect(actions.contains(rtlScreen.getByTestId("caller-action"))).toBe(true);
    expect(field.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(button.dataset["icon"]).toBeUndefined();
  });

  test("untitled sections get distinct testIds keyed by their write handler", () => {
    const { dispatcher } = stubDispatcher();
    const { title: _title, ...untitled } = noteSection;
    renderWriteForm({ ...untitled, handler: "orders:write:first" }, dispatcher, noop);
    renderWriteForm({ ...untitled, handler: "orders:write:second" }, dispatcher, noop);

    rtlScreen.getByTestId("write-form-orders:write:first");
    rtlScreen.getByTestId("write-form-orders:write:second");
  });

  test("submit dispatches through the section's configured write handler with the entered values", async () => {
    const { dispatcher, writes } = stubDispatcher();
    let submittedCount = 0;
    renderWriteForm(noteSection, dispatcher, () => {
      submittedCount += 1;
    });

    fireEvent.change(rtlScreen.getByLabelText("note"), { target: { value: "Called back" } });
    fireEvent.click(rtlScreen.getByTestId("write-form-section-submit"));

    await waitFor(() => expect(submittedCount).toBe(1));
    expect(writes).toEqual([{ type: "orders:write:add-note", payload: { note: "Called back" } }]);
  });

  test("a failed write surfaces the error banner and does not call onSubmitted", async () => {
    const { dispatcher } = stubDispatcher(async () => ({
      isSuccess: false,
      error: { code: "conflict", httpStatus: 409, i18nKey: "errors.conflict", message: "conflict" },
    }));
    let submittedCount = 0;
    renderWriteForm(noteSection, dispatcher, () => {
      submittedCount += 1;
    });

    fireEvent.change(rtlScreen.getByLabelText("note"), { target: { value: "x" } });
    fireEvent.click(rtlScreen.getByTestId("write-form-section-submit"));

    await waitFor(() => rtlScreen.getByTestId("write-form-section-error"));
    expect(submittedCount).toBe(0);
  });

  test("a server issue on a rendered field shows inline only, no banner", async () => {
    const { dispatcher, writes } = stubDispatcher(async () => ({
      isSuccess: false,
      error: {
        code: "validation_failed",
        httpStatus: 400,
        i18nKey: "errors.validation",
        message: "invalid",
        details: {
          fields: [
            { path: "note", code: "too_long", i18nKey: "errors.too_long", message: "too long" },
          ],
        },
      },
    }));
    renderWriteForm(noteSection, dispatcher, noop);

    fireEvent.change(rtlScreen.getByLabelText("note"), { target: { value: "x" } });
    fireEvent.click(rtlScreen.getByTestId("write-form-section-submit"));

    await waitFor(() => expect(writes.length).toBe(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(rtlScreen.queryByTestId("write-form-section-error")).toBeNull();
  });

  test("a server issue no rendered field can show (version) keeps the error banner", async () => {
    const { dispatcher } = stubDispatcher(async () => ({
      isSuccess: false,
      error: {
        code: "validation_failed",
        httpStatus: 400,
        i18nKey: "errors.validation",
        message: "invalid",
        details: {
          fields: [{ path: "version", code: "stale", i18nKey: "errors.stale", message: "stale" }],
        },
      },
    }));
    renderWriteForm(noteSection, dispatcher, noop);

    fireEvent.change(rtlScreen.getByLabelText("note"), { target: { value: "x" } });
    fireEvent.click(rtlScreen.getByTestId("write-form-section-submit"));

    await waitFor(() => rtlScreen.getByTestId("write-form-section-error"));
  });

  test("typing into a field dismisses the error banner", async () => {
    const { dispatcher } = stubDispatcher(async () => ({
      isSuccess: false,
      error: { code: "conflict", httpStatus: 409, i18nKey: "errors.conflict", message: "conflict" },
    }));
    renderWriteForm(noteSection, dispatcher, noop);

    fireEvent.change(rtlScreen.getByLabelText("note"), { target: { value: "x" } });
    fireEvent.click(rtlScreen.getByTestId("write-form-section-submit"));
    await waitFor(() => rtlScreen.getByTestId("write-form-section-error"));

    fireEvent.change(rtlScreen.getByLabelText("note"), { target: { value: "xy" } });

    await waitFor(() => expect(rtlScreen.queryByTestId("write-form-section-error")).toBeNull());
  });

  test("submit is blocked by schema validation when a required field is left empty", async () => {
    const { dispatcher, writes } = stubDispatcher();
    renderWriteForm(noteSection, dispatcher, () => {
      throw new Error("must not submit while required field is empty");
    });

    fireEvent.click(rtlScreen.getByTestId("write-form-section-submit"));

    await waitFor(() => expect(writes).toHaveLength(0));
  });

  // Pins the only route a writeForm section has to thread the host record's
  // id into its payload (see EditWriteFormSection.handler's doc): a
  // visible:false field never renders an input, but its resolved value still
  // seeds `initial` and so rides along in the submit payload untouched.
  test("a visible:false field's prefilled value rides along in the submit payload", async () => {
    const sectionWithHiddenId: EditWriteFormSectionViewModel = {
      ...noteSection,
      fields: [
        {
          field: "orderId",
          label: "Order",
          type: "text",
          value: "order-42",
          visible: false,
          readOnly: false,
          required: false,
        },
        ...noteSection.fields,
      ],
    };
    const { dispatcher, writes } = stubDispatcher();
    renderWriteForm(sectionWithHiddenId, dispatcher, noop);

    expect(rtlScreen.queryByTestId("input-orderId")).toBeNull();

    fireEvent.change(rtlScreen.getByLabelText("note"), { target: { value: "hi" } });
    fireEvent.click(rtlScreen.getByTestId("write-form-section-submit"));

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]?.payload).toEqual({ orderId: "order-42", note: "hi" });
  });
});

// Tabs mode (hideTitle) frames through Card instead of Section — Section
// flattens to a borderless divider inside the host RenderEdit's own Form,
// which would otherwise leave the submit button with no card chrome.
describe("WriteFormSection — tabs mode (hideTitle)", () => {
  test("renders via Card, no title text, submit button lands in the body after the fields", () => {
    const { dispatcher } = stubDispatcher();
    render(
      <LocaleProvider
        resolver={createStaticLocaleResolver({ locale: "en-US" })}
        fallbackBundles={[kumikoDefaultTranslations]}
      >
        <DispatcherProvider dispatcher={dispatcher}>
          <PrimitivesProvider value={testPrimitives()}>
            <WriteFormSection
              section={noteSection}
              featureName="orders"
              onSubmitted={noop}
              hideTitle
            />
          </PrimitivesProvider>
        </DispatcherProvider>
      </LocaleProvider>,
    );

    expect(rtlScreen.queryByTestId("write-form-Add note-title")).toBeNull();
    const body = rtlScreen.getByTestId("write-form-Add note-body");
    const button = rtlScreen.getByTestId("write-form-section-submit");
    expect(body.contains(button)).toBe(true);
    expect(rtlScreen.queryByTestId("write-form-Add note-actions")).toBeNull();
  });
});

// section.description exists on EditWriteFormSection to make a self-service
// write form usable without training (same doc-promise as EditFieldsSection),
// but WriteFormSection never read it — the ViewModel translated it correctly,
// the renderer just dropped it on the floor. Built through the real
// computeEditViewModel pipeline (not a hand-built ViewModel) to prove the
// full Spec -> ViewModel -> Renderer path, matching render-edit-screen-
// description.test.tsx's approach for the sibling entityEdit-level bug.
describe("WriteFormSection — section.description as subtitle", () => {
  function computeNoteSection(
    descriptionSpec: string,
    translate: (key: string) => string,
  ): EditWriteFormSectionViewModel {
    const sectionSpec: EditWriteFormSection = {
      kind: "writeForm",
      title: "Add note",
      description: descriptionSpec,
      columns: 1,
      handler: "orders:write:add-note",
      fieldDefs: {
        note: {
          type: "text",
          maxLength: 500,
          required: true,
          searchable: false,
          sortable: false,
        },
      },
      fields: ["note"],
    };
    const screen: EntityEditScreenDefinition = {
      id: "order-detail",
      type: "entityEdit",
      entity: "order",
      layout: { sections: [sectionSpec] },
    };
    const entity: EntityDefinition = { name: "emptyItem", fields: {} };
    const viewModel = computeEditViewModel({
      screen,
      entity,
      values: {},
      translate,
      featureName: "orders",
    });
    const section = viewModel.sections[0];
    if (section?.kind !== "writeForm") throw new Error("expected a writeForm section");
    return section;
  }

  test("a plain-text description renders as the section's subtitle", () => {
    const { dispatcher } = stubDispatcher();
    const section = computeNoteSection("Explain why you're adding this note.", (key) => key);

    renderWriteForm(section, dispatcher, noop);

    expect(rtlScreen.getByTestId("write-form-Add note-subtitle").textContent).toBe(
      "Explain why you're adding this note.",
    );
  });

  test("a description that is a known i18n key renders translated, not as the raw key", () => {
    const { dispatcher } = stubDispatcher();
    const translations: Record<string, string> = {
      "orders:write-form.explainer": "Notes are visible to the whole team.",
    };
    const section = computeNoteSection(
      "orders:write-form.explainer",
      (key) => translations[key] ?? key,
    );

    renderWriteForm(section, dispatcher, noop);

    const subtitle = rtlScreen.getByTestId("write-form-Add note-subtitle");
    expect(subtitle.textContent).toBe("Notes are visible to the whole team.");
    expect(subtitle.textContent).not.toBe("orders:write-form.explainer");
  });

  describe("footer placement", () => {
    const footerSection: EditWriteFormSectionViewModel = { ...noteSection, placement: "footer" };

    test("a sticky footer carries the sticky-footer marker the toast offset keys on", () => {
      const { dispatcher } = stubDispatcher();
      const { container } = renderWriteForm(footerSection, dispatcher, noop);
      expect(container.querySelector("[data-kumiko-sticky-footer]")).not.toBeNull();
    });

    test("a footer inside a drawer is not sticky and carries no marker", () => {
      const { dispatcher } = stubDispatcher();
      const { container } = render(
        <LocaleProvider
          resolver={createStaticLocaleResolver({ locale: "en-US" })}
          fallbackBundles={[kumikoDefaultTranslations]}
        >
          <DispatcherProvider dispatcher={dispatcher}>
            <PrimitivesProvider value={testPrimitives()}>
              <InsideDrawerProvider value={true}>
                <WriteFormSection section={footerSection} featureName="orders" onSubmitted={noop} />
              </InsideDrawerProvider>
            </PrimitivesProvider>
          </DispatcherProvider>
        </LocaleProvider>,
      );
      expect(container.querySelector("[data-kumiko-sticky-footer]")).toBeNull();
    });
  });
});

describe("WriteFormSection route memory", () => {
  test("two untitled forms with the same handler keep their unsaved input apart after a rebuild", () => {
    const { dispatcher } = stubDispatcher();
    const { title: _title, ...untitled } = noteSection;
    const store = createRouteMemoryStore();
    const tree = (
      <LocaleProvider
        resolver={createStaticLocaleResolver({ locale: "en-US" })}
        fallbackBundles={[kumikoDefaultTranslations]}
      >
        <DispatcherProvider dispatcher={dispatcher}>
          <PrimitivesProvider value={testPrimitives()}>
            <RouteMemoryScope store={store} routeKey="detail">
              <WriteFormSection
                memoryPosition={0}
                section={untitled}
                featureName="orders"
                onSubmitted={noop}
              />
              <WriteFormSection
                memoryPosition={1}
                section={untitled}
                featureName="orders"
                onSubmitted={noop}
              />
            </RouteMemoryScope>
          </PrimitivesProvider>
        </DispatcherProvider>
      </LocaleProvider>
    );
    const first = render(tree);
    const [firstInput] = rtlScreen.getAllByTestId("input-note");
    if (firstInput === undefined) throw new Error("no input");
    fireEvent.change(firstInput, { target: { value: "Only in the first form" } });
    first.unmount();

    render(tree);

    const values = rtlScreen
      .getAllByTestId("input-note")
      .map((input) => (input instanceof HTMLInputElement ? input.value : undefined));
    expect(values).toEqual(["Only in the first form", ""]);
  });
});
