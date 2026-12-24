// Building blocks of a record page as the board draws them: steps, photo grid, metrics, banner,
// card with inline header, summary, tabs and the briefing text. Many differ between phone and desktop.

import { describe, expect, test } from "bun:test";
import type { ComponentProps, ReactElement } from "react";
import { readNotice } from "../../app/projection-detail-guidance-data.ts";
import { DashboardBodyProvider } from "../../index.ts";
import { WebDashboardBody } from "../app/dashboard-body.tsx";
import { DefaultCard } from "../primitives/card.tsx";
import { defaultPrimitives } from "../primitives/index.tsx";
import { DefaultMetric } from "../primitives/metric.tsx";
import { DefaultPhotoGrid } from "../primitives/photo-grid.tsx";
import { DefaultRecordSteps } from "../primitives/record-steps.tsx";
import { DefaultRecordSummary } from "../primitives/record-summary.tsx";
import { DefaultTabs } from "../primitives/tabs.tsx";
import { StatCard } from "../widgets/stat.tsx";
import { absent, byId, PHONE, WIDE } from "./_table-stage.tsx";
import {
  fireEvent,
  mountScreen,
  precedes,
  render,
  restoreViewportWidthAfterEach,
  screen,
  setViewportWidth,
  within,
} from "./test-utils.tsx";

const { Banner } = defaultPrimitives;

restoreViewportWidthAfterEach();

function renderAt(width: number, view: ReactElement) {
  setViewportWidth(width);
  return render(view);
}

/** The class text of the element around this text. */
const classAround = (text: string) => screen.getByText(text).parentElement?.className;

describe("record steps", () => {
  type StepsProps = ComponentProps<typeof DefaultRecordSteps>;
  const mountSteps = (width: number, items: StepsProps["items"], extra: Partial<StepsProps> = {}) =>
    renderAt(
      width,
      <DefaultRecordSteps
        title="Steps"
        emptyLabel="none"
        reasonLabel="Why"
        items={items}
        testId="s"
        {...extra}
      />,
    );
  const later = <button type="button">Later</button>;
  const step = (id: string) => byId(`record-step-${id}`);

  test("done steps lead with a check, open ones with a circle, plain steps with nothing", () => {
    const items = [
      { id: "a", title: "Done one", done: true },
      { id: "b", title: "Open one", done: false },
      { id: "c", title: "Plain one" },
    ];
    mountSteps(WIDE, items, { inTab: true });
    const icons = ["a", "b", "c"].map((id) =>
      step(id).querySelector("[data-slot=step-icon]")?.getAttribute("data-done"),
    );
    expect(icons).toStrictEqual(["true", "false", undefined]);
  });

  test("the rows are divided; the hidden-steps toggle is a row in link colour, no counter", () => {
    const items = ["a", "b", "c"].map((id) => ({ id, title: id }));
    const labels = { moreLabel: (count: number) => `${count} more steps`, lessLabel: "Fewer" };
    mountSteps(PHONE, items, { narrowLimit: 1, count: 3, ...labels });
    expect(byId("s-toggle").textContent).toBe("2 more steps");
    expect(byId("s-toggle").className).toContain("text-primary");
    expect(step("a").parentElement?.className).toContain("divide-y");
    expect(absent("s-count")).toBe(true);
  });

  test("the main action is 36px high; further ones are small grey chips that wrap", () => {
    const actions = <button type="button">Go</button>;
    mountSteps(WIDE, [{ id: "a", title: "Call", actions, moreActions: later }]);
    expect(classAround("Go")).toContain("[&_button]:h-9");
    expect(classAround("Later")).toContain("text-[12.5px]");
    expect(classAround("Later")).toContain("flex-wrap");
    expect(classAround("Later")).not.toContain("grid-cols-2");
  });

  test.each([
    ["phone", PHONE],
    ["desktop", WIDE],
  ])("on a %s further actions stand in their own labelled row", (_name, width) => {
    mountSteps(width, [{ id: "a", title: "One", moreActions: later }], { moreActionsLabel: "Or" });
    const row = byId("record-step-a-more-actions");
    expect(within(row).getByRole("button").textContent).toBe("Later");
    expect(row.className).not.toContain("hidden");
    expect(byId("record-step-a-more-actions-label").textContent).toBe("Or");
  });

  test("the info toggle exists only with a reason", () => {
    const withReason = { id: "a", title: "With", reason: "Because", moreActions: later };
    mountSteps(WIDE, [withReason, { id: "b", title: "Without" }]);
    expect(step("a").querySelector("[aria-expanded]")).not.toBeNull();
    expect(step("b").querySelector("[aria-expanded]")).toBeNull();
  });

  test.each([
    ["below sm the short title replaces the title", PHONE, "Remind"],
    ["from sm the full title shows", WIDE, "Send the first reminder"],
  ])("narrowTitle: %s", (_name, width, expected) => {
    mountSteps(width, [{ id: "a", title: "Send the first reminder", narrowTitle: "Remind" }]);
    const titles = screen.getAllByText(/^(Remind|Send the first reminder)$/);
    expect(titles.map((title) => title.textContent)).toEqual([expected]);
  });
});

