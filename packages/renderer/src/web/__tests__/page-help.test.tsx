// The page header has one question-mark button per page. Its drawer stacks the help sections; a
// status section lists every option in option order, each with badge and `:help` sentence.

import { describe, expect, test } from "bun:test";
import {
  PageHelpButton,
  type ResolvedPageHelpSection,
} from "../../components/page-help-button.tsx";
import { showDetail } from "./_projection-detail-stage.tsx";
import { entityWith } from "./_render-edit-stage.tsx";
import { click, render, screen, within } from "./test-utils.tsx";

const leaseEntity = entityWith({
  status: {
    type: "select",
    options: ["draft", "active", "terminated"],
    optionTones: { active: "ok", terminated: "bad" },
  },
  title: { type: "text", pii: true },
});
const claimEntity = entityWith({ status: { type: "select", options: ["open", "closed"] } });

// option → badge label, help sentence, badge tone
const leaseOptions = [
  ["draft", "Entwurf", "Noch niemand hat den Vertrag angesehen.", "text-status-warn"],
  ["active", "Laufend", "Der Vertrag läuft.", "text-status-ok"],
  ["terminated", "Gekündigt", "Der Vertrag wurde beendet.", "text-status-bad"],
] as const;

const texts: Readonly<Record<string, string>> = {
  "kumiko.pageHelp.button": "Hilfe zu dieser Seite",
  "kumiko.pageHelp.buttonLabel": "Erklärungen",
  "kumiko.pageHelp.statusIntro": "Was die Status bedeuten",
  "rentals:status:title": "Mietverträge",
  "rentals:text:title": "Was ist das?",
  "rentals:text:body": "Alle Verträge an einem Ort.",
  "screen:order-detail.title": "Fall",
  "cases:entity:claim:field:status:option:open:help": "Der Vorgang wartet.",
  ...Object.fromEntries(
    leaseOptions.flatMap(([option, label, help]) => [
      [`rentals:entity:lease:field:status:option:${option}`, label],
      [`rentals:entity:lease:field:status:option:${option}:help`, help],
    ]),
  ),
};

async function openHelp() {
  await click(await screen.findByTestId("page-help-button"));
  return within(screen.getByTestId("page-help-drawer"));
}

describe("PageHelpButton", () => {
  const statusOf = (field: string): ResolvedPageHelpSection => ({
    kind: "status",
    field,
    entityName: "lease",
    entity: leaseEntity,
    featureName: "rentals",
    titleKey: "rentals:status:title",
  });
  const mount = (...sections: ResolvedPageHelpSection[]) =>
    render(<PageHelpButton sections={sections} translate={(key) => texts[key] ?? key} />);

  test("a labelled button opens a drawer with one card headed by the section title", async () => {
    mount(statusOf("status"));
    expect(screen.queryByTestId("page-help-drawer")).toBeNull();
    const button = screen.getByTestId("page-help-button");
    expect(button.textContent).toBe("Erklärungen");
    expect(button.getAttribute("title")).toBe("Hilfe zu dieser Seite");

    const drawer = await openHelp();
    drawer.getByText("Hilfe zu dieser Seite");
    drawer.getByText("Mietverträge");
    drawer.getByText("Was die Status bedeuten");
  });

  test("a text section and a status section are stacked in order", async () => {
    const text = { kind: "text", title: "rentals:text:title", text: "rentals:text:body" } as const;
    mount(text, statusOf("status"));
    const drawer = await openHelp();
    const first = drawer.getByTestId("page-help-section-0");
    expect(first.textContent).toContain("Was ist das?");
    expect(first.textContent).toContain("Alle Verträge an einem Ort.");
    expect(drawer.getByTestId("page-help-section-1").textContent).toContain("Mietverträge");
  });

  test("shows label, tone and help sentence of every option in option order", async () => {
    mount(statusOf("status"));
    const drawer = await openHelp();
    const badges = drawer.getAllByTestId(/^page-help-badge-/);
    const helpTexts = drawer.getAllByTestId(/^page-help-text-/);
    for (const [index, [option, label, help, tone]] of leaseOptions.entries()) {
      expect(badges[index]?.getAttribute("data-testid")).toBe(`page-help-badge-${option}`);
      expect(badges[index]?.textContent).toBe(label);
      expect(badges[index]?.classList.contains(tone)).toBe(true);
      expect(helpTexts[index]?.textContent).toBe(help);
    }

    // Badge and sentence are flat pairs in one ruled legend grid with a fixed term column.
    const legend = drawer.getByTestId("page-help-options");
    expect(legend.children).toHaveLength(6);
    expect(legend.className).toContain("grid-cols-[13rem_minmax(0,1fr)]");
    const grids = [...badges, ...helpTexts].map((cell) => cell.parentElement?.parentElement);
    expect(new Set(grids)).toEqual(new Set([legend]));
  });

  test("a status section whose field is not a select field renders no legend", async () => {
    mount(statusOf("title"));
    const drawer = await openHelp();
    expect(drawer.queryByTestId("page-help-options")).toBeNull();
  });
});

// The projectionDetail owns the button and collects the sections of its relatedList sections,
// which render no button of their own.
describe("page help of a projectionDetail", () => {
  const rentals = { featureName: "rentals", entities: { lease: leaseEntity }, screens: [] };
  const cases = { featureName: "cases", entities: { claim: claimEntity }, screens: [] };
  const german = { record: { status: "active" }, locale: "de", translations: { de: texts } };
  const statusHelp = (entity?: string) => ({
    sections: [{ kind: "status" as const, field: "status", ...(entity && { entity }) }],
  });
  const ownFields = { title: "Status", fields: ["status"] };

  test("the button opens the legend of the named entity", async () => {
    const leasePage = { pageHelp: statusHelp("lease"), sections: [ownFields] };
    showDetail(leasePage, { ...german, feature: rentals });
    const drawer = await openHelp();
    const active = drawer.getByTestId("page-help-badge-active");
    expect(active.textContent).toBe("Laufend");
    expect(active.className).toContain("text-status-ok");
    expect(drawer.getByTestId("page-help-text-active").textContent).toBe("Der Vertrag läuft.");
  });

  test("own section and the one of a relatedList share one drawer, in order", async () => {
    const leases = {
      kind: "relatedList" as const,
      title: "Verträge",
      query: "cases:query:lease:list",
      columns: ["status"],
      entity: "rentals:lease",
      pageHelp: statusHelp(),
    };
    const claimPage = { pageHelp: statusHelp("claim"), sections: [ownFields, leases] };
    showDetail(claimPage, { ...german, feature: cases, appFeatures: [rentals, cases] });
    expect(await screen.findAllByTestId("page-help-button")).toHaveLength(1);

    const drawer = await openHelp();
    const [own, related, ...more] = drawer.getAllByTestId(/^page-help-section-\d+$/);
    expect(own?.textContent).toContain("Fall");
    expect(own?.textContent).toContain("Was die Status bedeuten");
    expect(own?.textContent).toContain("Der Vorgang wartet.");
    expect(related?.textContent).toContain("Verträge");
    expect(related?.textContent).toContain("Der Vertrag läuft.");
    expect(more).toEqual([]);
  });
});
