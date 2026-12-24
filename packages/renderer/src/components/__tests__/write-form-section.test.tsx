// A writeForm section of a detail screen: where its parts are drawn, what it writes, and which
// failures it announces in a banner.

import { describe, expect, test } from "bun:test";
import type { EditWriteFormSection } from "@cosmicdrift/kumiko-framework/ui-types";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps, ComponentType, ReactNode } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { createRouteMemoryStore, RouteMemoryScope } from "../../context/route-memory-context.tsx";
import {
  computeEditViewModel,
  type DispatcherError,
  type EditFieldViewModel,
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
import { createMockDispatcher, createStubPrimitives } from "../../testing.ts";
import { WriteFormSection } from "../write-form-section.tsx";

const passChildren = ({ children }: { readonly children?: ReactNode }): ReactNode => children;

const TestFillContainer: CorePrimitives["FillContainer"] = ({ children, dataAttributes }) => (
  <div {...dataAttributes}>{children}</div>
);

const TestButton: ComponentType<ButtonProps> = ({ children, onClick, testId, disabled, icon }) => (
  <button type="button" data-testid={testId} data-icon={icon} onClick={onClick} disabled={disabled}>
    {children}
  </button>
);

const TestInput: ComponentType<InputProps> = (props) =>
  props.kind === "text" ? (
    <input
      data-testid={`input-${props.name}`}
      value={props.value}
      onChange={(e) => props.onChange(e.target.value)}
    />
  ) : null;

const TestBanner: ComponentType<BannerProps> = ({ children, testId }) => (
  <div data-testid={testId}>{children}</div>
);

type Slots = Pick<SectionProps, "subtitle" | "actions" | "children" | "testId"> & {
  readonly title?: ReactNode;
  readonly footer?: ReactNode;
  readonly frame: "section" | "card";
};

/** The slots of the real Section and Card, each in an element of its own. */
const Slotted = ({ frame, testId, title, subtitle, actions, children, footer }: Slots) => (
  <div data-testid={testId} data-frame={frame}>
    {title !== undefined && <h3 data-testid={`${testId}-title`}>{title}</h3>}
    {subtitle !== undefined && <p data-testid={`${testId}-subtitle`}>{subtitle}</p>}
    <div data-testid={`${testId}-body`}>{children}</div>
    {actions !== undefined && <div data-testid={`${testId}-actions`}>{actions}</div>}
    {footer}
  </div>
);

const TestSection: ComponentType<SectionProps> = (props) => <Slotted {...props} frame="section" />;

const TestCard: ComponentType<CardProps> = ({ slots, children, testId }) => (
  <Slotted
    frame="card"
    testId={testId}
    title={slots?.title}
    subtitle={slots?.subtitle}
    actions={slots?.headerActions}
    footer={slots?.footer}
  >
    {children}
  </Slotted>
);

const primitives = createStubPrimitives({
  Button: TestButton,
  Banner: TestBanner,
  Field: passChildren,
  Input: TestInput,
  Section: TestSection,
  Card: TestCard,
  Grid: passChildren,
  GridCell: passChildren,
  FillContainer: TestFillContainer,
});

const textField = (field: string, overrides: Partial<EditFieldViewModel> = {}) => ({
  field,
  label: field,
  type: "text",
  value: "",
  visible: true,
  readOnly: false,
  required: true,
  ...overrides,
});

const HANDLER = "orders:write:add-note";
const untitledSection: EditWriteFormSectionViewModel = {
  kind: "writeForm",
  columns: 1,
  handler: HANDLER,
  fields: [textField("note")],
};
const noteSection = { ...untitledSection, title: "Add note" };

type FormProps = Partial<ComponentProps<typeof WriteFormSection>>;

/** Mounts one form per entry of `forms`; `failWith` lets every write fail. */
function showForms(
  forms: readonly FormProps[],
  setup: { failWith?: Partial<DispatcherError>; frame?: (children: ReactNode) => ReactNode } = {},
) {
  const { failWith, frame = (children) => children } = setup;
  const writes: { readonly type: string; readonly payload: unknown }[] = [];
  let submitted = 0;
  const dispatcher = createMockDispatcher({
    write: (type, payload) => {
      writes.push({ type, payload });
      if (failWith === undefined) return { isSuccess: true, data: { id: "n1" } };
      const conflict = { code: "conflict", httpStatus: 409, i18nKey: "x", message: "conflict" };
      return { isSuccess: false, error: { ...conflict, ...failWith } };
    },
  });
  const view = render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "en-US" })}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <DispatcherProvider dispatcher={dispatcher}>
        <PrimitivesProvider value={primitives}>
          {frame(
            forms.map((form, index) => (
              <WriteFormSection
                key={String(index)}
                section={noteSection}
                featureName="orders"
                onSubmitted={() => {
                  submitted += 1;
                }}
                {...form}
              />
            )),
          )}
        </PrimitivesProvider>
      </DispatcherProvider>
    </LocaleProvider>,
  );
  return {
    ...view,
    writes,
    submittedCount: () => submitted,
    type: (value: string) => fireEvent.change(note(), { target: { value } }),
    submit: () => act(async () => fireEvent.click(submitButton())),
  };
}

const part = (slot: string) => screen.queryByTestId(`write-form-Add note-${slot}`);
const note = () => screen.getByTestId("input-note");
const submitButton = () => screen.getByTestId("write-form-section-submit");
const errorBanner = () => screen.queryByTestId("write-form-section-error");

