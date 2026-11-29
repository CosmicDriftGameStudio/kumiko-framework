// projectionDetail layout.sectionStyle "cards": framed section cards with the title in the card header, half-width pairs.
import { describe, expect, test } from "bun:test";
import type {
  EditSectionSpec,
  ProjectionDetailScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { FeatureSchema, NavApi } from "../../index.ts";
import { DispatcherProvider, KumikoScreen, NavProvider } from "../../index.ts";
import { day1, dayPoints, windowEndMs } from "./_dashboard-test-helpers.tsx";
import {
  createMockDispatcher,
  type MockQueryHandler,
  render,
  screen,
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

function renderDetail(detail: ProjectionDetailScreenDefinition, tab?: string): void {
  const schema: FeatureSchema = { featureName: "domains", entities: {}, screens: [detail] };
  const query: MockQueryHandler = async (type: string) =>
    type === DETAIL_QUERY
      ? {
          isSuccess: true,
          data: {
            id: "d1",
            note: "Hello",
            steps: [{ title: "Add records" }],
            load: { windowStartMs: day1, windowEndMs, points: dayPoints([10, 40, 70]) },
          },
        }
      : { isSuccess: true, data: { rows: [{ id: "r1", name: "www" }], nextCursor: null } };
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
        <KumikoScreen schema={schema} qn="domains:screen:domain-detail" entityId="d1" />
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
    const row = await screen.findByTestId("section-half-row");
    expect(row.className).toContain("lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]");
    within(row).getByRole("heading", { name: "Until the domain runs" });
    within(row).getByRole("heading", { name: "DNS records" });
    const notes = await screen.findByRole("heading", { name: "Notes" });
    expect(row.contains(notes)).toBe(false);
    expect(screen.getAllByTestId("section-half-row")).toHaveLength(1);
  });

  test("a lone half section still sits in a row of its own", async () => {
    renderDetail(
      detailScreen({ sectionStyle: "cards" }, [{ ...stepsSection, width: "half" }, noteSection]),
    );
    const row = await screen.findByTestId("section-half-row");
    expect(within(row).getAllByRole("heading")).toHaveLength(1);
  });

  test("a section alone in its tab keeps its title", async () => {
    renderDetail(
      detailScreen({ mode: "tabs", sectionStyle: "cards" }, [recordsSection, noteSection]),
      "records",
    );
    const heading = await screen.findByRole("heading", { name: "DNS records" });
    expect(cardOf(heading)).not.toBeNull();
  });

  test("without sectionStyle sections keep the uppercase label and no card", async () => {
    renderDetail(detailScreen({}, [noteSection, stepsSection]));
    const heading = await screen.findByText("Notes");
    expect(heading.className).toContain("uppercase");
    expect(cardOf(heading)).toBeNull();
    expect(screen.queryByTestId("section-half-row")).toBeNull();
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
