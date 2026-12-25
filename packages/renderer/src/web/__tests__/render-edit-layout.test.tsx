// How the form looks around its fields: widths, sections, intro box, required marks, screen form
// and the grid and form primitives it is built from.

import { describe, expect, test } from "bun:test";
import type { EditLayout, EditSectionSpec } from "@cosmicdrift/kumiko-framework/ui-types";
import type { ComponentProps } from "react";
import { type ExtensionSectionProps, InsideDrawerProvider } from "../../index.ts";
import { DrawerBodyContext } from "../primitives/contexts.tsx";
import { defaultPrimitives } from "../primitives/index.tsx";
import { TextField } from "../widgets/form-fields.tsx";
import {
  type EditOptions,
  type EditProps,
  editScreen,
  entityWith,
  extensionSection,
  mount,
  orderLayout,
  press,
  section,
  submitButton,
  wizardScreen,
} from "./_render-edit-stage.tsx";
import { fireEvent, inputOf, render, screen, typeInto, within } from "./test-utils.tsx";

const { Button, Form, Section, Grid, GridCell } = defaultPrimitives;
const stored = { entityId: "order-1", initial: { title: "Existing", count: 0, isUrgent: false } };
const classOf = (element: Element | null | undefined) => element?.className ?? "";

describe("RenderEdit width", () => {
  test.each<[string, EditLayout["width"], EditOptions["width"], string, string]>([
    ["the default is 4xl", undefined, undefined, "max-w-4xl", "max-w-3xl"],
    ["layout.width narrows it", "3xl", undefined, "max-w-3xl", "max-w-full"],
    ["the app's screen width widens it", undefined, "full", "max-w-full", "max-w-4xl"],
    ["layout.width wins over the app's", "3xl", "full", "max-w-3xl", "max-w-full"],
  ])("form shell: %s", (_case, layoutWidth, width, expected, excluded) => {
    const layout = { ...orderLayout, ...(layoutWidth !== undefined && { width: layoutWidth }) };
    mount({ screen: editScreen(layout) }, { width });

    const shell = classOf(screen.getByTestId("render-edit-form").firstElementChild);
    expect(shell).toContain(expected);
    expect(shell).not.toContain(excluded);
  });

  test.each<[string, EditOptions["width"], string, string]>([
    ["the app's screen width widens it", "full", "max-w-full", "max-w-[640px]"],
    ["the default is 640px", undefined, "max-w-[640px]", "max-w-full"],
  ])("screen-form column: %s", (_case, width, expected, excluded) => {
    mount({ fillScreenHeight: true }, { width });

    const scroll = screen.getByTestId("render-edit-form-scroll");
    const column = classOf(scroll.querySelector(".max-w-full, .max-w-\\[640px\\]"));
    expect(column).toContain(expected);
    expect(column).not.toContain(excluded);
  });

  test("layout.width reaches the wizard form column", () => {
    mount({ screen: wizardScreen({ width: "3xl" }), fillScreenHeight: true });
    expect(screen.getByTestId("field-title").closest(".max-w-3xl")).not.toBeNull();
  });
});

