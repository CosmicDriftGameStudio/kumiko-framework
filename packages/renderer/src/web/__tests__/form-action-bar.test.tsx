// shadcn form pattern: action buttons sit in a footer at the END of the
// form (separated by border-t, right-aligned, within the max-w body), NOT
// as a sticky bar in the header. The title is a heading above. Structural
// assertions (classes/DOM) — the visual proof runs through the test runner.

import { describe, expect, mock, test } from "bun:test";
import type {
  EntityDefinition,
  EntityEditScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import { Dialog as DialogPrimitive } from "radix-ui";
import { type ComponentProps, type ReactNode, useState } from "react";
import { DispatcherProvider, FOOTER_ACTION_ROLE_PROP, RenderEdit } from "../../index.ts";
import { BareFormProvider, defaultPrimitives } from "../primitives/index.tsx";
import {
  createMockDispatcher,
  render,
  restoreViewportWidthAfterEach,
  screen,
  setViewportWidth,
  waitFor,
} from "./test-utils.tsx";

const { Form, Section, Button } = defaultPrimitives;

type FormProps = ComponentProps<typeof Form>;

function form(props: Partial<FormProps> = {}) {
  return (
    <Form onSubmit={() => {}} testId="f" {...props}>
      {props.children ?? <div>body</div>}
    </Form>
  );
}

function renderForm(props: Partial<FormProps> = {}) {
  return render(form(props));
}

function renderBare(props: Partial<FormProps>) {
  render(<BareFormProvider>{form(props)}</BareFormProvider>);
}

function renderSection(props: Partial<ComponentProps<typeof Section>> & { testId: string }) {
  render(
    <Section {...props}>
      <div>x</div>
    </Section>,
  );
}

const twoSections = (
  <>
    <Section testId="s1">
      <div>a</div>
    </Section>
    <Section testId="s2">
      <div>b</div>
    </Section>
  </>
);

const save = <Button>Save</Button>;
const deleteButton = <Button variant="danger-ghost">Delete</Button>;
const cancelButton = <Button variant="danger-ghost">Cancel</Button>;
const backAndNext = (
  <>
    <Button type="button">Back</Button>
    <Button type="submit">Next</Button>
  </>
);

describe("DefaultForm Action-Footer", () => {
  test("Actions sit at the end of the form (border-t, sm:justify-between), title is a heading", () => {
    renderForm({ title: "Titel", actions: save });
    const actions = screen.getByTestId("f-actions");
    // The border/layout classes live on the outer footer, which also wraps the
    // optional secondaryActions group.
    const footer = actions.parentElement as HTMLElement;
    expect(footer.className).toContain("sm:justify-between");
    expect(footer.className).toContain("border-t");
    // Footer sits in the form shell (buttons align with the field edge).
    expect(actions.closest(".max-w-4xl")).toBeTruthy();
    expect(actions.textContent).not.toContain("Titel");
    expect(screen.getByTestId("f-title").textContent).toBe("Titel");
  });

  test("secondaryActions + actions: two groups with their own testIds, container flex-col-reverse", () => {
    renderForm({ actions: save, secondaryActions: deleteButton });
    const secondary = screen.getByTestId("f-actions-secondary");
    const main = screen.getByTestId("f-actions");
    expect(secondary.textContent).toBe("Delete");
    // Link-variant secondary buttons are h-auto, so the group enforces the
    // same mobile touch-target height as the primary group.
    expect(secondary.className).toContain("max-sm:[&_button]:min-h-11");
    expect(main.textContent).toBe("Save");
    expect(secondary.parentElement).toBe(main.parentElement);
    const footer = main.parentElement as HTMLElement;
    expect(footer.className).toContain("flex-col-reverse");
    expect(footer.className).toContain("sm:justify-between");
  });

  test("only actions (no secondaryActions): no -actions-secondary group", () => {
    renderForm({ actions: save });
    expect(screen.queryByTestId("f-actions-secondary")).toBeNull();
    expect(screen.getByTestId("f-actions").textContent).toBe("Save");
  });

  test("only actions (no secondaryActions): group remains right-aligned (sm:ml-auto)", () => {
    renderForm({ actions: save });
    // justify-between pushes a lone flex child to the start, so the group needs its own margin.
    expect(screen.getByTestId("f-actions").className).toContain("sm:ml-auto");
  });
});

describe("DefaultForm Action-Footer with stickyActions (Wizard, mobile fix)", () => {
  test("only the submit action remains max-sm:fixed — Back (type=button) moves to secondary", () => {
    renderForm({ actions: backAndNext, secondaryActions: cancelButton, stickyActions: true });
    const primary = screen.getByTestId("f-actions");
    const secondary = screen.getByTestId("f-actions-secondary");
    expect(primary.textContent).toBe("Next");
    expect(secondary.textContent).toBe("CancelBack");
    expect(primary.className).toContain("max-sm:fixed");
    expect(secondary.className).not.toContain("max-sm:fixed");
  });

  test("without stickyActions, the previous arrangement remains unchanged (no fixed, Back stays with actions)", () => {
    renderForm({ actions: backAndNext, secondaryActions: cancelButton });
    const primary = screen.getByTestId("f-actions");
    const secondary = screen.getByTestId("f-actions-secondary");
    expect(primary.textContent).toBe("BackNext");
    expect(secondary.textContent).toBe("Cancel");
    expect(primary.className).not.toContain("max-sm:fixed");
  });

  test("stickyActions without secondaryActions: Back alone forms the secondary group", () => {
    renderForm({ actions: backAndNext, stickyActions: true });
    expect(screen.getByTestId("f-actions").textContent).toBe("Next");
    expect(screen.getByTestId("f-actions-secondary").textContent).toBe("Back");
  });

  test("stickyActions without a submit action: all actions remain fixed instead of disappearing (regression)", () => {
    renderForm({ actions: <Button type="button">Only Button</Button>, stickyActions: true });
    const primary = screen.getByTestId("f-actions");
    expect(primary.textContent).toBe("Only Button");
    expect(primary.className).toContain("max-sm:fixed");
    expect(screen.queryByTestId("f-actions-secondary")).toBeNull();
  });
});

describe("DefaultSection without a title", () => {
  test("does not render an empty header", () => {
    renderSection({ testId: "s" });
    expect(screen.getByTestId("s").querySelector("h3")).toBeNull();
  });
});

describe("Form = one Card, Sections as inner sections", () => {
  test("Section in Form has no own Card surface, title and footer live in the same Card", () => {
    renderForm({ title: "Titel", actions: save, children: twoSections });
    const s1 = screen.getByTestId("s1");
    const s2 = screen.getByTestId("s2");
    expect(s1.className).not.toContain("bg-card");
    // Siblings in one body wrapper: CSS draws the divider between them.
    expect(s1.parentElement).toBe(s2.parentElement);
    const card = screen.getByTestId("f").querySelector(".bg-card");
    expect(card).toBeTruthy();
    expect(card?.querySelectorAll(".bg-card").length).toBe(0);
    expect(card?.querySelector("[data-testid='f-title']")).toBeTruthy();
    expect(card?.querySelector("[data-testid='f-actions']")).toBeTruthy();
  });

  test("BareFormProvider: Form renders bare (no own Card) — prevents Card-in-Card in AuthCard", () => {
    renderBare({});
    const element = screen.getByTestId("f");
    expect(element.tagName).toBe("FORM");
    expect(element.className).not.toContain("max-w-3xl");
    expect(element.querySelector(".bg-card")).toBeNull();
    expect(element.className).toContain("gap-4");
  });

  test("BareFormProvider: headerRegion is rendered inside the form, before the fields", () => {
    renderBare({ headerRegion: <div data-testid="bare-header-region">head</div> });
    const element = screen.getByTestId("f");
    expect(element.querySelector("[data-testid='bare-header-region']")).not.toBeNull();
    expect(element.firstElementChild?.getAttribute("data-testid")).toBe("bare-header-region");
  });

  test("BareFormProvider: sections get the divider rule between them", () => {
    renderBare({ children: twoSections });
    const element = screen.getByTestId("f");
    // jsdom doesn't run Tailwind's JIT, so check what the selector relies on (both
    // sections are direct <form> children, in order) plus the utility class itself.
    const sectionChildren = Array.from(element.children).filter((el) => el.tagName === "SECTION");
    expect(sectionChildren.length).toBe(2);
    expect(sectionChildren[0]).toBe(screen.getByTestId("s1"));
    expect(sectionChildren[1]).toBe(screen.getByTestId("s2"));
    expect(element.className).toContain("[&>section:not(:first-child)]:border-t");
  });

  test("BareFormProvider: flat AuthCard-shaped fields render no <section> — the divider rule stays inert", () => {
    renderBare({ children: <div>field one</div> });
    expect(screen.getByTestId("f").querySelectorAll("section").length).toBe(0);
  });

  test("standalone Section (outside Form) remains its own Card", () => {
    renderSection({ testId: "solo", title: "Solo" });
    expect(screen.getByTestId("solo").className).toContain("bg-card");
  });
});

describe("DefaultSection Card-Standard (subtitle + title-row actions)", () => {
  test("standalone: subtitle renders muted, no divider under the title", () => {
    renderSection({ testId: "sc", title: "Ergebnis", subtitle: "Kontext-Zeile" });
    expect(screen.getByTestId("sc-subtitle").textContent).toBe("Kontext-Zeile");
    expect(screen.getByTestId("sc-subtitle").className).toContain("text-muted-foreground");
    expect(screen.getByTestId("sc").querySelector(".border-b")).toBeNull();
  });

  test("standalone: actions render at the top right in the title row, no footer", () => {
    renderSection({ testId: "sc", title: "Ergebnis", actions: <Button>Übernehmen</Button> });
    const actions = screen.getByTestId("sc-actions");
    expect(actions.className).not.toContain("border-t");
    expect(actions.textContent).toContain("Übernehmen");
    expect(screen.getByTestId("sc").querySelector(".border-t")).toBeNull();
  });

  test("standalone without a title: actions alone still span the title row, right-aligned", () => {
    renderSection({ testId: "sc-no-title", actions: <Button>X</Button> });
    const actions = screen.getByTestId("sc-no-title-actions");
    expect(actions.textContent).toContain("X");
    expect(actions.className).toContain("ml-auto");
  });

  test('standalone: variant="destructive" adds a destructive border, default variant does not', () => {
    renderSection({ testId: "danger", title: "Danger zone", variant: "destructive" });
    expect(screen.getByTestId("danger").className).toContain("border-destructive/40");
  });

  test("title-only standalone (existing consumer) no longer has a divider", () => {
    renderSection({ testId: "legacy", title: "Stammdaten" });
    expect(screen.getByTestId("legacy").querySelector(".border-b")).toBeNull();
  });

  test("in Form: actions are in the title row WITHOUT border-t (the Form provides the footer)", () => {
    renderForm({
      children: (
        <Section testId="inner" actions={<Button>X</Button>}>
          <div>x</div>
        </Section>
      ),
    });
    const actions = screen.getByTestId("inner-actions");
    expect(actions.textContent).toContain("X");
    expect(actions.className).not.toContain("border-t");
  });
});

const orderEntity = {
  fields: { title: { type: "text", required: true } },
} as unknown as EntityDefinition; // @cast-boundary test-fixture

function makeScreen(sectionTitle: string): EntityEditScreenDefinition {
  return {
    id: "orders:screen:order-edit",
    type: "entityEdit",
    entity: "order",
    layout: { sections: [{ title: sectionTitle, columns: 1, fields: ["title"] }] },
  };
}

describe("RenderEdit Section-Titel-Dopplung", () => {
  // Without a translation bundle the form title falls back to screen.id, so a
  // section titled like that reproduces the duplication.
  test.each<[string, string, string | undefined]>([
    ["Section title == Form title → Header suppressed", "orders:screen:order-edit", undefined],
    ["different Section title remains visible", "Basics", "Basics"],
  ])("%s", (_name, sectionTitle, heading) => {
    render(
      <DispatcherProvider dispatcher={createMockDispatcher()}>
        <RenderEdit
          screen={makeScreen(sectionTitle)}
          entity={orderEntity}
          featureName="orders"
          initial={{ title: "" }}
          writeCommand="order:create"
        />
      </DispatcherProvider>,
    );
    const section = screen.getByTestId(`section-${sectionTitle}`);
    expect(section.querySelector("h3")?.textContent).toBe(heading);
  });
});

describe("DefaultForm pinned footer (fillHeight + stickyActions)", () => {
  test("footer is a sibling after the body, in flow (no max-sm:fixed, no spacer)", () => {
    renderForm({ fillHeight: true, stickyActions: true, actions: save });
    const primary = screen.getByTestId("f-actions");
    expect(primary.className).not.toContain("max-sm:fixed");
    const footer = primary.parentElement as HTMLElement;
    expect(footer.className).toContain("shrink-0");
    expect(footer.className).toContain("border-t");
    expect(footer.nextElementSibling).toBeNull();
    expect(footer.previousElementSibling?.textContent).toContain("body");
    expect(footer.querySelector('[aria-hidden="true"].h-20')).toBeNull();
  });

  test("stickyActions without fillHeight keeps the fixed mobile bar", () => {
    renderForm({ stickyActions: true, actions: save });
    expect(screen.getByTestId("f-actions").className).toContain("max-sm:fixed");
  });
});

function RendersNothing(): ReactNode {
  return null;
}

function ActionWithDialog(): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Löschen</Button>
      {open && <div role="alertdialog">Wirklich löschen?</div>}
    </>
  );
}

