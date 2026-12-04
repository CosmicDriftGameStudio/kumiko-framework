// projectionDetail layout.sectionStyle "cards": framed section cards with the title in the card header, half-width pairs.
import { describe, expect, test } from "bun:test";
import type {
  EditSectionSpec,
  ProjectionDetailScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { ComponentProps, ReactNode } from "react";
import type { FeatureSchema, NavApi } from "../../index.ts";
import {
  DispatcherProvider,
  type ExtensionSectionProps,
  ExtensionSectionsProvider,
  KumikoScreen,
  NavProvider,
} from "../../index.ts";
import { day1, dayPoints, windowEndMs } from "./_dashboard-test-helpers.tsx";
import {
  createMockDispatcher,
  fireEvent,
  type MockQueryHandler,
  render,
  screen,
  waitFor,
  within,
} from "./test-utils.tsx";

const DETAIL_QUERY = "domains:query:domain:detail";
const RECORDS_QUERY = "domains:query:domain:records";

const stepsSection: EditSectionSpec = {
  id: "setup",
  kind: "stepList",
  title: "Until the domain runs",
  field: "steps",
};
const recordsSection: EditSectionSpec = {
  id: "records",
  kind: "relatedList",
  title: "DNS records",
  description: "Add these at your DNS provider.",
  query: RECORDS_QUERY,
  columns: [{ field: "name", label: "Name" }],
  readOnly: true,
};
const noteSection: EditSectionSpec = { id: "note", title: "Notes", fields: ["note"] };
const chartSection = {
  id: "load",
  kind: "chart",
  title: "Load",
  field: "load",
  chart: { chart: "timeseries" },
} as unknown as EditSectionSpec;
const writeFormSection = {
  id: "reply",
  kind: "writeForm",
  title: "Reply",
  description: "Answer the customer.",
  handler: "domains:write:domain:reply",
  fieldDefs: {
    message: { type: "text", maxLength: 100, required: false, searchable: false, sortable: false },
  },
  fields: ["message"],
} as unknown as EditSectionSpec;

function detailScreen(
  layout: Partial<ProjectionDetailScreenDefinition["layout"]>,
  sections: readonly EditSectionSpec[],
): ProjectionDetailScreenDefinition {
  return {
    id: "domain-detail",
    type: "projectionDetail",
    query: DETAIL_QUERY,
    idParam: "id",
    layout: { ...layout, sections },
  };
}

type ExtensionComponents = ComponentProps<typeof ExtensionSectionsProvider>["value"];

function renderDetail(
  detail: ProjectionDetailScreenDefinition,
  tab?: string,
  options: {
    readonly steps?: (detailFetch: number) => readonly { readonly title: string }[];
    readonly extensions?: ExtensionComponents;
  } = {},
): void {
  const schema: FeatureSchema = { featureName: "domains", entities: {}, screens: [detail] };
  let detailFetches = 0;
  const query: MockQueryHandler = async (type: string) => {
    if (type !== DETAIL_QUERY) {
      return { isSuccess: true, data: { rows: [{ id: "r1", name: "www" }], nextCursor: null } };
    }
    detailFetches += 1;
    return {
      isSuccess: true,
      data: {
        id: "d1",
        note: "Hello",
        steps: options.steps?.(detailFetches) ?? [{ title: "Add records" }],
        load: { windowStartMs: day1, windowEndMs, points: dayPoints([10, 40, 70]) },
      },
    };
  };
  const navApi: NavApi = {
    route: undefined,
    navigate: () => {},
    replace: () => {},
    hrefFor: () => "",
    searchParams: tab === undefined ? {} : { tab },
    setSearchParams: () => {},
  };
  render(
    <NavProvider value={navApi}>
      <DispatcherProvider dispatcher={createMockDispatcher({ query })}>
        <ExtensionSectionsProvider value={options.extensions ?? {}}>
          <KumikoScreen schema={schema} qn="domains:screen:domain-detail" entityId="d1" />
        </ExtensionSectionsProvider>
      </DispatcherProvider>
    </NavProvider>,
  );
}

function cardOf(heading: HTMLElement): Element | null {
  return heading.closest('[data-slot="card"]');
}

describe("projectionDetail sectionStyle cards", () => {
  test("every section kind is a card with its title in the card header", async () => {
    renderDetail(
      detailScreen({ sectionStyle: "cards" }, [
        stepsSection,
        recordsSection,
        noteSection,
        writeFormSection,
        chartSection,
      ]),
    );
    for (const title of ["Until the domain runs", "DNS records", "Notes", "Reply", "Load"]) {
      const heading = await screen.findByRole("heading", { name: title });
      expect(cardOf(heading)).not.toBeNull();
      expect(heading.className).not.toContain("uppercase");
    }
  });

  test("two half sections share one two-column row, a following section stays full width", async () => {
    renderDetail(
      detailScreen({ sectionStyle: "cards" }, [
        { ...stepsSection, width: "half" },
        { ...recordsSection, width: "half" },
        noteSection,
      ]),
    );
    const grid = await screen.findByTestId("section-grid");
    expect(grid.className).toContain("lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]");
    const halves = screen.getAllByTestId("section-half-cell");
    expect(halves).toHaveLength(2);
    expect(halves.every((cell) => grid.contains(cell))).toBe(true);
    within(halves[0] as HTMLElement).getByRole("heading", { name: "Until the domain runs" });
    within(halves[1] as HTMLElement).getByRole("heading", { name: "DNS records" });
    const notes = await screen.findByRole("heading", { name: "Notes" });
    expect(halves.some((cell) => cell.contains(notes))).toBe(false);
    expect(notes.closest(".col-span-full")).not.toBeNull();
  });

  test("a lone half section keeps its half cell, the next one spans the row", async () => {
    renderDetail(
      detailScreen({ sectionStyle: "cards" }, [{ ...stepsSection, width: "half" }, noteSection]),
    );
    const halves = await screen.findAllByTestId("section-half-cell");
    expect(halves).toHaveLength(1);
    expect(halves[0]?.className ?? "").not.toContain("col-span-full");
  });

  test("a section hidden on phones sits in a cell that hides, so the half pair around it stays whole", async () => {
    renderDetail(
      detailScreen({ sectionStyle: "cards" }, [
        { ...stepsSection, width: "half" },
        { ...noteSection, showOnNarrowOnly: true },
        { ...recordsSection, width: "half" },
      ]),
    );
    const note = await screen.findByRole("heading", { name: "Notes" });
    const cell = note.closest(".sm\\:hidden");
    expect(cell).not.toBeNull();
    expect(cell?.className).toContain("col-span-full");
    expect(screen.getAllByTestId("section-half-cell")).toHaveLength(2);
  });

  test("a stacked section does not inherit the narrow class of its lead", async () => {
    renderDetail(
      detailScreen({ sectionStyle: "cards" }, [
        { ...stepsSection, width: "half", showOnNarrowOnly: true },
        { ...noteSection, stackWithPrevious: true },
      ]),
    );
    const note = await screen.findByRole("heading", { name: "Notes" });
    const lead = await screen.findByRole("heading", { name: "Until the domain runs" });
    expect(lead.closest(".sm\\:hidden")).not.toBeNull();
    expect(note.closest(".sm\\:hidden")).toBeNull();
    expect(screen.getByTestId("section-stack").closest(".sm\\:hidden")).toBeNull();
  });

  test("the card header keeps the section icon and drops the title on phones when asked", async () => {
    renderDetail(
      detailScreen({ sectionStyle: "cards" }, [
        { ...noteSection, icon: "check-circle", titleOnNarrow: false },
      ]),
    );
    const heading = await screen.findByRole("heading", { name: "Notes" });
    expect(heading.querySelector("svg")).not.toBeNull();
    expect(heading.className).toContain("max-sm:hidden");
  });

  test("a section alone in its tab leaves its title to the tab label", async () => {
    renderDetail(
      detailScreen({ mode: "tabs", sectionStyle: "cards" }, [recordsSection, noteSection]),
      "records",
    );
    await screen.findByText("Add these at your DNS provider.");
    expect(screen.getAllByRole("tab")[0]?.textContent).toBe("DNS records");
    expect(screen.queryByRole("heading", { name: "DNS records" })).toBeNull();
  });

  test("without sectionStyle sections keep the uppercase label and no card", async () => {
    renderDetail(detailScreen({}, [noteSection, stepsSection]));
    const heading = await screen.findByText("Notes");
    expect(heading.className).toContain("uppercase");
    expect(cardOf(heading)).toBeNull();
    expect(screen.queryByTestId("section-grid")).toBeNull();
  });
});

describe("projectionDetail cards: relatedList card", () => {
  test("the description sits in the card header and the table scrolls sideways", async () => {
    renderDetail(detailScreen({ sectionStyle: "cards" }, [recordsSection]));
    const heading = await screen.findByRole("heading", { name: "DNS records" });
    const card = cardOf(heading);
    const description = await screen.findByText("Add these at your DNS provider.");
    expect(heading.parentElement?.contains(description)).toBe(true);
    const container = card?.querySelector('[data-slot="table-container"]');
    expect(container?.className).toContain("overflow-x-auto");
  });
});

function SignatureExtension({ reloadHost }: ExtensionSectionProps): ReactNode {
  return (
    <button type="button" data-testid="reload-host" onClick={() => reloadHost?.()}>
      Reload host
    </button>
  );
}

const approveAction = {
  kind: "writeHandler",
  id: "approve",
  label: "Approve",
  handler: "domains:write:domain:approve",
} as const;

describe("projectionDetail cards: header actions and groups", () => {
  test("an extension section shows its title and its action once, in one card", async () => {
    renderDetail(
      detailScreen({ sectionStyle: "cards" }, [
        {
          kind: "extension",
          title: "Signature",
          component: { react: { __component: "SignatureExtension" } },
          entityName: "domain",
          actions: [approveAction],
        } as unknown as EditSectionSpec,
      ]),
      undefined,
      { extensions: { SignatureExtension } },
    );
    const headings = await screen.findAllByRole("heading", { name: "Signature" });
    expect(headings).toHaveLength(1);
    const buttons = screen.getAllByRole("button", { name: "Approve" });
    expect(buttons).toHaveLength(1);
    const card = cardOf(headings[0] as HTMLElement);
    expect(card).not.toBeNull();
    expect(card?.contains(buttons[0] as HTMLElement)).toBe(true);
    expect(card?.contains(screen.getByTestId("reload-host"))).toBe(true);
  });

  test("a fields section with groups keeps one card, its action in the header and each group title once", async () => {
    renderDetail(
      detailScreen({ sectionStyle: "cards" }, [
        {
          id: "contact",
          title: "Contact",
          groups: [{ title: "Primary", fields: ["note"] }],
          actions: [approveAction],
        } as unknown as EditSectionSpec,
      ]),
    );
    const title = await screen.findByRole("heading", { name: "Contact" });
    const group = await screen.findByRole("heading", { name: "Primary" });
    expect(screen.getAllByRole("heading", { name: "Contact" })).toHaveLength(1);
    expect(screen.getAllByRole("heading", { name: "Primary" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Approve" })).toHaveLength(1);
    expect(cardOf(group)).toBe(cardOf(title));
  });
});

describe("projectionDetail cards: reload keeps typed input", () => {
  test("text in a half-width writeForm survives a reload that drops an earlier section", async () => {
    renderDetail(
      detailScreen({ sectionStyle: "cards" }, [
        stepsSection,
        {
          kind: "extension",
          title: "Signature",
          component: { react: { __component: "SignatureExtension" } },
          entityName: "domain",
        } as unknown as EditSectionSpec,
        { ...writeFormSection, width: "half" } as EditSectionSpec,
      ]),
      undefined,
      {
        steps: (detailFetch) => (detailFetch === 1 ? [{ title: "Add records" }] : []),
        extensions: { SignatureExtension },
      },
    );
    await screen.findByTestId("step-list-section");
    const input = await screen.findByRole("textbox");
    fireEvent.change(input, { target: { value: "unsent reply" } });
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("unsent reply");

    fireEvent.click(screen.getByTestId("reload-host"));
    await waitFor(() => expect(screen.queryByTestId("step-list-section")).toBeNull());
    expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("unsent reply");
  });
});