describe("RenderEdit sections", () => {
  const email = { type: "text", required: true };
  const contact = { entity: entityWith({ email }), initial: { email: "" } };

  test("a section description is its subtitle; a field icon is a prefix icon", () => {
    const described = {
      ...section("Contact", { field: "email", icon: "mail" }),
      description: "How we'll reach you.",
    };
    mount({ ...contact, screen: editScreen({ sections: [described] }) });

    const subtitle = screen.getByTestId("section-Contact-subtitle");
    expect(subtitle.textContent).toBe("How we'll reach you.");
    const field = screen.getByTestId("field-email");
    expect(field.querySelector("svg[aria-hidden='true']")).not.toBeNull();
    expect(classOf(inputOf("email"))).toContain("pl-8");
  });

  // hideSectionTitles belongs to a tabs layout: the active tab names the section, and the head
  // card already carries the screen's description. `groups` render only there.
  describe("with hideSectionTitles", () => {
    const overview = { id: "overview", title: "Overview" };
    const mountTab = (tab: EditSectionSpec, props: EditProps = {}) =>
      mount({
        ...contact,
        screen: editScreen(
          { mode: "tabs", sections: [tab] },
          { description: "Everything about this order in one place." },
        ),
        hideSectionTitles: true,
        ...props,
      });

    test("one card without a header row, neither section title nor screen subtitle", () => {
      mountTab({ ...overview, fields: ["email"] });

      expect(screen.queryByTestId("render-edit-form-title")).toBeNull();
      expect(screen.queryByTestId("render-edit-form-subtitle")).toBeNull();
      expect(screen.queryByTestId("section-Overview-title")).toBeNull();
      expect(screen.queryByTestId("section-Overview-group-0")).toBeNull();
      const card = screen.getByTestId("section-Overview");
      expect(card.querySelector("h3")).toBeNull();
      expect(card.textContent).not.toContain("Overview");
      within(card).getByTestId("field-email");
    });

    test("two groups render as two titled cards, each with its own fields in two columns", () => {
      const groups = [
        { title: "Contact", fields: ["email"] },
        { title: "Billing", fields: ["plan"] },
      ];
      const entity = entityWith({ email, plan: { type: "text" } });
      mountTab({ ...overview, groups }, { entity, initial: { email: "", plan: "" } });

      const contactCard = screen.getByTestId("section-Overview-group-0");
      const billingCard = screen.getByTestId("section-Overview-group-1");
      expect(contactCard.querySelector("h3")?.textContent).toBe("Contact");
      expect(billingCard.querySelector("h3")?.textContent).toBe("Billing");
      within(contactCard).getByTestId("field-email");
      within(billingCard).getByTestId("field-plan");
      expect(within(contactCard).queryByTestId("field-plan")).toBeNull();
      const grid = contactCard.querySelector<HTMLElement>(".grid");
      expect(grid?.style.getPropertyValue("--grid-cols")).toBe("repeat(2, minmax(0, 1fr))");
    });
  });
});

describe("RenderEdit title and buttons", () => {
  // No bundle has `screen:<id>.title`: the screen id shows, not a hardcoded "Untitled".
  test("without a translated title the screen id is the title", () => {
    mount();
    expect(screen.getByTestId("render-edit-form-title").textContent).toContain(
      "orders:screen:order-edit",
    );
  });

  test("titleTemplate follows the typed values and stays the plain title while empty", () => {
    const screenDef = editScreen(undefined, { titleTemplate: "orders.title.add" });
    const texts = { "orders.title.add": "Add {title}" };
    mount({ screen: screenDef, fillScreenHeight: true }, { texts });
    const heading = () => screen.getByTestId("render-edit-form-title").textContent;
    expect(heading()).not.toContain("Add");
    typeInto("title", "Golf");
    expect(heading()).toBe("Add Golf");
  });

  // submitStyle "danger" of an actionForm marks a destructive handler (terminate, revoke).
  test.each([
    ["danger", "destructive"],
    [undefined, "default"],
  ] as const)("submitVariant %s renders the %s submit button", (submitVariant, look) => {
    mount({ ...(submitVariant !== undefined && { submitVariant }) });
    expect(submitButton().getAttribute("data-variant")).toBe(look);
  });

  test("Cancel has the hover look of a secondary button, not the link look", () => {
    render(
      <Button testId="secondary-reference" variant="secondary">
        Reference
      </Button>,
    );
    mount({ onCancel: () => {} });

    const reference = classOf(screen.getByTestId("secondary-reference")).split(" ");
    const hover = reference.filter((token) => token.startsWith("hover:"));
    expect(hover).not.toBeEmpty();
    const cancel = classOf(screen.getByTestId("render-edit-cancel"));
    expect(cancel).toContain(hover[0] ?? "missing");
    expect(cancel).not.toContain("h-auto");
    expect(cancel).not.toContain("px-0");
  });
});

const hint = () => screen.queryByTestId("render-edit-all-required-hint");
const fieldText = (name: string) => screen.getByTestId(`field-${name}`).textContent;

const price = { type: "number", required: true };
const requiredText = { type: "text", required: true };
const accepted = { type: "boolean", required: true };
/** The columns `price` and `reason`, both required. */
const priceForm = (props: EditProps = {}): EditProps => ({
  screen: editScreen({ sections: [{ fields: ["price", "reason", "note"] }] }),
  entity: entityWith({ price, reason: requiredText, note: requiredText }),
  initial: {},
  ...props,
});