describe("DefaultForm pinned footer below sm", () => {
  restoreViewportWidthAfterEach();

  const speichern = <Button type="submit">Speichern</Button>;
  const discard = <Button>Verwerfen</Button>;
  const pinned = (props: Partial<FormProps>) =>
    form({ fillHeight: true, stickyActions: true, actions: speichern, ...props });

  function renderNarrow(props: Partial<FormProps>) {
    setViewportWidth(390);
    return render(pinned(props));
  }

  const overflowClass = () => screen.getByTestId("f-overflow").className;
  const waitForTrigger = () => waitFor(() => expect(overflowClass()).not.toContain("hidden"));
  const openOverflow = () => userEvent.click(screen.getByTestId("f-overflow"));

  test("a dirty edit form shows one row: badge on the overflow trigger, discard inside, no unsaved text", async () => {
    renderNarrow({ unsavedCount: 2, secondaryActions: discard });
    expect(screen.getByTestId("f-actions").className).toContain("h-14");
    screen.getByTestId("f-overflow-badge");
    expect(screen.queryByTestId("f-unsaved")).toBeNull();
    expect(screen.getByText("Verwerfen").closest(".hidden")).not.toBeNull();
    expect(document.querySelector("[data-radix-popper-content-wrapper]")).toBeNull();
    await openOverflow();
    const popover = screen.getByText("Verwerfen").closest("[data-state]") as HTMLElement;
    expect(popover.getAttribute("data-state")).toBe("open");
    expect(screen.getByText("Verwerfen").closest(".hidden")).toBeNull();
    expect(screen.getByTestId("f-overflow").getAttribute("aria-label")).toContain("2");
    screen.getByRole("button", { name: "Speichern" });
  });

  test("a clean form has no badge", () => {
    renderNarrow({ unsavedCount: 0, secondaryActions: discard });
    expect(screen.queryByTestId("f-overflow-badge")).toBeNull();
  });

  test("the overflow trigger stays hidden until an overflow action is enabled", async () => {
    const { rerender } = renderNarrow({
      unsavedCount: 0,
      secondaryActions: <Button disabled>Verwerfen</Button>,
    });
    expect(overflowClass()).toContain("hidden");
    rerender(pinned({ unsavedCount: 0, secondaryActions: discard }));
    await waitForTrigger();
  });

  test("an overflow node that renders nothing keeps the trigger hidden", () => {
    renderNarrow({ unsavedCount: 0, secondaryActions: <RendersNothing /> });
    expect(overflowClass()).toContain("hidden");
  });

  test("Escape closes the surrounding drawer while the overflow popover is closed", async () => {
    setViewportWidth(390);
    const onOpenChange = mock((_open: boolean) => {});
    render(
      <DialogPrimitive.Root open onOpenChange={onOpenChange}>
        <DialogPrimitive.Portal>
          <DialogPrimitive.Content aria-describedby={undefined}>
            <DialogPrimitive.Title>Drawer</DialogPrimitive.Title>
            {pinned({ unsavedCount: 0, secondaryActions: discard })}
          </DialogPrimitive.Content>
        </DialogPrimitive.Portal>
      </DialogPrimitive.Root>,
    );
    await waitForTrigger();
    await userEvent.keyboard("{Escape}");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  test("opening the overflow focuses its first action", async () => {
    renderNarrow({ unsavedCount: 0, secondaryActions: discard });
    await waitForTrigger();
    await openOverflow();
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Verwerfen"));
  });

  test("a dialog owned by an overflow action still opens and survives the popover closing", async () => {
    renderNarrow({ unsavedCount: 0, secondaryActions: <ActionWithDialog /> });
    await waitForTrigger();
    await openOverflow();
    await userEvent.click(await screen.findByRole("button", { name: "Löschen" }));
    await screen.findByRole("alertdialog");
  });

  test("a lone primary action renders without an overflow trigger", () => {
    renderNarrow({});
    expect(screen.queryByTestId("f-overflow")).toBeNull();
    screen.getByRole("button", { name: "Speichern" });
  });

  test("a lone primary action with unsaved changes shows the badge and an accessible status", () => {
    renderNarrow({ unsavedCount: 2 });
    expect(screen.queryByTestId("f-overflow")).toBeNull();
    const primary = screen.getByTestId("f-primary-badge").closest("button") as HTMLElement;
    expect(primary.textContent).toContain("Speichern");
    expect(primary.querySelector(".sr-only")?.textContent).toContain("2");
  });

  test("a clean lone primary action has no badge", () => {
    renderNarrow({ unsavedCount: 0 });
    expect(screen.queryByTestId("f-primary-badge")).toBeNull();
  });

  test("an explicit primary marker wins over a later submit button", () => {
    renderNarrow({
      actions: (
        <>
          <Button {...{ [FOOTER_ACTION_ROLE_PROP]: "primary" as const }}>Weiter</Button>
          <Button type="submit">Speichern und schließen</Button>
        </>
      ),
    });
    expect(screen.getByRole("button", { name: "Weiter" }).className).toContain("flex-1");
    expect(screen.getByRole("button", { name: "Speichern und schließen" }).className).not.toContain(
      "flex-1",
    );
  });

  function renderWithBack(back: ReactNode) {
    renderNarrow({
      actions: (
        <>
          <Button {...{ [FOOTER_ACTION_ROLE_PROP]: "back" as const }}>{back}</Button>
          {speichern}
        </>
      ),
    });
  }

  test("Back with a string label collapses to a named icon button", () => {
    renderWithBack("Zurück");
    const back = screen.getByRole("button", { name: "Zurück" });
    expect(back.textContent).toBe("");
    expect(back.getAttribute("aria-label")).toBe("Zurück");
  });

  test("Back without a determinable name stays a regular action in the overflow", () => {
    renderWithBack(<span>Zurück</span>);
    const back = screen.getByText("Zurück").closest("button") as HTMLElement;
    expect(back.getAttribute("aria-label")).toBeNull();
    expect(back.textContent).toBe("Zurück");
    screen.getByTestId("f-overflow");
  });
});
