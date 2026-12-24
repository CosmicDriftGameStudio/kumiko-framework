// Status, progress, step bar, sections, lists and bars, plus the styling of basic primitives.
import { describe, expect, mock, test } from "bun:test";
import type { ComponentProps } from "react";
import { Banner, Button, classesOf, Heading } from "../../__tests__/_primitives-helpers.tsx";
import { fireEvent, precedes, render, screen, waitFor } from "../../__tests__/test-utils.tsx";
import { defaultPrimitives } from "../../primitives/index.tsx";
import { AttachmentCard } from "../attachment-card.tsx";
import { CollapsibleSection } from "../collapsible-section.tsx";
import { FeedList, type FeedRow } from "../feed-list.tsx";
import { MobileTopBar } from "../mobile-top-bar.tsx";
import { ProgressBar } from "../progress-bar.tsx";
import { ProgressList } from "../progress-list.tsx";
import { SectionCard } from "../section-card.tsx";
import { SectionNavLayout } from "../section-nav-layout.tsx";
import { EmptyState } from "../states.tsx";
import { StatusBadge } from "../status-badge.tsx";
import { StepBar } from "../step-bar.tsx";

describe("StatusBadge", () => {
  const renderBadge = (tone: ComponentProps<typeof StatusBadge>["tone"]) => {
    render(
      <StatusBadge tone={tone} testId="badge">
        Operational
      </StatusBadge>,
    );
    return screen.getByTestId("badge");
  };

  test.each([
    ["ok", "text-status-ok", "bg-status-ok-surface"],
    ["muted", "text-status-neutral", "bg-status-neutral-surface"],
    ["accent", "text-primary", "bg-primary/10"],
  ] as const)("tone %s colors text and surface", (tone, text, surface) => {
    const badge = renderBadge(tone);
    expect(badge.textContent).toBe("Operational");
    expect(classesOf(badge)).toContain(text);
    expect(classesOf(badge)).toContain(surface);
  });

  test.each(["warn", "accent"] as const)("tone %s keeps the decorative status dot", (tone) => {
    const dot = renderBadge(tone).querySelector("[data-status-dot]");
    expect(dot).not.toBeNull();
    expect(dot?.getAttribute("aria-hidden")).toBe("true");
    expect(dot?.className).toContain("bg-current");
  });
});

describe("ProgressBar", () => {
  test.each([
    ["above 1 becomes", 1.7, "100"],
    ["below 0 becomes", -3, "0"],
  ])("a value %s the limit in aria-valuenow", (_case, value, expected) => {
    render(<ProgressBar value={value} testId="bar" />);
    expect(screen.getByTestId("bar").getAttribute("aria-valuenow")).toBe(expected);
  });

  test("tone success colors the fill with the status-ok token", () => {
    render(<ProgressBar value={1} tone="success" testId="bar" />);
    const fill = screen.getByTestId("bar").firstElementChild as HTMLElement;
    expect(fill.className).toContain("bg-status-ok");
    expect(fill.className).not.toContain("bg-primary");
  });

  test("NaN (e.g. from done/total with total=0) becomes 0", () => {
    render(<ProgressBar value={Number.NaN} testId="bar" />);
    const bar = screen.getByTestId("bar");
    expect(bar.getAttribute("aria-valuenow")).toBe("0");
    const fill = bar.firstElementChild as HTMLElement;
    expect(fill.style.width).toBe("0%");
  });

  test("className lands on the wrapper, testId and h-2 on the track", () => {
    render(<ProgressBar value={0.5} testId="bar" className="mt-4" />);
    const bar = screen.getByTestId("bar");
    expect(bar.parentElement?.className).toContain("mt-4");
    expect(bar.parentElement?.className).toContain("w-full");
    expect(bar.className).toContain("h-2");
    expect(bar.className).not.toContain("mt-4");
  });

  test("the fill element maps the value to the width", () => {
    render(<ProgressBar value={0.5} testId="bar" />);
    const fill = screen.getByTestId("bar").firstElementChild as HTMLElement;
    expect(fill.style.width).toBe("50%");
  });

  test("passes ariaLabel to the progressbar element", () => {
    render(<ProgressBar value={0.2} ariaLabel="Übernommene Vorschläge" testId="bar" />);
    expect(screen.getByRole("progressbar").getAttribute("aria-label")).toBe(
      "Übernommene Vorschläge",
    );
  });

  test("thin size shrinks the track and uses the border token", () => {
    render(<ProgressBar value={0.2} size="thin" testId="bar" />);
    const track = screen.getByTestId("bar");
    expect(track.className).toContain("h-1");
    expect(track.className).toContain("bg-border");
    expect(track.className).not.toContain("h-2");
  });
});

