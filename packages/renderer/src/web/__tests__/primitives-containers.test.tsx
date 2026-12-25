// Containers of the web primitives: Form, Card, Section, Stack and the screen shells.
import { describe, expect, mock, test } from "bun:test";
import type { ComponentProps } from "react";
import { InsideDrawerProvider } from "../../index.ts";
import { FormScreenShell, ScreenWidthProvider } from "../primitives/index.tsx";
import { PageSection, Stack } from "../primitives/layout.tsx";
import { Card, classesOf, Form, paddingOf, Section } from "./_primitives-helpers.tsx";
import { fireEvent, precedes, render, screen } from "./test-utils.tsx";

const byId = (testId: string) => screen.getByTestId(testId);
const parentClasses = (text: string) => screen.getByText(text).parentElement?.className;

describe("Form", () => {
  const form = (props: Partial<ComponentProps<typeof Form>> = {}) => (
    <Form onSubmit={() => {}} testId="form" {...props}>
      <div>content</div>
    </Form>
  );
  const save = <button type="submit">Save</button>;

  test("submit calls onSubmit and prevents the browser's navigation", () => {
    const onSubmit = mock();
    render(form({ onSubmit }));
    const submitEvent = new Event("submit", { bubbles: true, cancelable: true });
    fireEvent(byId("form"), submitEvent);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(submitEvent.defaultPrevented).toBe(true);
  });

  test("the title is a heading of its own, not part of the action bar", () => {
    render(form({ title: "Edit entry", actions: save }));
    expect(byId("form-title").textContent).toContain("Edit entry");
    expect(byId("form-actions").textContent).toBe("Save");
  });

  test("without title and actions there is no action bar", () => {
    render(form());
    expect(screen.queryByTestId("form-actions")).toBeNull();
  });

  test("in a drawer the error banner sits between the scrolling part and the pinned bar", () => {
    const errorBanner = <div data-testid="error-banner">failed</div>;
    render(
      <InsideDrawerProvider value>{form({ errorBanner, actions: save })}</InsideDrawerProvider>,
    );
    expect(byId("form-scroll").contains(byId("error-banner"))).toBe(false);
    expect(precedes(byId("error-banner"), byId("form-footer"))).toBe(true);
  });

  // Only the primary action stays above a virtual keyboard; Back, Cancel and Delete keep their place.
  test.each([true, false])(
    "stickyActions=%p pins the primary actions on a phone",
    (stickyActions) => {
      render(form({ actions: save, stickyActions }));
      const actions = byId("form-actions");
      const pinned = [
        "max-sm:fixed",
        "max-sm:pb-[max(1rem,calc(env(safe-area-inset-bottom)_-_var(--kumiko-bottom-nav,0px)))]",
      ];
      expect(pinned.map((name) => classesOf(actions).includes(name))).toEqual([
        stickyActions,
        stickyActions,
      ]);
      const footer = actions.parentElement;
      expect(footer?.className).not.toContain("max-sm:fixed");
      const roomForBar = "max-sm:pb-[calc(6rem_+_env(safe-area-inset-bottom))]";
      expect(footer?.previousElementSibling?.classList.contains(roomForBar)).toBe(stickyActions);
    },
  );

  // The chain caps at the available height but does not grow, so a short table does not stretch
  // the card to the bottom of the panel.
  test.each([true, false])(
    "fillHeight=%p caps form and card at the available height",
    (fillHeight) => {
      render(form({ fillHeight }));
      const card = byId("form").firstElementChild?.firstElementChild;
      expect(["h-full", "min-h-0"].map((name) => classesOf("form").includes(name))).toEqual([
        fillHeight,
        fillHeight,
      ]);
      expect(card?.className).not.toContain("flex-1");
      expect(card?.className.match(/min-h-\S+/g) ?? []).toEqual(fillHeight ? ["min-h-64"] : []);
    },
  );

  test("a chromeless form has the min-height floor on its sections, only with fillHeight", () => {
    const { rerender } = render(form({ fillHeight: true, chromeless: true }));
    expect(parentClasses("content")).toContain("min-h-64");
    expect(parentClasses("content")).not.toContain("min-h-0");
    rerender(form());
    expect(parentClasses("content")).not.toContain("min-h-");
  });
});

