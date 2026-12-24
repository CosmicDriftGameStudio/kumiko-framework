// StepList: progress, step states, links and tags, folding, header and footer, selection.
import { afterEach, describe, expect, mock, test } from "bun:test";
import { type ComponentProps, type ReactNode, useState } from "react";
import { fireEvent, render, screen, within } from "../../__tests__/test-utils.tsx";
import { StepList, type StepListItem } from "../step-list.tsx";
import { stubsRestoredAfterEach } from "./_widget-stage.tsx";

const stubProperty = stubsRestoredAfterEach();
const onReview = mock(() => {});

const heatingSteps: readonly StepListItem[] = [
  {
    id: "case",
    title: "Vorgang „Heizungsausfall Whg. 3“",
    status: "done",
    meta: "Angelegt von dir, Mo 09:05",
    link: { label: "Öffnen", href: "/cases/heizungsausfall" },
    actions: [{ id: "never", label: "Nie sichtbar", onClick: () => {} }],
  },
  {
    id: "order",
    title: "Neuer Auftrag an Heizung Schulz GmbH",
    description: "Notdienst heute, Zugang über Hausmeister.",
    status: "open",
    tags: [{ label: "Sendet eine Mail", tone: "accent" }],
    actions: [
      { id: "review", label: "Prüfen", variant: "primary", onClick: onReview },
      { id: "reject", label: "Ablehnen", variant: "ghost", onClick: () => {} },
    ],
  },
  {
    id: "reply",
    title: "Antwort an Anna Schneider",
    status: "locked",
    lockedReason: "Auftrag",
  },
  { id: "old", title: "Alter Auftrag stornieren", status: "rejected" },
];

const plan = (props: Partial<ComponentProps<typeof StepList>> = {}) => (
  <StepList title="Plan" steps={heatingSteps} {...props} />
);
const stepRow = (id: string) => within(screen.getByTestId(`step-${id}`));
const checkboxOf = (title: string) => screen.getByRole("checkbox", { name: `Select “${title}”` });

describe("StepList", () => {
  test("progress counts done steps and leaves rejected ones out of the total", () => {
    render(plan());
    screen.getByText("1 of 3 done");
    const bar = screen.getByRole("progressbar");
    expect(bar.getAttribute("aria-valuenow")).toBe("33");
    expect(bar.getAttribute("aria-valuemin")).toBe("0");
    expect(bar.getAttribute("aria-valuemax")).toBe("100");
  });

  test("actions render only for open steps and fire their handler", () => {
    render(plan());
    expect(screen.queryByText("Nie sichtbar")).toBeNull();
    fireEvent.click(screen.getByText("Prüfen"));
    expect(onReview).toHaveBeenCalledTimes(1);
    screen.getByText("Ablehnen");
  });

  test("locked step shows the waiting tag once and names its icon after the reason", () => {
    render(plan());
    expect(stepRow("reply").getAllByText("Waiting for: Auftrag").length).toBe(1);
    const icon = stepRow("reply").getByRole("img");
    expect(icon.getAttribute("aria-label")).toBe("Waiting for: Auftrag");
  });

  test("a history tag reads after what the step waits for, other tags before it", () => {
    const changedReply: StepListItem = {
      id: "changed",
      title: "Antwort an Anna Schneider",
      status: "locked",
      lockedReason: "Auftrag",
      tags: [
        { label: "Gerade geändert", tone: "ok", afterWaiting: true },
        { label: "Sendet eine Mail", tone: "accent" },
      ],
    };
    render(plan({ steps: [changedReply] }));
    const labels = stepRow("changed")
      .getAllByText(/Gerade geändert|Sendet eine Mail|Waiting for: Auftrag/)
      .map((node) => node.textContent);
    expect(labels).toEqual(["Sendet eine Mail", "Waiting for: Auftrag", "Gerade geändert"]);
  });

  test("a tag too long for the column is cut and keeps its full text as tooltip", () => {
    render(plan());
    const tag = stepRow("reply").getByText("Waiting for: Auftrag");
    expect(tag.className).toContain("truncate");
    expect(tag.closest("[title]")?.getAttribute("title")).toBe("Waiting for: Auftrag");
  });

  test("rejected step is struck through and muted, its icon a neutral grey disc", () => {
    render(plan());
    const title = screen.getByTestId("step-old-title");
    expect(title.className).toContain("line-through");
    expect(title.className).toContain("text-muted-foreground");
    const icon = stepRow("old").getByRole("img");
    expect(icon.className).toContain("bg-border-row");
    expect(icon.className).toContain("text-foreground-secondary");
    expect(icon.className).not.toContain("text-status-bad");
  });

  test("a done step shows its trailing link and meta line, an open one its tag", () => {
    render(plan());
    const link = stepRow("case").getByText("Öffnen").closest("a");
    expect(link?.getAttribute("href")).toBe("/cases/heizungsausfall");
    stepRow("case").getByText("Angelegt von dir, Mo 09:05");
    screen.getByText("Sendet eine Mail");
  });

  test("a link placed below sits in the text column and fires, a trailing one does not", () => {
    const onUndo = mock(() => {});
    const rejected: StepListItem = {
      id: "reply",
      title: "Antwort an Jonas Weber",
      status: "rejected",
      link: { label: "Ablehnung zurücknehmen", onClick: onUndo, placement: "below" },
    };
    render(plan({ steps: [rejected, ...heatingSteps.slice(0, 1)] }));
    const below = screen.getByText("Ablehnung zurücknehmen");
    const textColumn = screen.getByTestId("step-reply-title").parentElement;
    expect(textColumn?.contains(below)).toBe(true);
    fireEvent.click(below);
    expect(onUndo).toHaveBeenCalledTimes(1);
    const trailing = stepRow("case").getByText("Öffnen");
    expect(screen.getByTestId("step-case-title").parentElement?.contains(trailing)).toBe(false);
  });

  test("sources render as links under the step and fire their callback", () => {
    const onSource = mock(() => {});
    const deposit: StepListItem = {
      id: "deposit",
      title: "Kaution 2.850,00 € in drei Raten",
      status: "open",
      sources: [{ label: "Quelle: Seite 3, § 5", onClick: onSource }],
    };
    render(plan({ steps: [deposit] }));
    fireEvent.click(screen.getByText("Quelle: Seite 3, § 5"));
    expect(onSource).toHaveBeenCalledTimes(1);
  });

  test("only the highlighted step carries the warm background and aria-current", () => {
    const steps: readonly StepListItem[] = [
      { id: "a", title: "A", status: "open", highlighted: true },
      { id: "b", title: "B", status: "open" },
    ];
    render(plan({ steps }));
    const highlighted = screen.getByTestId("step-a");
    expect(highlighted.className).toContain("bg-status-warn-surface");
    expect(highlighted.getAttribute("aria-current")).toBe("step");
    expect(screen.getByTestId("step-b").className).not.toContain("bg-status-warn-surface");
    expect(screen.getByTestId("step-b").getAttribute("aria-current")).toBeNull();
  });

  test("empty plan shows the empty content and 0 of 0", () => {
    render(plan({ steps: [], emptyContent: <p>Kein Vorschlag</p> }));
    expect(screen.queryAllByText("Kein Vorschlag")).toHaveLength(1);
    screen.getByText("0 of 0 done");
  });
});