describe("RenderEdit required marks", () => {
  type Fields = Record<string, { type: string; required?: boolean }>;
  // [case, entity fields, layout, hint shown, fields with a star, fields without one]
  test.each<[string, Fields, Partial<EditLayout>, boolean, string[], string[]]>([
    [
      "one hint for three or more",
      { price, reason: requiredText, note: requiredText },
      {},
      true,
      [],
      ["price", "reason", "note"],
    ],
    ["two fields keep their stars", { price, reason: requiredText }, {}, false, ["price"], []],
    [
      "allRequiredHint false: a star each",
      { price, reason: requiredText },
      { allRequiredHint: false },
      false,
      ["price", "reason"],
      [],
    ],
    ["required and optional", { price, reason: { type: "text" } }, {}, false, ["price"], []],
    ["a lone field keeps its star", { price }, {}, false, ["price"], []],
    [
      "a read-only neighbour does not count",
      { code: requiredText, name: requiredText },
      { sections: [{ fields: [{ field: "code", readOnly: true }, "name"] }] },
      false,
      ["name"],
      [],
    ],
    ["a boolean rules the hint out", { accepted, price }, {}, false, ["price"], ["accepted"]],
    ["a boolean has no mark", { accepted, reason: { type: "text" } }, {}, false, [], ["accepted"]],
  ])("%s", (_case, fields, layout, hinted, starred, unstarred) => {
    const sections = [{ fields: Object.keys(fields) }];
    const screenDef = editScreen({ sections, ...layout });
    mount({ screen: screenDef, entity: entityWith(fields), initial: {} });

    expect(hint() !== null).toBe(hinted);
    for (const field of starred) expect(fieldText(field)).toContain("*");
    for (const field of unstarred) {
      expect(fieldText(field)).not.toContain("*");
      expect(screen.getByTestId(`field-${field}`).querySelector("[data-required]")).toBeNull();
    }
  });

  test("under the all-required hint the inputs stay required", () => {
    mount(priceForm());
    expect(screen.getByLabelText(/price/i).getAttribute("aria-required")).toBe("true");
  });

  const single = editScreen({ sections: [section("Basics", "title", "count")] });
  test.each([
    ["a single form", single, false],
    ["a wizard", wizardScreen(), true],
  ])("hideRequiredMarker takes the star off the labels of %s", (_form, screenDef, fill) => {
    const { layout } = screenDef;
    const view = mount({ screen: screenDef, fillScreenHeight: fill });
    expect(fieldText("title")).toContain("*");
    view.unmount();

    const unmarked = { ...screenDef, layout: { ...layout, hideRequiredMarker: true } };
    mount({ screen: unmarked, fillScreenHeight: fill });
    expect(fieldText("title")).not.toContain("*");
  });

  test.each([true, false])("hideRequiredMarker %p reaches extension widgets", (hidden) => {
    const sections = [extensionSection("Custom", "RequiredName"), section("Basics", "title")];
    mount(
      { screen: wizardScreen({ hideRequiredMarker: hidden, sections }), fillScreenHeight: true },
      { extensions: { RequiredName } },
    );
    const label = document.getElementById("ext-name-label")?.textContent ?? "no label";
    expect(label).toContain("Name");
    expect(label.includes("*")).toBe(!hidden);
    expect(screen.getByLabelText(/^Name/).getAttribute("aria-required")).toBe("true");
  });
});

const RequiredName = (_: ExtensionSectionProps) => (
  <TextField id="ext-name" name="ext-name" label="Name" value="" onChange={() => {}} required />
);