describe("Card", () => {
  type CardProps = ComponentProps<typeof Card>;
  const body = <span>body</span>;
  const footer = <span>Footer</span>;
  const showCard = (props: CardProps) => render(<Card testId="c" {...props} />);

  test("framed=false drops the surface but keeps the header and the padding", () => {
    showCard({ options: { framed: false }, slots: { title: "Title" }, children: body });
    expect(byId("c").className).not.toMatch(/border|bg-card|shadow|rounded/);
    expect(byId("c").textContent).toBe("Titlebody");
    expect(byId("c").innerHTML).toContain("pb-[var(--card-padding)]");
  });

  test("the body is padded unless padded=false", () => {
    showCard({ children: body });
    expect(byId("c").innerHTML).toContain("p-[var(--card-padding)]");
    showCard({ testId: "flush", options: { padded: false }, children: <span>flush</span> });
    expect(byId("flush").innerHTML).not.toContain("--card-padding");
    expect(parentClasses("flush")).not.toMatch(/\bp[xy]?-\d/);
  });

  test("title and subtitle make a header row; without them there is none", () => {
    showCard({ slots: { title: "Title", subtitle: "Subtitle" } });
    expect(byId("c").textContent).toBe("TitleSubtitle");
    expect(byId("c").innerHTML).toContain("justify-between");
    showCard({ testId: "bare", children: body });
    expect(byId("bare").innerHTML).not.toContain("justify-between");
  });

  test.each<[CardProps["options"], present: string[], absent: string[]]>([
    [undefined, ["border-t", "px-[var(--card-padding)]"], []],
    [{ footerBordered: false }, [], ["border-t"]],
    [{ footerInset: false }, ["py-4"], ["px-"]],
  ])("a footer with options %o has the classes %p and not %p", (options, present, absent) => {
    showCard({ slots: { footer }, options });
    for (const name of present) expect(parentClasses("Footer")).toContain(name);
    for (const name of absent) expect(parentClasses("Footer")).not.toContain(name);
  });

  test.each([false, null])("footer=%p renders no footer bar", (noFooter) => {
    showCard({ slots: { footer: noFooter }, children: body });
    expect(byId("c").querySelector(".border-t")).toBeNull();
    expect(byId("c").innerHTML).not.toContain("justify-end");
  });

  test("radius=lg replaces the default rounded-xl", () => {
    showCard({ options: { radius: "lg" }, children: body });
    expect(classesOf("c")).toContain("rounded-lg");
    expect(classesOf("c")).not.toContain("rounded-xl");
  });

  // null is what `condition ? <X/> : null` passes.
  test.each([undefined, null])("children=%p renders no body wrapper", (children) => {
    showCard({ slots: { title: "Only header" }, children });
    expect(byId("c").textContent).toBe("Only header");
    expect(byId("c").innerHTML).not.toContain("grow");
  });

  test("dataAttributes go onto the root node", () => {
    showCard({ dataAttributes: { "data-path": "widgets/entity-card.tsx" }, children: body });
    expect(byId("c").getAttribute("data-path")).toBe("widgets/entity-card.tsx");
  });
});

test("a Section shows its declared icon beside the title, otherwise only the title", () => {
  const { rerender } = render(
    <Section title="Text" icon="tag" testId="s">
      x
    </Section>,
  );
  expect(byId("s-title").querySelector("svg")).not.toBeNull();
  expect(byId("s-title").className).toContain("items-center");
  rerender(
    <Section title="Text" testId="s">
      x
    </Section>,
  );
  expect(byId("s-title").querySelector("svg")).toBeNull();
  expect(byId("s-title").textContent).toBe("Text");
});

test.each([
  ["lg", "gap-6"],
  [undefined, "gap-4"],
] as const)("Stack gap=%p is the column gap %s", (gap, className) => {
  render(
    <Stack testId="s" {...(gap && { gap })}>
      x
    </Stack>,
  );
  expect(classesOf("s")).toEqual(expect.arrayContaining(["flex", "flex-col", className]));
});

describe("screen shells", () => {
  test("PageSection, FormScreenShell and a pinned-footer screen form share one inset", () => {
    render(
      <>
        <PageSection testId="page">x</PageSection>
        <FormScreenShell testId="shell">x</FormScreenShell>
        <Form onSubmit={() => {}} screenForm fillHeight testId="form">
          x
        </Form>
      </>,
    );
    for (const testId of ["page", "shell", "form-scroll"]) {
      expect(paddingOf(testId)).toEqual(["pb-6", "pt-5", "px-4"]);
      expect(classesOf(testId)).toContain("md:px-6");
    }
  });

  test("width: PageSection is full by default, a form shell 4xl or what the screen provides", () => {
    render(
      <>
        <PageSection testId="page">x</PageSection>
        <PageSection testId="page-4xl" maxWidth="4xl">
          x
        </PageSection>
        <FormScreenShell testId="shell">x</FormScreenShell>
        <FormScreenShell testId="shell-4xl" maxWidth="4xl">
          x
        </FormScreenShell>
        <ScreenWidthProvider width="full">
          <FormScreenShell testId="provided">x</FormScreenShell>
          <FormScreenShell testId="explicit" maxWidth="3xl">
            x
          </FormScreenShell>
        </ScreenWidthProvider>
      </>,
    );
    const widthOf = (testId: string) => classesOf(testId).filter((name) => /^max-w-/.test(name));
    expect(widthOf("page")).toEqual(["max-w-full"]);
    expect(widthOf("page-4xl")).toEqual(["max-w-4xl"]);
    expect(widthOf("shell")).toEqual(["max-w-4xl"]);
    expect(widthOf("shell-4xl")).toEqual(["max-w-4xl"]);
    expect(widthOf("provided")).toEqual(["max-w-full"]);
    expect(widthOf("explicit")).toEqual(["max-w-3xl"]);
  });
});