describe("photo grid", () => {
  type Tile = ComponentProps<typeof DefaultPhotoGrid>["tiles"][number];
  const mountTiles = (...tiles: Tile[]) => render(<DefaultPhotoGrid testId="grid" tiles={tiles} />);

  test("two columns on a phone, three from md, caption in foreground", () => {
    mountTiles({ id: "a", caption: "Kitchen" });
    const grid = byId("grid").className;
    expect(grid).toContain("[grid-template-columns:repeat(2,minmax(0,1fr))]");
    expect(grid).toContain("md:[grid-template-columns:repeat(3,minmax(0,1fr))]");
    expect(grid).not.toContain("lg:[grid-template-columns:repeat(4");
    expect(screen.getByText("Kitchen").className).toContain("text-foreground");
    const thumb = byId("grid-tile-a").querySelector('[class*="aspect-"]');
    expect([...(thumb?.classList ?? [])]).toEqual(
      expect.arrayContaining(["aspect-[3/2]", "md:aspect-[2/1]", "object-cover"]),
    );
  });

  test("a tile shows its badge on the image and the caption below", () => {
    mountTiles({ id: "a", imageId: "f1", caption: "Front", badge: "Blurry" }, { id: "b" });
    const badge = (id: string) => byId(`grid-tile-${id}`).querySelector("[data-slot=photo-badge]");
    expect(badge("a")?.textContent).toBe("Blurry");
    expect(badge("a")?.className).toContain("text-status-warn");
    expect(byId("grid-tile-a").textContent).toContain("Front");
    expect(badge("b")).toBeNull();
  });

  test("caption and actions share one row, caption first, actions pushed right", () => {
    const actions = <button type="button">Remove</button>;
    mountTiles({ id: "a", imageId: "f1", caption: "Front", actions });
    const caption = screen.getByText("Front");
    const row = caption.parentElement;
    expect(row?.className).toContain("flex-wrap");
    expect(row?.className).not.toContain("flex-col");
    expect(row?.firstElementChild === caption).toBe(true);
    expect(classAround("Remove")).toContain("ml-auto");
    expect(screen.getByText("Remove").parentElement?.parentElement === row).toBe(true);
  });

  const imageUrl = "https://example.com/a.jpg";

  test("a tile with imageUrl shows the image, title, meta and an italic text", () => {
    mountTiles({ id: "a", imageUrl, title: "Front door", meta: "Level 2", text: "Looks stuck" });
    expect(byId("grid-tile-a").querySelector("img")?.getAttribute("src")).toBe(imageUrl);
    expect(screen.getByText("Front door").getAttribute("data-slot")).toBe("photo-title");
    expect(screen.getByText("Level 2").getAttribute("data-slot")).toBe("photo-meta");
    expect(screen.getByText("Looks stuck").className).toContain("italic");
  });

  test("an image that fails to load becomes the placeholder", () => {
    mountTiles({ id: "a", imageUrl });
    fireEvent.error(byId("grid-tile-a").querySelector("img") ?? document);
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector("svg")).not.toBeNull();
  });
});

describe("metric tiles", () => {
  const SUB = "0 of 2,850.00";
  const NARROW_SUB = "of 2,850";
  const deposit = { label: "Deposit", value: "0", sub: SUB, narrowSub: NARROW_SUB, testId: "m" };

  test.each([
    ["below sm the narrow sub line replaces the regular one", PHONE, NARROW_SUB],
    ["from sm the regular sub line stays", WIDE, SUB],
  ])("%s", (_name, width, expected) => {
    renderAt(width, <DefaultMetric {...deposit} />);
    expect(byId("m-sub").textContent).toBe(expected);
  });

  test("in a tile the short sub stands beside the value, the long one below it", () => {
    const { unmount } = renderAt(PHONE, <DefaultMetric tile {...deposit} />);
    expect(screen.getByText(NARROW_SUB).closest("[data-kumiko-layout]")).toBeNull();
    unmount();
    renderAt(WIDE, <DefaultMetric tile {...deposit} />);
    const ownLine = screen.getByText(SUB).closest("[data-kumiko-layout='stat-card-sub']");
    expect(ownLine?.textContent).toBe(SUB);
    expect(byId("m").classList.contains("bg-background")).toBe(false);
  });

  test("an inset tile uses the page background without shadow", () => {
    render(<StatCard label="Open" value="4" tone="warn" inset testId="tile" />);
    expect([...byId("tile").classList]).toEqual(
      expect.arrayContaining(["bg-background", "shadow-none", "border-l-status-warn"]),
    );
  });
});