describe("StepList folding", () => {
  test("collapsedAfter hides the rest behind a 'more steps' button that expands", () => {
    render(plan({ collapsedAfter: 2 }));
    expect(screen.queryByTestId("step-reply")).toBeNull();
    fireEvent.click(screen.getByText("and 2 more steps"));
    screen.getByTestId("step-reply");
    expect(screen.queryByText("and 2 more steps")).toBeNull();
  });

  // happy-dom lays nothing out: every row reports 50px, the list gets the given height.
  function renderFolding(listHeight: number): void {
    stubProperty(HTMLElement.prototype, "offsetHeight", { get: () => 50 });
    stubProperty(HTMLElement.prototype, "clientHeight", {
      get(this: HTMLElement) {
        return this.tagName === "OL" ? listHeight : 0;
      },
    });
    render(plan({ fill: true, collapsedAfter: 1, collapseWhen: "overflow" }));
  }

  test("collapseWhen=overflow shows every step while they fit the list's height", () => {
    renderFolding(400);
    screen.getByTestId("step-old");
    expect(screen.queryByTestId("step-list-more")).toBeNull();
  });

  test("collapseWhen=overflow folds to the steps that fit beside the 'more' row", () => {
    renderFolding(150);
    screen.getByTestId("step-case");
    screen.getByTestId("step-order");
    expect(screen.queryByTestId("step-reply")).toBeNull();
    screen.getByText("and 2 more steps");
  });
});