describe("RenderEdit below the shell header", () => {
  const description = "Each owner gets a mail.";
  const described = editScreen(
    { sections: [{ fields: ["price", "reason", "note"] }] },
    { description },
  );
  const mountInShell = (props: EditProps) =>
    mount(priceForm({ entityId: "1", fillScreenHeight: true, ...props }), { inShell: true });

  test("Delete and Copy link move from the footer into the header menu", async () => {
    mountInShell({ onDelete: () => {}, onCopyLink: () => {} });
    expect(screen.queryByTestId("render-edit-delete")).toBeNull();
    expect(screen.queryByTestId("render-edit-copy-link")).toBeNull();

    fireEvent.pointerDown(screen.getByTestId("render-edit-header-menu"), { button: 0 });
    fireEvent.click(screen.getByTestId("render-edit-header-menu"));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getAllByRole("menuitem")).toHaveLength(2);
  });

  test("description and all-required hint share one intro box", () => {
    mountInShell({ screen: described });
    const intro = screen.getByTestId("render-edit-intro");
    expect(intro.textContent).toContain(description);
    within(intro).getByTestId("render-edit-all-required-hint");
    expect(screen.getAllByTestId("render-edit-all-required-hint")).toHaveLength(1);
    expect(screen.queryByTestId("render-edit-form-subtitle")).toBeNull();
  });

  test("with an optional field the intro box holds the description only", () => {
    // Three required fields, so only the optional fourth one can take the hint away.
    const fields = ["price", "reason", "note", "memo"];
    mountInShell({
      screen: editScreen({ sections: [{ fields }] }, { description }),
      entity: entityWith({
        price,
        reason: requiredText,
        note: requiredText,
        memo: { type: "text" },
      }),
    });
    expect(screen.getByTestId("render-edit-intro").textContent).toContain(description);
    expect(hint()).toBeNull();
  });

  test("without a shell header the description stays a form subtitle", () => {
    mount(priceForm({ screen: described, writeCommand: "order:update" }));
    expect(screen.queryByTestId("render-edit-intro")).toBeNull();
    expect(screen.getByTestId("render-edit-form-subtitle").textContent).toContain(description);
  });

  test("a wizard with a step rail shows no intro box for its description", () => {
    mount({ screen: wizardScreen({}, { description }), fillScreenHeight: true }, { inShell: true });
    screen.getByTestId("render-edit-wizard-steps");
    expect(screen.queryByTestId("render-edit-intro")).toBeNull();
  });

  test("wizard footer: Back carries a chevron, Delete and Cancel stay out", async () => {
    mount(
      {
        screen: wizardScreen(),
        initial: { title: "x", count: 1 },
        fillScreenHeight: true,
        onDelete: () => {},
        onCancel: () => {},
      },
      { inShell: true },
    );
    await press("render-edit-wizard-next");
    expect(screen.getByTestId("render-edit-wizard-back").querySelector("svg")).not.toBeNull();
    expect(screen.queryByTestId("render-edit-delete")).toBeNull();
    expect(screen.queryByTestId("render-edit-cancel")).toBeNull();
  });
});

describe("RenderEdit screen form (fillScreenHeight)", () => {
  const threeSections = [
    section("Basics", "title"),
    section("Numbers", "count"),
    section("Notes", "notes"),
  ];
  const mountScreenForm = (layout: EditLayout = { sections: threeSections }, props = {}) =>
    mount({ screen: editScreen(layout), fillScreenHeight: true, ...stored, ...props });
  const changedMarker = () => document.querySelector("[data-testid$='-changed']");
  const unsaved = () => document.querySelector("[data-testid$='-unsaved']");

  test("a change marks the field and is counted; Discard restores the loaded values", async () => {
    const { sent } = mountScreenForm();
    const expectClean = () => {
      expect(changedMarker()).toBeNull();
      expect(unsaved()?.textContent).toContain("No unsaved changes");
      expect(submitButton().disabled).toBe(true);
      expect(screen.queryByTestId("render-edit-discard")).toBeNull();
    };
    expectClean();

    typeInto("title", "Changed");
    expect(changedMarker()).not.toBeNull();
    expect(unsaved()?.textContent).toContain("1 unsaved change");
    expect(submitButton().textContent).toBe("Save changes");
    expect(submitButton().disabled).toBe(false);

    await press("render-edit-discard");
    expect(inputOf("title").value).toBe("Existing");
    expectClean();
    expect(sent).toEqual([]);
  });

  test("a new record has no changed marker, no counter and no Discard", () => {
    mount({ screen: editScreen({ sections: threeSections }), fillScreenHeight: true });
    typeInto("title", "Changed");
    expect(changedMarker()).toBeNull();
    expect(unsaved()).toBeNull();
    expect(screen.queryByTestId("render-edit-discard")).toBeNull();
  });

  test("settings-list: a section header column", () => {
    const basics = { ...section("Basics", "title", "count"), description: "Core order data" };
    mountScreenForm({ variant: "settings-list", sections: [basics] });
    screen.getByText("Basics");
    screen.getByText("Core order data");
  });

  test("settings-list without a shell header: the form title is the one section heading", () => {
    mountScreenForm({ variant: "settings-list", sections: [{ columns: 1, fields: ["title"] }] });
    expect(document.querySelectorAll("h1, h2").length).toBe(1);
    expect(document.querySelector("section h2")?.textContent).toBe("orders:screen:order-edit");
  });

  test("the section nav appears from three titled sections, the first one current", () => {
    const view = mountScreenForm();
    const nav = screen.getByTestId("form-section-nav");
    expect(nav.querySelectorAll("button").length).toBe(3);
    expect(nav.querySelector("[aria-current='true']")?.textContent).toBe("Basics");
    view.unmount();

    mountScreenForm({ sections: threeSections.slice(0, 2) });
    expect(screen.queryByTestId("form-section-nav")).toBeNull();
  });

  test("the section nav lists extension sections too, each with its scroll target", () => {
    const extensions = [extensionSection("History", "X"), extensionSection("Audit", "Y")];
    mountScreenForm({ sections: [section("Basics", "title"), ...extensions] });
    const buttons = screen.getByTestId("form-section-nav").querySelectorAll("button");
    expect(Array.from(buttons, (button) => button.textContent)).toEqual([
      "Basics",
      "History",
      "Audit",
    ]);
    expect(document.getElementById("form-section-1")?.textContent).toContain("History");
    expect(document.getElementById("form-section-2")?.textContent).toContain("Audit");
  });
});

