// The form surface: actions sit in a footer at the END of the form, the title is a heading above,
// and only the fields scroll. happy-dom has no layout, so the classes that carry it are asserted.
import { describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import { Dialog as DialogPrimitive } from "radix-ui";
import { type ComponentProps, type ReactElement, type ReactNode, useState } from "react";
import { FormScreenLayout } from "../../components/form-screen-layout.tsx";
import { FOOTER_ACTION_ROLE_PROP } from "../../index.ts";
import { InsideDrawerProvider } from "../../inside-drawer.ts";
import { BareFormProvider } from "../primitives/index.tsx";
import { Button, Form, Section } from "./_primitives-helpers.tsx";
import { editScreen, mount, section } from "./_render-edit-stage.tsx";
import {
  click,
  mountScreen,
  render,
  restoreViewportWidthAfterEach,
  screen,
  setViewportWidth,
  taskEntity,
  waitFor,
} from "./test-utils.tsx";

type FormProps = Partial<ComponentProps<typeof Form>>;

const form = (props: FormProps = {}) => (
  <Form onSubmit={() => {}} testId="f" {...props}>
    {props.children ?? <div>body</div>}
  </Form>
);
const showForm = (props: FormProps = {}) => render(form(props));
const showBare = (props: FormProps = {}) =>
  render(<BareFormProvider>{form(props)}</BareFormProvider>);
const showSection = (props: Partial<ComponentProps<typeof Section>> = {}) =>
  render(
    <Section testId="s" {...props}>
      <div>x</div>
    </Section>,
  );

const el = (testId: string) => screen.getByTestId(testId);
const none = (testId: string) => expect(screen.queryByTestId(testId)).toBeNull();
const parentOf = (testId: string) => el(testId).parentElement as HTMLElement;
const named = (name: string) => screen.getByRole("button", { name });

const save = <Button>Save</Button>;
const discard = <Button variant="danger-ghost">Discard</Button>;
const submitAction = <Button type="submit">Save</Button>;
const backAndNext = (
  <>
    <Button type="button">Back</Button>
    <Button type="submit">Next</Button>
  </>
);
const twoSections = (
  <>
    <Section testId="s1">a</Section>
    <Section testId="s2">b</Section>
  </>
);

describe("Form footer", () => {
  test("actions end the form below a border, the title is a heading above", () => {
    showForm({ title: "Title", actions: save });
    // The border/layout classes live on the outer footer, which also wraps the secondary group.
    const footer = parentOf("f-actions");
    expect(footer.className).toContain("sm:justify-between");
    expect(footer.className).toContain("border-t");
    // Buttons align with the field edge.
    expect(footer.closest(".max-w-4xl")).not.toBeNull();
    expect(el("f-actions").textContent).toBe("Save");
    expect(el("f-title").textContent).toBe("Title");
    none("f-actions-secondary");
    // justify-between pushes a lone flex child to the start, so the group needs its own margin.
    expect(el("f-actions").className).toContain("sm:ml-auto");
  });

  test("secondaryActions are a group of their own beside the actions", () => {
    showForm({ actions: save, secondaryActions: discard });
    expect(el("f-actions-secondary").textContent).toBe("Discard");
    // Link-variant secondary buttons are h-auto, so the group enforces the touch-target height.
    expect(el("f-actions-secondary").className).toContain("max-sm:[&_button]:min-h-11");
    expect(el("f-actions").textContent).toBe("Save");
    const footer = parentOf("f-actions");
    expect(parentOf("f-actions-secondary")).toBe(footer);
    expect(footer.className).toContain("flex-col-reverse");
    expect(footer.className).toContain("sm:justify-between");
  });

  const onlyButton = <Button type="button">Only</Button>;
  test.each<[string, FormProps, primary: string, secondary: string | undefined, fixed: boolean]>([
    ["without stickyActions", { secondaryActions: discard }, "BackNext", "Discard", false],
    ["Back joins", { secondaryActions: discard, stickyActions: true }, "Next", "DiscardBack", true],
    ["Back alone is secondary", { stickyActions: true }, "Next", "Back", true],
    ["no submit action", { stickyActions: true, actions: onlyButton }, "Only", undefined, true],
  ])(
    "sticky on a phone is only the submit action: %s",
    (_name, props, primary, secondary, fixed) => {
      showForm({ actions: backAndNext, ...props });
      expect(el("f-actions").textContent).toBe(primary);
      expect(el("f-actions").classList.contains("max-sm:fixed")).toBe(fixed);
      const group = screen.queryByTestId("f-actions-secondary");
      expect(group?.textContent).toBe(secondary);
      expect(group?.className ?? "").not.toContain("max-sm:fixed");
    },
  );

  test("with fillHeight the sticky footer is in flow, a sibling after the body", () => {
    showForm({ fillHeight: true, stickyActions: true, actions: save });
    expect(el("f-actions").className).not.toContain("max-sm:fixed");
    const footer = parentOf("f-actions");
    expect(footer.className).toContain("shrink-0");
    expect(footer.className).toContain("border-t");
    expect(footer.nextElementSibling).toBeNull();
    expect(footer.previousElementSibling?.textContent).toContain("body");
    expect(footer.querySelector('[aria-hidden="true"].h-20')).toBeNull();
  });
});

describe("Form scroll surface", () => {
  // Without `relative` the absolutely positioned switch/radio inputs overflow the surface; the real
  // overflow is measured in the ui-walkthrough e2e (form-scroll-surface.spec.ts).
  const positionedScroller = ["overflow-y-auto", "relative"];
  test("the body of a drawer form scrolls in a positioned container", () => {
    render(<InsideDrawerProvider value={true}>{form()}</InsideDrawerProvider>);
    expect([...el("f-scroll").classList]).toEqual(expect.arrayContaining(positionedScroller));
  });
  test("the body of a pinned-footer form scrolls in a positioned container", () => {
    const child = <div data-testid="surface-child" />;
    showForm({ fillHeight: true, stickyActions: true, children: child });
    const surface = parentOf("surface-child");
    expect([...surface.classList]).toEqual(expect.arrayContaining(positionedScroller));
  });

  const showLayout = () =>
    render(
      <FormScreenLayout
        testId="fsl"
        description="Upload receipts"
        actions={<Button testId="to-review">Review</Button>}
      >
        <Section title="Files" icon="upload" subtitle="PDF or photo" testId="sec">
          zone
        </Section>
      </FormScreenLayout>,
    );

  test("FormScreenLayout pins its actions outside the scroll surface", () => {
    showLayout();
    expect(el("sec-title").textContent).toContain("Files");
    expect(el("sec-title").querySelector("svg")).not.toBeNull();
    expect(el("sec-subtitle").textContent).toBe("PDF or photo");
    expect(el("fsl").textContent).toContain("Upload receipts");
    expect(el("fsl-actions").contains(el("to-review"))).toBe(true);
    expect(el("fsl-scroll").contains(el("fsl-actions"))).toBe(false);
  });

  test("FormScreenLayout has the surface and left-aligned column of an entityEdit form", () => {
    const classesOf = (scroll: string) => [
      el(scroll).className,
      el(scroll).firstElementChild?.firstElementChild?.className,
    ];
    showLayout();
    mountScreen(
      {
        id: "task-edit",
        type: "entityEdit",
        entity: "task",
        layout: { sections: [{ fields: ["title"] }] },
      },
      { feature: { entities: { task: taskEntity } } },
    );
    const [surface, column] = classesOf("fsl-scroll");
    expect([surface, column]).toEqual(classesOf("render-edit-form-scroll"));
    expect(column).toContain("max-w-[640px]");
    expect(column).not.toContain("mx-auto");
  });
});

describe("Form and Section cards", () => {
  test("a form is ONE card with title and footer; its sections are plain siblings", () => {
    showForm({ title: "Title", actions: save, children: twoSections });
    expect(el("s1").className).not.toContain("bg-card");
    // Siblings in one body wrapper: CSS draws the divider between them.
    expect(parentOf("s1")).toBe(parentOf("s2"));
    const cards = el("f").querySelectorAll(".bg-card");
    expect(cards).toHaveLength(1);
    expect(cards[0]?.contains(el("f-title"))).toBe(true);
    expect(cards[0]?.contains(el("f-actions"))).toBe(true);
  });

  // An AuthCard already is the card.
  test("a bare form has no card; headerRegion comes first, sections get the divider rule", () => {
    showBare({ headerRegion: <div data-testid="head">head</div>, children: twoSections });
    const bare = el("f");
    expect(bare.tagName).toBe("FORM");
    expect(bare.className).not.toContain("max-w-3xl");
    expect(bare.querySelector(".bg-card")).toBeNull();
    expect(bare.className).toContain("gap-4");
    // The rule only matches sections that are direct children of the form.
    expect([...bare.children]).toEqual([el("head"), el("s1"), el("s2")]);
    expect(bare.className).toContain("[&>section:not(:first-child)]:border-t");
  });

  test("a bare form around flat fields renders no section, so the divider rule stays inert", () => {
    showBare({ children: <div>field one</div> });
    expect(el("f").querySelectorAll("section").length).toBe(0);
  });

  test("a standalone section is its own card: muted subtitle, no divider below the title", () => {
    showSection({ title: "Result", subtitle: "Context" });
    expect(el("s").className).toContain("bg-card");
    expect(el("s-subtitle").textContent).toBe("Context");
    expect(el("s-subtitle").className).toContain("text-muted-foreground");
    expect(el("s").querySelector(".border-b")).toBeNull();
  });

  test("section actions sit in the title row, not in a footer", () => {
    showSection({ title: "Result", actions: <Button>Apply</Button> });
    expect(el("s-actions").textContent).toContain("Apply");
    expect(el("s-actions").className).not.toContain("border-t");
    expect(el("s").querySelector(".border-t")).toBeNull();
  });

  test("a section without a title has no empty header; its actions stay right-aligned", () => {
    showSection({ actions: <Button>X</Button> });
    expect(el("s").querySelector("h3")).toBeNull();
    expect(el("s-actions").textContent).toContain("X");
    expect(el("s-actions").className).toContain("ml-auto");
  });

  test.each([
    ["destructive", true],
    [undefined, false],
  ] as const)("variant=%s: destructive border %p", (variant, marked) => {
    showSection({ title: "Danger zone", variant });
    expect(el("s").classList.contains("border-destructive/40")).toBe(marked);
  });

  test("inside a form section actions get no border-t, the form provides the footer", () => {
    showForm({
      children: (
        <Section testId="s" actions={<Button>X</Button>}>
          x
        </Section>
      ),
    });
    expect(el("s-actions").textContent).toContain("X");
    expect(el("s-actions").className).not.toContain("border-t");
  });

  // Without a translation bundle the form title falls back to the screen id.
  test.each<[string, string, string | undefined]>([
    ["equal to the form title is suppressed", "orders:screen:order-edit", undefined],
    ["of its own stays visible", "Basics", "Basics"],
  ])("RenderEdit: a section title %s", (_name, title, heading) => {
    mount({ screen: editScreen({ sections: [section(title, "title")] }) });
    expect(el(`section-${title}`).querySelector("h3")?.textContent).toBe(heading);
  });
});

function ActionWithDialog(): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Delete</Button>
      {open && <div role="alertdialog">Really delete?</div>}
    </>
  );
}
const RendersNothing = () => null;