describe("StepList header, footer and frame", () => {
  test("footer actions render and fire", () => {
    const onRejectAll = mock(() => {});
    render(
      plan({
        footerActions: [
          { id: "reject-all", label: "Alle ablehnen", variant: "ghost", onClick: onRejectAll },
          { id: "next", label: "Nächsten prüfen", variant: "primary", onClick: () => {} },
        ],
      }),
    );
    fireEvent.click(screen.getByText("Alle ablehnen"));
    expect(onRejectAll).toHaveBeenCalledTimes(1);
    screen.getByText("Nächsten prüfen");
  });

  test("phoneCard frames the steps on a phone only, the desktop panel keeps its rows", () => {
    const { rerender } = render(plan());
    const steps = (): string => screen.getByTestId("step-case").parentElement?.className ?? "";
    expect(steps()).not.toContain("max-md:border");
    rerender(plan({ phoneCard: true }));
    expect(steps()).toContain("max-md:border");
    expect(steps()).toContain("max-md:bg-card");
    expect(screen.getByTestId("step-list").className).toContain("max-md:rounded-md");
    expect(screen.getByRole("progressbar").closest(".max-md\\:hidden")).not.toBeNull();
  });

  test("phoneCard reads the waiting reason as plain text on a phone, a badge on desktop", () => {
    const waitingBadge = (): string =>
      stepRow("reply").getByText("Waiting for: Auftrag").parentElement?.className ?? "";
    const { rerender } = render(plan());
    expect(waitingBadge()).not.toContain("max-md:bg-transparent");
    rerender(plan({ phoneCard: true }));
    expect(waitingBadge()).toContain("max-md:bg-transparent");
    expect(waitingBadge()).toContain("rounded-full");
  });

  test("done step icon uses the ok token and fill stretches the list to its container", () => {
    const { rerender } = render(plan());
    const doneIcon = stepRow("case").getByRole("img");
    expect(doneIcon.className).toContain("bg-status-ok");
    expect(doneIcon.className).not.toContain("bg-primary");
    expect(screen.getByTestId("step-list").className).not.toContain("h-full");
    rerender(plan({ fill: true }));
    expect(screen.getByTestId("step-list").className).toContain("h-full");
  });

  test("status badge and subtitle render in the header and are absent by default", () => {
    const subtitle = "Abgeschlossen von dir am 27.10.";
    const { rerender } = render(plan());
    expect(screen.queryByTestId("step-list-status")).toBeNull();
    expect(screen.queryByTestId("step-list-subtitle")).toBeNull();
    rerender(plan({ status: { label: "Erledigt", tone: "ok" }, subtitle }));
    expect(screen.getByTestId("step-list-status").textContent).toContain("Erledigt");
    expect(screen.getByTestId("step-list-subtitle").textContent).toBe(subtitle);
  });

  test("progress count keeps only the count, none hides count and bar", () => {
    const { rerender } = render(plan());
    screen.getByTestId("step-list-progress");
    expect(screen.queryByRole("progressbar")).not.toBeNull();
    rerender(plan({ progress: "count" }));
    expect(screen.getByTestId("step-list-progress").textContent).toBe("1 of 3 done");
    expect(screen.queryByRole("progressbar")).toBeNull();
    rerender(plan({ progress: "none" }));
    expect(screen.queryByTestId("step-list-progress")).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });
});

const onAccept = mock((_ids: readonly string[]) => {});

const selectionSteps: readonly StepListItem[] = [
  { id: "order", title: "Auftrag", status: "open" },
  { id: "reply", title: "Antwort", status: "open", dependsOn: ["order"] },
  {
    id: "iban",
    title: "Überweisung",
    status: "open",
    selectable: { kind: "missing-input", reason: "IBAN fehlt" },
  },
  { id: "money", title: "Zahlung", status: "open", selectable: { kind: "none" } },
  { id: "done", title: "Erledigt", status: "done" },
];

function Controlled(): ReactNode {
  const [selectedIds, setSelectedIds] = useState<readonly string[]>([]);
  return (
    <StepList
      title="Plan"
      steps={selectionSteps}
      footerActions={[{ id: "all", label: "Alles prüfen", onClick: () => {} }]}
      selection={{
        selectedIds,
        onSelectionChange: setSelectedIds,
        actions: [{ id: "accept", label: "Ausgewählte übernehmen", onClick: onAccept }],
      }}
    />
  );
}

describe("StepList selection", () => {
  afterEach(() => onAccept.mockClear());

  test("selecting a dependent step checks its prerequisite and tags it", () => {
    render(<Controlled />);
    fireEvent.click(checkboxOf("Antwort"));
    const order = checkboxOf("Auftrag");
    expect(order.getAttribute("aria-checked")).toBe("true");
    stepRow("order").getByText("Also selected: needed for Antwort");
    screen.getByText("2 selected, 1 waiting for input");
  });

  test("a single selected step reads in the singular", () => {
    render(<Controlled />);
    fireEvent.click(checkboxOf("Auftrag"));
    screen.getByText("1 selected, 1 waiting for input");
  });

  test("a step missing input has a disabled checkbox and the tag", () => {
    render(<Controlled />);
    const checkbox = checkboxOf("Überweisung");
    expect(checkbox.hasAttribute("disabled")).toBe(true);
    expect(checkbox.getAttribute("title")).toBe("IBAN fehlt");
    stepRow("iban").getByText("Input missing");
  });

  test("steps that cannot be selected get no checkbox", () => {
    render(<Controlled />);
    expect(stepRow("money").queryByRole("checkbox")).toBeNull();
    expect(stepRow("done").queryByRole("checkbox")).toBeNull();
  });

  test("shows the empty count text before anything is selected", () => {
    render(<Controlled />);
    screen.getByText("Nothing selected, 1 waiting for input");
    screen.getByText("Alles prüfen");
  });

  test("footer shows the selection actions with the count and passes ids in list order", () => {
    render(<Controlled />);
    fireEvent.click(checkboxOf("Antwort"));
    expect(screen.queryByText("Alles prüfen")).toBeNull();
    fireEvent.click(screen.getByText("Ausgewählte übernehmen (2)"));
    expect(onAccept).toHaveBeenCalledWith(["order", "reply"]);
  });

  test("select all checks every selectable step and a second click clears", () => {
    render(<Controlled />);
    const all = screen.getByRole("checkbox", { name: "Select all" });
    fireEvent.click(all);
    screen.getByText("Ausgewählte übernehmen (2)");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select all" }));
    screen.getByText("Alles prüfen");
  });

  test("without selection no checkbox renders", () => {
    render(plan({ steps: selectionSteps }));
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
  });
});