describe("ProgressList", () => {
  test("a row sub line renders under the bar", () => {
    render(
      <ProgressList
        rows={[
          { id: "1", label: "Baudarlehen", value: "42.000 €", fraction: 0.4, sub: "40 % getilgt" },
        ]}
      />,
    );
    const sub = screen.getByText("40 % getilgt");
    expect(precedes(screen.getByRole("progressbar"), sub)).toBe(true);
  });

  test("fraction null renders no bar", () => {
    render(
      <ProgressList
        rows={[{ id: "1", label: "Users", value: "12 / unlimited", fraction: null }]}
      />,
    );
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  test("tone danger colors bar and value", () => {
    render(
      <ProgressList
        rows={[{ id: "1", label: "Users", value: "5 / 5", fraction: 1, tone: "danger" }]}
      />,
    );
    expect(screen.getByText("5 / 5").className).toContain("text-status-critical");
    expect(screen.getByRole("progressbar").firstElementChild?.className).toContain(
      "bg-status-critical",
    );
  });
});

describe("StepBar", () => {
  const renderSteps = (props: Partial<ComponentProps<typeof StepBar>> = {}) =>
    render(
      <StepBar
        steps={["Basics", "Industry", "Review"]}
        currentIndex={0}
        compactLabel="Compact label"
        testId="steps"
        {...props}
      />,
    );
  const step = (index: number) => screen.getByTestId(`steps-step-${index}`);
  const compact = () => screen.getByTestId("steps-compact");
  const compactStep = (index: number) => screen.getByTestId(`steps-compact-step-${index}`);
  const twoSteps = ["Basics", "Industry"];

  test("renders one step entry per label with a visible title", () => {
    renderSteps();
    expect(step(0).textContent).toContain("Basics");
    expect(step(1).textContent).toContain("Industry");
    expect(step(2).textContent).toContain("Review");
  });

  test("marks only the active step via aria-current", () => {
    renderSteps({ currentIndex: 1 });
    expect(step(0).getAttribute("aria-current")).toBeNull();
    expect(step(1).getAttribute("aria-current")).toBe("step");
    expect(step(2).getAttribute("aria-current")).toBeNull();
  });

  test("completed steps show a checkmark, the others their number", () => {
    renderSteps({ currentIndex: 1 });
    const done = step(0);
    expect(done.querySelector("svg")).not.toBeNull();
    expect(done.textContent).not.toContain("1");

    const current = step(1);
    expect(current.querySelector("svg")).toBeNull();
    expect(current.textContent).toContain("2");

    const upcoming = step(2);
    expect(upcoming.querySelector("svg")).toBeNull();
    expect(upcoming.textContent).toContain("3");
  });

  test("completed steps remain identifiable as completed to screen readers", () => {
    renderSteps({ steps: twoSteps, currentIndex: 1 });
    expect(step(0).textContent).toContain("Done");
  });

  test("with onStepSelect, only completed steps are buttons and navigate back", () => {
    const onStepSelect = mock((_index: number) => {});
    renderSteps({ currentIndex: 1, onStepSelect });
    const done = step(0);
    expect(done.tagName).toBe("BUTTON");
    fireEvent.click(done);
    expect(onStepSelect).toHaveBeenCalledWith(0);

    expect(step(1).tagName).toBe("SPAN");
    expect(step(2).tagName).toBe("SPAN");
  });

  test("without onStepSelect, completed steps remain display-only", () => {
    renderSteps({ steps: twoSteps, currentIndex: 1 });
    expect(step(0).tagName).toBe("SPAN");
  });

  test("narrowLayout steps keeps the row when narrow and hides the label completely", () => {
    renderSteps({
      steps: ["Auto", "Preis", "Fotos", "Kontakt"],
      currentIndex: 1,
      compactLabel: "Schritt 2 von 4 · Preis",
      narrowLayout: "steps",
      compactTestId: "steps-compact",
    });
    const row = screen.getByTestId("steps");
    expect(row.className.split(" ")).not.toContain("hidden");
    expect(row.className).toContain("flex");
    expect(compact().className.split(" ")).toContain("hidden");
    expect(compact().className).not.toContain("sr-only");
  });

  test("without narrowLayout, the step row remains hidden below sm", () => {
    renderSteps({ steps: twoSteps, compactTestId: "steps-compact" });
    expect(screen.getByTestId("steps").className.split(" ")).toContain("hidden");
    expect(compact().className).toContain("sm:hidden");
  });

  const orientations = ["horizontal", "vertical"] as const;

  test.each(orientations)("selectableSteps=all (%s): upcoming chips are buttons", (orientation) => {
    const onStepSelect = mock((_index: number) => {});
    renderSteps({ onStepSelect, selectableSteps: "all", orientation });
    const upcoming = step(2);
    expect(upcoming.tagName).toBe("BUTTON");
    expect(upcoming.textContent).toContain("3");
    expect(upcoming.textContent).not.toContain("Done");
    expect(upcoming.querySelector("svg")).toBeNull();
    fireEvent.click(upcoming);
    expect(onStepSelect).toHaveBeenCalledWith(2);

    const current = step(0);
    expect(current.tagName).toBe("SPAN");
    expect(current.getAttribute("aria-current")).toBe("step");
  });

  test.each(orientations)("doneSteps (%s) override the position", (orientation) => {
    renderSteps({
      currentIndex: 1,
      onStepSelect: () => {},
      doneSteps: [false, false, true],
      selectableSteps: "all",
      orientation,
    });
    const earlier = step(0);
    expect(earlier.textContent).not.toContain("Done");
    expect(earlier.textContent).toContain("1");

    const later = step(2);
    expect(later.textContent).toContain("Done");
    expect(later.querySelector("svg")).not.toBeNull();
    expect(later.tagName).toBe("BUTTON");
  });

  test("doneSteps without selectableSteps: only completed chips are buttons", () => {
    renderSteps({ onStepSelect: () => {}, doneSteps: [false, false, true] });
    expect(step(1).tagName).toBe("SPAN");
    expect(step(2).tagName).toBe("BUTTON");
  });

  test("renders the compactLabel fallback for narrow viewports", () => {
    renderSteps({ compactLabel: "Step 1 of 2 · Basics", compactTestId: "steps-compact" });
    expect(compact().textContent).toBe("Step 1 of 2 · Basics");
  });

  describe("compact picker", () => {
    function renderPicker(onStepSelect: (index: number) => void): void {
      renderSteps({
        currentIndex: 1,
        compactTestId: "steps-compact",
        onStepSelect,
        doneSteps: [true, false, false],
        selectableSteps: "all",
      });
    }

    test("opens a step list, jumps to an upcoming step and collapses", () => {
      const onStepSelect = mock((_index: number) => {});
      renderPicker(onStepSelect);
      const toggle = compact();
      expect(toggle.tagName).toBe("BUTTON");
      expect(toggle.getAttribute("aria-expanded")).toBe("false");
      expect(toggle.getAttribute("aria-controls")).toBeNull();
      expect(screen.queryByTestId("steps-compact-step-0")).toBeNull();

      fireEvent.click(toggle);
      expect(toggle.getAttribute("aria-expanded")).toBe("true");
      const listId = toggle.getAttribute("aria-controls");
      expect(listId).not.toBeNull();
      expect(compactStep(0).closest("ol")?.id).toBe(listId ?? undefined);
      expect(compactStep(0).textContent).toContain("Done");
      expect(compactStep(1).getAttribute("aria-current")).toBe("step");

      fireEvent.click(compactStep(2));
      expect(onStepSelect).toHaveBeenCalledWith(2);
      expect(toggle.getAttribute("aria-expanded")).toBe("false");
      expect(screen.queryByTestId("steps-compact-step-2")).toBeNull();
    });

    test("Escape closes the list and returns focus to the toggle", () => {
      renderPicker(() => {});
      const toggle = compact();
      fireEvent.click(toggle);
      fireEvent.keyDown(compactStep(0), { key: "Escape" });
      expect(toggle.getAttribute("aria-expanded")).toBe("false");
      expect(document.activeElement).toBe(toggle);
    });

    test("without selectableSteps=all the compact label stays plain text", () => {
      renderSteps({ compactTestId: "steps-compact", onStepSelect: () => {} });
      expect(compact().tagName).toBe("P");
    });
  });

  test("the vertical list draws a connector between the markers, none after the last", () => {
    renderSteps({ currentIndex: 1, doneSteps: [true, false, false], orientation: "stacked" });
    const connectors = document.querySelectorAll("[data-kumiko-layout='step-chain-connector']");
    expect(connectors).toHaveLength(2);
  });
});

describe("CollapsibleSection", () => {
  const section = (
    props: Omit<ComponentProps<typeof CollapsibleSection>, "title" | "children"> = {},
  ) => (
    <CollapsibleSection title="Erweitert" {...props}>
      <span>Inhalt</span>
    </CollapsibleSection>
  );

  test("async flipped defaultOpen opens afterward", () => {
    const { rerender, container } = render(section({ defaultOpen: false }));
    const details = container.querySelector("details");
    expect(details?.open).toBe(false);
    rerender(section({ defaultOpen: true }));
    expect(container.querySelector("details")?.open).toBe(true);
  });

  test("a late defaultOpen flip reports the opening once through onOpenChange", async () => {
    const onOpenChange = mock((_open: boolean) => {});
    const { rerender, container } = render(section({ defaultOpen: false, onOpenChange }));
    expect(onOpenChange.mock.calls).toEqual([]);
    rerender(section({ defaultOpen: true, onOpenChange }));
    await waitFor(() => expect(container.querySelector("details")?.open).toBe(true));
    expect(onOpenChange.mock.calls).toEqual([[true]]);
  });

  test("header has the same height as input fields", () => {
    const { container } = render(section());
    expect(container.querySelector("summary")?.className.split(" ")).toContain("min-h-9");
  });

  test("onOpenChange reports opening and closing by the user", async () => {
    const onOpenChange = mock((_open: boolean) => {});
    const { container } = render(section({ onOpenChange }));
    screen.getByText("Inhalt");
    fireEvent.click(screen.getByText("Erweitert"));
    await waitFor(() => expect(onOpenChange.mock.calls).toEqual([[true]]));
    expect(container.querySelector("details")?.open).toBe(true);
    fireEvent.click(screen.getByText("Erweitert"));
    await waitFor(() => expect(onOpenChange.mock.calls).toEqual([[true], [false]]));
    expect(container.querySelector("details")?.open).toBe(false);
  });

  test("toggling without onOpenChange works", async () => {
    const { container } = render(section());
    fireEvent.click(screen.getByText("Erweitert"));
    await waitFor(() => expect(container.querySelector("details")?.open).toBe(true));
  });

  test("defaultOpen does not call onOpenChange on the first render", () => {
    const onOpenChange = mock((_open: boolean) => {});
    const { container } = render(section({ defaultOpen: true, onOpenChange }));
    const details = container.querySelector("details");
    if (!details) throw new Error("details not rendered");
    expect(details.open).toBe(true);
    // Browsers fire toggle after React sets `open` on mount; happy-dom does not.
    fireEvent(details, new Event("toggle"));
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});

describe("SectionCard", () => {
  test("renders title, action slot, and children through the Card primitive", () => {
    render(
      <SectionCard title="Verlauf" action={<button type="button">Range</button>}>
        <span>Body</span>
      </SectionCard>,
    );
    screen.getByText("Verlauf");
    screen.getByRole("button", { name: "Range" });
    screen.getByText("Body");
  });
});

describe("EmptyState", () => {
  test("renders title, description, and CTA", () => {
    render(
      <EmptyState
        title="Noch keine Monitore"
        description="Lege den ersten an."
        action={<button type="button">Neu</button>}
      />,
    );
    screen.getByText("Noch keine Monitore");
    screen.getByRole("button", { name: "Neu" });
  });
});

describe("SectionNavLayout", () => {
  const items = [
    { id: "intro", title: "Intro" },
    { id: "billing", title: "Billing" },
  ];
  const renderSections = (navItems: typeof items) =>
    render(
      <SectionNavLayout items={navItems}>
        <section id="intro">Intro body</section>
        <section id="billing">Billing body</section>
      </SectionNavLayout>,
    );

  test("one nav entry per item, the first active: bold in the foreground colour", () => {
    renderSections(items);
    screen.getByText("Intro body");
    const active = screen.getByTestId("form-section-nav-intro");
    expect(active.getAttribute("aria-current")).toBe("true");
    expect(screen.getByTestId("form-section-nav-billing").getAttribute("aria-current")).toBeNull();
    expect(classesOf(active)).toContain("text-foreground");
    expect(classesOf(active)).toContain("border-foreground");
    expect(classesOf(active)).toContain("font-semibold");
    expect(classesOf(active)).not.toContain("text-primary");
  });

  test("renders no navigation without items", () => {
    renderSections([]);
    expect(screen.queryByTestId("form-section-nav")).toBeNull();
  });
});

const feedRows: FeedRow[] = [
  { id: "r1", primary: "First row", trailing: "3 min" },
  { id: "r2", primary: "Second row" },
];

describe("FeedList", () => {
  test("renders one list item per row with primary text", () => {
    render(<FeedList rows={feedRows} testId="feed" />);
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    screen.getByText("First row");
    screen.getByText("Second row");
  });

  test("renders trailing content only when defined", () => {
    render(<FeedList rows={feedRows} testId="feed" />);
    screen.getByText("3 min");
    const items = screen.getAllByRole("listitem");
    expect(items[0]?.textContent).toContain("3 min");
    expect(items[1]?.textContent).not.toContain("min");
  });

  test("renders the empty state when there are no rows", () => {
    render(<FeedList rows={[]} testId="feed" emptyContent={<p>Nothing here</p>} />);
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    screen.getByText("Nothing here");
  });
});

describe("MobileTopBar", () => {
  test("list state shows label, chip and actions without a back button", () => {
    render(
      <MobileTopBar
        label="Posteingang · 1 von 5 offen"
        status={{ label: "KI an", tone: "accent" }}
        actions={<button type="button">Menü</button>}
      />,
    );
    screen.getByText("Posteingang · 1 von 5 offen");
    screen.getByText("KI an");
    screen.getByRole("button", { name: "Menü" });
    expect(screen.queryByTestId("mobile-top-bar-back")).toBeNull();
  });

  test("reader state back button is named by its label and fires onClick", () => {
    const onBack = mock(() => {});
    render(<MobileTopBar label="Heizung kalt" back={{ label: "Zur Liste", onClick: onBack }} />);
    fireEvent.click(screen.getByRole("button", { name: "Zur Liste" }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  test("label is not a heading, the screen owns the h1", () => {
    render(<MobileTopBar label="Posteingang" />);
    expect(screen.queryByRole("heading")).toBeNull();
  });

  test("is hidden from md upwards", () => {
    render(<MobileTopBar label="Posteingang" />);
    expect(screen.getByTestId("mobile-top-bar").className).toContain("md:hidden");
  });
});

describe("AttachmentCard", () => {
  test("shows name and meta", () => {
    render(<AttachmentCard name="vertrag.pdf" meta="PDF, 4 Seiten" kind="pdf" testId="card" />);
    screen.getByText("vertrag.pdf");
    screen.getByText("PDF, 4 Seiten");
  });

  test("href renders a new-tab anchor", () => {
    render(<AttachmentCard name="a.pdf" href="/files/a.pdf" />);
    const link = screen.getByText("View original");
    expect(link.tagName).toBe("A");
    expect(link.getAttribute("href")).toBe("/files/a.pdf");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noopener");
  });

  test("onOpen without href renders a button that calls it", () => {
    const onOpen = mock(() => {});
    render(<AttachmentCard name="a.pdf" onOpen={onOpen} />);
    const button = screen.getByText("View original");
    expect(button.tagName).toBe("BUTTON");
    fireEvent.click(button);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  test("thumbnailUrl renders an image, otherwise the kind icon", () => {
    const { container, rerender } = render(
      <AttachmentCard name="a.jpg" kind="image" thumbnailUrl="/t.png" />,
    );
    expect(container.querySelector("img")?.getAttribute("src")).toBe("/t.png");
    rerender(<AttachmentCard name="a.jpg" kind="image" />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("svg")).toBeTruthy();
  });
});

describe("Heading and Banner", () => {
  test("group heading is 16px semibold without uppercase", () => {
    render(
      <Heading variant="group" testId="heading">
        Group
      </Heading>,
    );
    expect(classesOf("heading")).toContain("text-base");
    expect(classesOf("heading")).toContain("font-semibold");
    expect(classesOf("heading")).not.toContain("uppercase");
  });

  test("banner renders the icon and strong parts without markup strings", () => {
    const parts = [{ text: "Please " }, { text: "back up", strong: true }];
    render(<Banner variant="warning" icon="alert-triangle" parts={parts} testId="banner" />);
    const banner = screen.getByTestId("banner");
    expect(banner.querySelector("svg")).not.toBeNull();
    expect(banner.querySelector("strong")?.textContent).toBe("back up");
    expect(banner.textContent).toBe("Please back up");
  });

  test("banner actions sit right of the text by default", () => {
    render(
      <Banner testId="banner" title="Failed" actions={<Button>Retry</Button>}>
        Text
      </Banner>,
    );
    const banner = screen.getByTestId("banner");
    expect(banner.querySelector(":scope > [data-slot=actions]")).not.toBeNull();
  });

  test("actionsPlacement below puts the actions inside the text column", () => {
    render(
      <Banner
        testId="banner"
        title="Failed"
        actions={<Button>Retry</Button>}
        actionsPlacement="below"
      >
        Text
      </Banner>,
    );
    const banner = screen.getByTestId("banner");
    expect(banner.querySelector(":scope > [data-slot=actions]")).toBeNull();
    expect(banner.querySelector(":scope > div > [data-slot=actions]")).not.toBeNull();
  });
});

describe("Button", () => {
  test.each([
    ["size sm is compact", { size: "sm" as const }, "h-8"],
    ["width full stretches", { width: "full" as const }, "w-full"],
  ])("%s", (_case, props, expected) => {
    render(
      <Button {...props} onClick={() => {}}>
        Upgrade
      </Button>,
    );
    expect(classesOf(screen.getByRole("button", { name: "Upgrade" }))).toContain(expected);
  });

  test("ariaLabel gives icon-only buttons an accessible name", () => {
    render(
      <Button size="icon" ariaLabel="Entfernen" onClick={() => {}}>
        ✕
      </Button>,
    );
    screen.getByRole("button", { name: "Entfernen" });
  });
});

describe("Link rel and target", () => {
  const { Link } = defaultPrimitives;

  test.each([
    ["defaults to noopener noreferrer", {}, "noopener noreferrer"],
    ["keeps an explicit value", { rel: "nofollow" }, "nofollow"],
  ])("with target _blank, rel %s", (_case, props, expected) => {
    render(
      <Link href="https://example.test" target="_blank" testId="link" {...props}>
        Extern
      </Link>,
    );
    expect(screen.getByTestId("link").getAttribute("rel")).toBe(expected);
  });

  test("without target no rel is set, and rel alone passes through", () => {
    render(
      <>
        <Link href="/intern" testId="plain">
          Intern
        </Link>
        <Link href="/intern" rel="prev" testId="prev">
          Zurück
        </Link>
      </>,
    );
    expect(screen.getByTestId("plain").hasAttribute("rel")).toBe(false);
    expect(screen.getByTestId("prev").getAttribute("rel")).toBe("prev");
  });
});