describe("pinned footer on a phone", () => {
  restoreViewportWidthAfterEach();

  const pinned = (props: FormProps) =>
    form({ fillHeight: true, stickyActions: true, actions: submitAction, ...props });
  function showPinned(props: FormProps, wrap = (ui: ReactElement) => ui) {
    setViewportWidth(390);
    return render(wrap(pinned(props)));
  }
  const overflowHidden = () => el("f-overflow").classList.contains("hidden");
  const overflowShown = () => waitFor(() => expect(overflowHidden()).toBe(false));
  async function openOverflow(): Promise<void> {
    await overflowShown();
    await click(el("f-overflow"));
  }

  test("unsaved changes: one row, the badge on the trigger, discard inside the overflow", async () => {
    showPinned({ unsavedCount: 2, secondaryActions: discard });
    expect(el("f-actions").className).toContain("h-14");
    expect(el("f-overflow").contains(el("f-overflow-badge"))).toBe(true);
    none("f-unsaved");
    const inOverflow = screen.getByText("Discard");
    expect(inOverflow.closest(".hidden")).not.toBeNull();
    expect(document.querySelector("[data-radix-popper-content-wrapper]")).toBeNull();

    await openOverflow();
    expect(screen.getByText("Discard").closest("[data-state]")?.getAttribute("data-state")).toBe(
      "open",
    );
    expect(screen.getByText("Discard").closest(".hidden")).toBeNull();
    expect(el("f-overflow").getAttribute("aria-label")).toContain("2");
    expect(named("Save")).not.toBeNull();
    await waitFor(() => expect(document.activeElement?.textContent).toBe("Discard"));
  });

  test("the trigger stays hidden until an overflow action is enabled; clean shows no badge", async () => {
    const { rerender } = showPinned({
      unsavedCount: 0,
      secondaryActions: <Button disabled>Discard</Button>,
    });
    expect(overflowHidden()).toBe(true);
    rerender(pinned({ unsavedCount: 0, secondaryActions: discard }));
    await overflowShown();
    none("f-overflow-badge");
  });

  test("an overflow node that renders nothing keeps the trigger hidden", () => {
    showPinned({ unsavedCount: 0, secondaryActions: <RendersNothing /> });
    expect(overflowHidden()).toBe(true);
  });

  test("Escape closes the surrounding drawer while the overflow popover is closed", async () => {
    const onOpenChange = mock((_open: boolean) => {});
    showPinned({ unsavedCount: 0, secondaryActions: discard }, (ui) => (
      <DialogPrimitive.Root open onOpenChange={onOpenChange}>
        <DialogPrimitive.Content aria-describedby={undefined}>
          <DialogPrimitive.Title>Drawer</DialogPrimitive.Title>
          {ui}
        </DialogPrimitive.Content>
      </DialogPrimitive.Root>
    ));
    await overflowShown();
    await userEvent.keyboard("{Escape}");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  test("a dialog owned by an overflow action opens and survives the popover closing", async () => {
    showPinned({ unsavedCount: 0, secondaryActions: <ActionWithDialog /> });
    await openOverflow();
    await click(await screen.findByRole("button", { name: "Delete" }));
    expect((await screen.findByRole("alertdialog")).textContent).toBe("Really delete?");
  });

  test.each([undefined, 0])("a lone primary action with unsavedCount %p has no badge", (count) => {
    showPinned({ ...(count !== undefined && { unsavedCount: count }) });
    none("f-overflow");
    none("f-primary-badge");
    expect(named("Save").querySelector(".sr-only")).toBeNull();
  });

  test("a lone primary action with unsaved changes shows the badge and an accessible status", () => {
    showPinned({ unsavedCount: 2 });
    none("f-overflow");
    const primary = el("f-primary-badge").closest("button");
    expect(primary?.textContent).toContain("Save");
    expect(primary?.querySelector(".sr-only")?.textContent).toContain("2");
  });

  const roleAction = (role: "primary" | "back", label: ReactNode) => (
    <Button {...{ [FOOTER_ACTION_ROLE_PROP]: role }}>{label}</Button>
  );

  test("an explicit primary marker wins over a later submit button", () => {
    showPinned({ actions: [roleAction("primary", "Continue"), submitAction] });
    expect(named("Continue").className).toContain("flex-1");
    expect(named("Save").className).not.toContain("flex-1");
  });

  test("Back collapses to an icon button only when its label is a string", () => {
    const { unmount } = showPinned({ actions: [roleAction("back", "Back"), submitAction] });
    expect(named("Back").textContent).toBe("");
    expect(named("Back").getAttribute("aria-label")).toBe("Back");
    unmount();

    showPinned({ actions: [roleAction("back", <span>Back</span>), submitAction] });
    const back = screen.getByText("Back").closest("button");
    expect(back?.getAttribute("aria-label")).toBeNull();
    expect(back?.textContent).toBe("Back");
    expect(screen.queryByTestId("f-overflow")).not.toBeNull();
  });
});