const planSteps: readonly StepListItem[] = [
  { id: "case", title: "Vorgang anlegen", description: "Küche tropft", status: "open" },
  {
    id: "order",
    title: "Auftrag an Sanitär",
    status: "open",
    tags: [{ label: "mittel", tone: "warn", side: true }],
    link: { label: "Vorschau", onClick: () => {} },
  },
  { id: "done", title: "Erledigt", status: "done" },
];

const onReviewEach = mock((_ids: readonly string[]) => {});

function CompactPlan(): ReactNode {
  const [selectedIds, setSelectedIds] = useState<readonly string[]>([]);
  return (
    <StepList
      title="Plan"
      steps={planSteps}
      progress="total"
      footerNote="Nichts wird ohne dich gespeichert."
      selection={{
        compact: true,
        selectedIds,
        onSelectionChange: setSelectedIds,
        actions: [
          {
            id: "approve",
            label: "freigeben",
            variant: "primary",
            labelForCount: (count) => `${count} Schritte freigeben`,
            onClick: onAccept,
          },
          { id: "each", label: "Einzeln prüfen", ignoresSelection: true, onClick: onReviewEach },
        ],
      }}
    />
  );
}

describe("StepList compact selection", () => {
  afterEach(() => onAccept.mockClear());

  test("leaves out the select-all row, selectable rows show the checkbox as their icon", () => {
    render(<CompactPlan />);
    expect(screen.queryByTestId("step-list-select-all")).toBeNull();
    expect(stepRow("case").queryByRole("img")).toBeNull();
    stepRow("case").getByRole("checkbox");
    stepRow("done").getByRole("img");
  });

  test("selection actions stay visible at 0 and a labelForCount action is disabled there", () => {
    render(<CompactPlan />);
    const approve = screen.getByTestId("step-action-approve") as HTMLButtonElement;
    expect(approve.textContent).toBe("0 Schritte freigeben");
    expect(approve.disabled).toBe(true);
    fireEvent.click(checkboxOf("Vorgang anlegen"));
    expect(approve.textContent).toBe("1 Schritte freigeben");
    expect(approve.disabled).toBe(false);
    fireEvent.click(approve);
    expect(onAccept).toHaveBeenCalledWith(["case"]);
  });

  test("an ignoresSelection action is always enabled, uncounted and gets the selection", () => {
    render(<CompactPlan />);
    const each = screen.getByTestId("step-action-each") as HTMLButtonElement;
    expect(each.textContent).toBe("Einzeln prüfen");
    expect(each.disabled).toBe(false);
    fireEvent.click(checkboxOf("Vorgang anlegen"));
    fireEvent.click(each);
    expect(onReviewEach).toHaveBeenCalledWith(["case"]);
  });

  test("side tag above the trailing link, step total in the header, note at the end", () => {
    render(<CompactPlan />);
    const side = screen.getByTestId("step-order-side");
    within(side).getByText("mittel");
    within(side).getByText("Vorschau");
    expect(stepRow("order").getAllByText("mittel")).toHaveLength(1);
    expect(screen.getByTestId("step-list-progress").textContent).toBe("3 steps");
    expect(screen.getByTestId("step-list-note").textContent).toBe(
      "Nichts wird ohne dich gespeichert.",
    );
  });

  test("board sizes: 18px checkbox, dotless 11px risk chip, small footer buttons", () => {
    render(<CompactPlan />);
    const box = stepRow("case").getByRole("checkbox");
    expect(box.className).toContain("size-[18px]");
    const chip = stepRow("order-side").getByText("mittel").parentElement;
    expect(chip?.className).toContain("text-[11px]");
    expect(chip?.querySelector("[data-status-dot]")).toBeNull();
    expect(screen.getByTestId("step-action-approve").className).toContain("h-[26px]");
  });
});