describe("the parts of the form", () => {
  test("submit follows the fields in the body, caller actions stay in the title row", () => {
    showForms([{ actions: <i data-testid="caller-action" /> }]);
    expect(part("body")?.contains(submitButton())).toBe(true);
    expect(part("actions")?.contains(submitButton())).toBe(false);
    expect(part("actions")?.contains(screen.getByTestId("caller-action"))).toBe(true);
    const order = note().compareDocumentPosition(submitButton());
    expect(order & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(submitButton().dataset["icon"]).toBeUndefined();
  });

  // Section flattens to a borderless divider inside the host form, so a tab needs the Card.
  test("hideTitle (tabs) frames the form with an untitled Card", () => {
    showForms([{ hideTitle: true }]);
    expect(screen.getByTestId("write-form-Add note").dataset["frame"]).toBe("card");
    expect(part("title")).toBeNull();
    expect(part("actions")).toBeNull();
    expect(part("body")?.contains(submitButton())).toBe(true);
  });

  test("untitled forms get test ids from their write handler", () => {
    const handlers = ["orders:write:first", "orders:write:second"];
    showForms(handlers.map((handler) => ({ section: { ...untitledSection, handler } })));
    for (const handler of handlers) screen.getByTestId(`write-form-${handler}`);
  });

  // The toast offset keys on the marker.
  test.each([
    ["is sticky and carries the marker", false, 1],
    ["inside a drawer is not sticky", true, 0],
  ])("a footer %s", (_name, insideDrawer, markers) => {
    const { container } = showForms([{ section: { ...noteSection, placement: "footer" } }], {
      frame: (children) => (
        <InsideDrawerProvider value={insideDrawer}>{children}</InsideDrawerProvider>
      ),
    });
    expect(container.querySelectorAll("[data-kumiko-sticky-footer]")).toHaveLength(markers);
  });

  // Through the real view model: spec, translation and renderer together.
  test.each([
    ["plain text", "Why you add this note.", "Why you add this note."],
    ["a known key", "orders:explainer", "Visible to the whole team."],
  ])("the description as subtitle: %s", (_name, description, expected) => {
    const spec: EditWriteFormSection = {
      kind: "writeForm",
      title: "Add note",
      description,
      handler: HANDLER,
      fieldDefs: {
        note: { type: "text", maxLength: 9, required: true, searchable: false, sortable: false },
      },
      fields: ["note"],
    };
    const [section] = computeEditViewModel({
      screen: { id: "order", type: "entityEdit", entity: "order", layout: { sections: [spec] } },
      entity: { fields: {} },
      values: {},
      translate: (key) => (key === "orders:explainer" ? "Visible to the whole team." : key),
      featureName: "orders",
    }).sections;
    if (section?.kind !== "writeForm") throw new Error("expected a writeForm section");
    showForms([{ section }]);
    expect(part("subtitle")?.textContent).toBe(expected);
  });
});

describe("submitting", () => {
  test("writes the entered values through the handler of the section", async () => {
    const form = showForms([{}]);
    form.type("Called back");
    await form.submit();
    expect(form.writes).toEqual([{ type: HANDLER, payload: { note: "Called back" } }]);
    expect(form.submittedCount()).toBe(1);
  });

  test("an empty required field blocks the write", async () => {
    const form = showForms([{}]);
    await form.submit();
    expect(form.writes).toEqual([]);
    expect(form.submittedCount()).toBe(0);
  });

  // The only way such a section can send the id of its host record.
  test("the value of a hidden field rides along", async () => {
    const orderId = textField("orderId", { value: "order-42", visible: false, required: false });
    const section = { ...noteSection, fields: [orderId, ...noteSection.fields] };
    const form = showForms([{ section }]);
    expect(screen.queryByTestId("input-orderId")).toBeNull();
    form.type("hi");
    await form.submit();
    expect(form.writes).toEqual([{ type: HANDLER, payload: { orderId: "order-42", note: "hi" } }]);
  });

  const issueOn = (path: string) => ({
    code: "validation_failed",
    httpStatus: 400,
    details: { fields: [{ path, code: "bad", i18nKey: "errors.bad", message: "bad" }] },
  });

  test.each([
    ["any other failure", {}, true],
    ["an issue no drawn field can show", issueOn("version"), true],
    ["an issue of a drawn field shows there only", issueOn("note"), false],
  ])("banner after %s", async (_name, failWith, hasBanner) => {
    const form = showForms([{}], { failWith });
    form.type("x");
    await form.submit();
    expect(form.writes).toHaveLength(1);
    expect(form.submittedCount()).toBe(0);
    expect(errorBanner() !== null).toBe(hasBanner);
  });

  test("typing dismisses the banner", async () => {
    const form = showForms([{}], { failWith: {} });
    form.type("x");
    await form.submit();
    expect(errorBanner()).not.toBeNull();
    await act(async () => form.type("xy"));
    expect(errorBanner()).toBeNull();
  });
});

test("two untitled forms of one handler keep their unsaved input apart after a rebuild", () => {
  const store = createRouteMemoryStore();
  const showBoth = () =>
    showForms(
      [0, 1].map((memoryPosition) => ({ memoryPosition, section: untitledSection })),
      {
        frame: (children) => (
          <RouteMemoryScope store={store} routeKey="detail">
            {children}
          </RouteMemoryScope>
        ),
      },
    );
  const inputs = () => screen.getAllByTestId<HTMLInputElement>("input-note");
  const first = showBoth();
  for (const input of inputs().slice(0, 1)) {
    fireEvent.change(input, { target: { value: "Only in the first form" } });
  }
  first.unmount();
  showBoth();
  expect(inputs().map((input) => input.value)).toEqual(["Only in the first form", ""]);
});