describe("banner narrowTitle and narrowText", () => {
  const mountBanner = (width: number) =>
    renderAt(
      width,
      <Banner
        variant="warning"
        inline
        title="Payment overdue since 3 March"
        narrowTitle="Overdue"
        narrowText="Pay now"
        parts={[{ text: "Structured rest" }]}
        testId="b"
      >
        The tenant has not paid the rent for March.
      </Banner>,
    );
  const pieces = ["Overdue", "Pay now", "Payment overdue", "The tenant", "Structured rest"];
  const shownPieces = () => pieces.filter((piece) => byId("b").textContent?.includes(piece));

  test("below sm they replace title and text, and the text stays visible", () => {
    mountBanner(PHONE);
    expect(shownPieces()).toEqual(["Overdue", "Pay now"]);
    expect(screen.getByText("Pay now").className).not.toContain("max-sm:hidden");
  });

  test("from sm title and text are unchanged", () => {
    mountBanner(WIDE);
    expect(shownPieces()).toEqual(["Payment overdue", "The tenant", "Structured rest"]);
  });

  test("a notice passes its short forms on and ignores malformed ones", () => {
    const short = { narrowTitle: "Short", narrowText: "Brief" };
    expect(readNotice({ title: "Full", ...short })).toMatchObject(short);
    const malformed = readNotice({ title: "Full", narrowTitle: 4, narrowText: "" });
    expect(malformed).toMatchObject({ title: "Full" });
    expect(malformed?.narrowTitle).toBeUndefined();
    expect(malformed?.narrowText).toBeUndefined();
  });
});

describe("card with inline header", () => {
  const mountCard = (slots: ComponentProps<typeof DefaultCard>["slots"]) =>
    render(
      <DefaultCard slots={slots} options={{ headerLayout: "inline" }}>
        body
      </DefaultCard>,
    );
  const headerContent = <span>Chips</span>;

  test("title and subtitle share one row and the header draws no divider", () => {
    mountCard({ title: "Re-letting", subtitle: "Step 4 of 6" });
    const row = screen.getByText("Re-letting").parentElement;
    expect(screen.getByText("Step 4 of 6").parentElement === row).toBe(true);
    expect(row?.className).toContain("items-baseline");
    expect(row?.className).not.toContain("border-b");
  });

  test("headerContent without title renders without an empty title row", () => {
    mountCard({ headerContent });
    expect(screen.getByText("Chips").parentElement?.children).toHaveLength(1);
  });

  test("headerContent sits below the title row", () => {
    mountCard({ title: "Re-letting", headerContent });
    const title = screen.getByText("Re-letting");
    const chips = screen.getByText("Chips");
    expect(precedes(title, chips)).toBe(true);
    expect(chips.parentElement === title.parentElement?.parentElement).toBe(true);
  });
});

test("the summary is a heading-face sentence with the primary stripe at the left", () => {
  render(<DefaultRecordSummary text="Vacant since July." tone="accent" testId="sum" />);
  expect(byId("sum").className).toContain("font-heading");
  expect(byId("sum").className).toContain("border-l-[3px]");
});

test("the tab strip scrolls sideways; a count is a pill, a badge a text mark", () => {
  const items = [
    { id: "a", label: "Overview", badge: "New" },
    { id: "b", label: "Contracts", count: 2 },
  ];
  render(<DefaultTabs items={items} activeId="b" onSelect={() => {}} testId="tabs" />);
  expect(byId("tabs-b-count").className).toContain("rounded-full");
  expect(byId("tabs-a-badge").textContent).toBe("New");
  expect(absent("tabs-b-badge")).toBe(true);
  const strip = byId("tabs-b").parentElement?.parentElement;
  expect(strip?.className).toContain("overflow-x-auto");
});

test("a briefing's lead sentence has the heading face, the hint under it is the dated line", async () => {
  mountScreen(
    {
      id: "today",
      type: "dashboard",
      panels: [
        {
          kind: "text",
          id: "briefing",
          blocks: [
            { kind: "paragraph", text: "Good morning.", emphasis: "lead" },
            { kind: "hint", text: "Tuesday · as of 06:00" },
          ],
        },
      ],
    },
    {
      frame: (view) => (
        <DashboardBodyProvider value={WebDashboardBody}>{view}</DashboardBodyProvider>
      ),
    },
  );
  const panel = within(await screen.findByTestId("dashboard-panel-briefing"));
  expect(panel.getByText("Good morning.").className).toContain("font-heading");
  expect(panel.getByText("Tuesday · as of 06:00").className).toContain("text-[11.5px]");
});