describe("grid cells", () => {
  type CellWidth = ComponentProps<typeof GridCell>["width"];

  function renderFlowGrid(...widths: CellWidth[]) {
    render(
      <Grid columns={2} flow testId="g">
        {widths.map((width) => (
          <GridCell key={width} width={width}>
            <span />
          </GridCell>
        ))}
      </Grid>,
    );
    return Array.from(screen.getByTestId("g").children, (cell) => cell.className);
  }

  test("a flow grid aligns its controls at the bottom; cells follow the field type", () => {
    const [number, money, full, select] = renderFlowGrid("number", "money", "full", "select");
    expect(classOf(screen.getByTestId("g"))).toContain("items-end");
    // Grows to its label row (label plus changed marker) instead of a fixed width that lets the
    // label spill into the neighbouring cell.
    for (const part of ["min-w-24", "w-fit", "whitespace-nowrap", "shrink-0"]) {
      expect(number).toContain(part);
    }
    expect(number).not.toMatch(/(^|\s)w-24(\s|$)/);
    expect(number).not.toContain("min-w-max");
    expect(money).toContain("w-40");
    expect(money).toContain("shrink-0");
    expect(money).not.toContain("min-w-max");
    expect(full).toContain("w-full");
    expect(select).toContain("has-[[data-radio-list]]:w-full");
  });

  test("a money cell in a drawer form is as wide as the other inputs", () => {
    render(
      <DrawerBodyContext.Provider value={true}>
        <GridCell width="money" hideOnNarrow={false}>
          <span data-testid="m" />
        </GridCell>
      </DrawerBodyContext.Provider>,
    );
    const cell = classOf(screen.getByTestId("m").parentElement);
    expect(cell).toContain("w-full");
    expect(cell).not.toContain("w-40");
  });
});

describe("form primitive", () => {
  const summary = { title: "Rent · WE-12", subtitle: "Currently 850,00 €" };

  test("a drawer form stacks summary, description and fields in one undivided column", () => {
    render(
      <InsideDrawerProvider value>
        <Form onSubmit={() => {}} testId="drawer-form" summary={summary}>
          <Section subtitle="Description" testId="s">
            <Grid columns={2} flow testId="g">
              <GridCell width="money">
                <span />
              </GridCell>
            </Grid>
          </Section>
        </Form>
      </InsideDrawerProvider>,
    );
    expect(screen.getByTestId("drawer-form-summary").textContent).toContain(summary.title);
    const grid = screen.getByTestId("g");
    expect(grid.className).toContain("flex-col");
    expect(grid.className).not.toContain("flex-wrap");
    expect(classOf(grid.firstElementChild)).toContain("w-full");
    expect(classOf(grid.firstElementChild)).not.toContain("sm:w-[200px]");
    expect(screen.getByTestId("drawer-form").querySelector("hr")).toBeNull();
  });

  test("a screen form renders the summary box too", () => {
    render(
      <Form onSubmit={() => {}} testId="screen-form" screenForm fillHeight summary={summary}>
        <span />
      </Form>,
    );
    const box = screen.getByTestId("screen-form-summary");
    expect(box.textContent).toContain(summary.title);
    expect(box.textContent).toContain(summary.subtitle);
  });
});
