import { describe, expect, mock, test } from "bun:test";
import { buildBulkDownloadAction } from "../../../app/download-actions.ts";
import { buildFilterFacets, type ResolvedFacetSpec } from "../../../app/list-facets.ts";
import type { ListRowViewModel } from "../../../headless/index.ts";
import { REFERENCE_SEARCH_DEBOUNCE_MS } from "../../../index.ts";
import { Button, DataTable } from "../../__tests__/_primitives-helpers.tsx";
import {
  absent,
  byId,
  classesOf,
  mountTable,
  PHONE,
  type TableProps,
} from "../../__tests__/_table-stage.tsx";
import {
  act,
  click,
  createMockDispatcher,
  fireEvent,
  precedes,
  render,
  restoreViewportWidthAfterEach,
  screen,
  waitFor,
  within,
} from "../../__tests__/test-utils.tsx";
import { FacetFilter } from "../facet-filter.tsx";

restoreViewportWidthAfterEach();

const NO_DATA = { columns: [], rows: [] };
const endAction = <Button testId="end-action">Action</Button>;
const notice = <Button testId="notice">New</Button>;

describe("toolbar layout", () => {
  // happy-dom computes no layout, so this pins the classes that let the end
  // actions wrap instead of being cut off on a narrow viewport.
  test("toolbar container and end wrapper both allow wrapping", () => {
    mountTable({ ...NO_DATA, toolbarStart: <div>search</div>, toolbarEnd: endAction });
    expect(classesOf("t-toolbar")).toContain("flex-wrap");
    const endWrapper = byId("end-action").parentElement;
    expect(endWrapper?.className).toContain("flex-wrap");
    expect(endWrapper?.parentElement).toBe(byId("t-toolbar"));
  });

  test.each<[string, Partial<TableProps>, boolean]>([
    ["without a toolbar keeps distance from the page header", {}, true],
    ["below a toolbar adds no top padding", { toolbarStart: <div>search</div> }, false],
  ])("the description of a full-height list %s", (_name, toolbar, padded) => {
    const toolbarDescription = "Explains the list";
    mountTable({ ...NO_DATA, scrollBody: true, toolbarDescription, ...toolbar });
    expect(byId("t-description").className.includes("pt-4")).toBe(padded);
  });

  test("below sm a button keeps its icon beside a short text, the full label is the name", () => {
    render(
      <Button collapseLabel collapsedLabel="3" icon="refresh" testId="short">
        Show 3 changes
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Show 3 changes" });
    const short = within(button).getByText("3");
    expect(short.getAttribute("aria-hidden")).toBe("true");
    expect(short.className).toContain("sm:hidden");
    expect(within(button).getByText("Show 3 changes").className).toContain("max-sm:sr-only");
  });
});

// A notice leads the right-hand group, so its arrival never pushes the other
// controls under the pointer.
describe("toolbarNotice", () => {
  const exportList = {
    screen: "shop:screen:item-list",
    screenShortId: "item-list",
    payload: {},
    columns: ["name"],
  };

  test("stands first in the right-hand group, before export and the end content", () => {
    mountTable({ ...NO_DATA, exportList, toolbarNotice: notice, toolbarEnd: endAction });
    expect(precedes(byId("notice"), byId("list-export"))).toBe(true);
    expect(precedes(byId("list-export"), byId("end-action"))).toBe(true);
    expect(byId("notice").closest("[role=status]")).toBeNull();
  });

  test("without a notice the other controls keep their order", () => {
    mountTable({ ...NO_DATA, exportList, toolbarEnd: endAction });
    expect(precedes(byId("list-export"), byId("end-action"))).toBe(true);
    expect(screen.queryByRole("status")).toBeNull();
  });

  test("a notice alone is enough to show the toolbar", () => {
    mountTable({ ...NO_DATA, toolbarNotice: notice });
    expect(byId("notice").textContent).toBe("New");
  });

  test("a requested announcement keeps an empty hidden status region and fills it later", () => {
    const { rerender } = mountTable({ ...NO_DATA, noticeAnnouncement: "" });
    const region = screen.getByRole("status");
    expect(region.textContent).toBe("");
    expect(region.className).toContain("sr-only");
    rerender(<DataTable {...NO_DATA} testId="t" noticeAnnouncement="Show 2 changes" />);
    expect(screen.getByRole("status")).toBe(region);
    expect(region.textContent).toBe("Show 2 changes");
  });

  test("without a requested announcement there is no status region", () => {
    mountTable(NO_DATA);
    expect(screen.queryByRole("status")).toBeNull();
  });

  test("the truncated notice shows in the toolbar", () => {
    mountTable({ notice: "truncated" });
    expect(byId("list-notice").getAttribute("data-notice")).toBe("truncated");
  });
});

describe("header look and footnote", () => {
  const nameHeader = () => screen.getByRole("columnheader", { name: "Name" });

  test("compactHeader renders the header cells in 12px semibold", () => {
    mountTable({ compactHeader: true });
    expect([...nameHeader().classList]).toContain("text-xs");
    expect([...nameHeader().classList]).toContain("font-semibold");
  });

  test("headerTone muted paints the header muted", () => {
    mountTable({ headerTone: "muted" });
    expect(nameHeader().closest("thead")?.className).toContain("bg-muted");
  });

  test("by default the header is not compact and there is no footnote", () => {
    mountTable();
    expect([...nameHeader().classList]).not.toContain("text-xs");
    expect(screen.queryByRole("note")).toBeNull();
  });

  test("a footnote renders its text under the table", () => {
    mountTable({ footnote: "240 titles in the archive" });
    expect(screen.getByRole("note").textContent).toBe("240 titles in the archive");
  });
});

describe("filter facets", () => {
  const languageSpec: ResolvedFacetSpec = {
    field: "lang",
    type: "select",
    label: "Language",
    display: "chips",
    allLabel: "All",
    optionTonesField: "langTones",
    options: [
      { value: "de", label: "DE", tone: "positive" },
      { value: "pt", label: "PT" },
    ],
  };

  function mountFacet(spec: ResolvedFacetSpec, record: Record<string, unknown>) {
    const onFilterChange = mock();
    const filterFacets = buildFilterFacets([spec], record);
    mountTable({ filterFacets, filterValues: {}, onFilterChange });
    return onFilterChange;
  }

  const toneOf = (testId: string) =>
    byId(testId).querySelector("[data-facet-chip-tone]")?.getAttribute("data-facet-chip-tone");

  test("chips: an All chip first, a tone from the record map beats the static tone", () => {
    mountFacet(languageSpec, { langTones: { pt: "warn", de: "negative" } });
    const chips = within(byId("facet-lang")).getAllByRole("button");
    expect(chips.map((chip) => chip.textContent)).toEqual(["All", "DE", "PT"]);
    expect(toneOf("facet-lang-pt")).toBe("warn");
    expect(toneOf("facet-lang-de")).toBe("negative");
  });

  test("chips: without a record entry the static tone stays, an unknown word is ignored", () => {
    mountFacet(languageSpec, { langTones: { pt: "chartreuse" } });
    expect(toneOf("facet-lang-pt")).toBeUndefined();
    expect(toneOf("facet-lang-de")).toBe("positive");
  });

  test("segment: a button group with All pressed, a click selects one option", () => {
    const onFilterChange = mountFacet({ ...languageSpec, display: "segment" }, {});
    const group = screen.getByRole("group", { name: "Language" });
    const segments = within(group).getAllByRole("button");
    expect(segments.map((segment) => segment.textContent)).toEqual(["All", "DE", "PT"]);
    const all = within(group).getByRole("button", { name: "All" });
    expect(all.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(group).getByRole("button", { name: "PT" }));
    expect(onFilterChange).toHaveBeenCalledWith("lang", ["pt"]);
  });

  test("a long option list is capped to the viewport height and scrolls", async () => {
    const options = Array.from({ length: 60 }, (_, i) => ({ value: `p${i}`, label: `Nr. ${i}` }));
    mountTable({
      ...NO_DATA,
      filterFacets: [{ field: "property", label: "Property", options }],
      filterValues: {},
      onFilterChange: () => {},
      onFilterReset: () => {},
    });
    await click(byId("facet-property"));
    const menu = screen.getByRole("menu");
    expect(menu.className).toContain("max-h-[var(--radix-dropdown-menu-content-available-height)]");
    expect(menu.className).toContain("overflow-y-auto");
    expect(within(menu).getAllByRole("menuitemcheckbox")).toHaveLength(60);
  });

  test("a server-side search reports a term once after the debounce", async () => {
    const searches: string[] = [];
    const changes: Array<readonly string[]> = [];
    const facet = {
      field: "tenantId",
      label: "Tenant",
      options: [
        { value: "t1", label: "Acme" },
        { value: "t2", label: "Globex" },
      ],
      onSearchChange: (query: string) => searches.push(query),
    };
    render(
      <FacetFilter
        facet={facet}
        selected={[]}
        onChange={(_field, values) => changes.push(values)}
      />,
    );
    fireEvent.click(byId("facet-tenantId"));
    const input = await screen.findByTestId("facet-tenantId-search");

    fireEvent.change(input, { target: { value: "Glo" } });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, REFERENCE_SEARCH_DEBOUNCE_MS + 50));
    });
    expect(searches.filter((query) => query === "Glo")).toHaveLength(1);

    fireEvent.click(byId("facet-tenantId-t2"));
    await waitFor(() => expect(changes).toEqual([["t2"]]));
  });

  test("a number range commits on blur with the field and bound", () => {
    const onRangeChange = mock();
    const rangeFacets = [{ field: "amount", label: "Amount", min: "", max: "100" }];
    mountTable({ rangeFacets, onRangeChange });
    const min = byId("facet-range-amount-min");
    fireEvent.change(min, { target: { value: "10" } });
    fireEvent.blur(min);
    expect(onRangeChange).toHaveBeenCalledWith("amount", "min", "10");
    expect(byId("facet-range-amount-max")).toHaveProperty("value", "100");
  });
});

describe("filters and sort line on a phone", () => {
  const openChip = { id: "open", label: "Open", values: ["open"], count: 3 };
  const filtered = {
    scrollBody: true,
    filterFacets: [
      {
        field: "status",
        label: "Status",
        options: [],
        showCounts: true,
        hideEmpty: false,
        chips: [openChip],
      },
    ],
    filterValues: {},
    onFilterChange: mock(),
  };
  const sorted: Partial<TableProps> = {
    ...filtered,
    narrowFacets: "pills",
    sortOptions: [{ field: "amount", dir: "desc", label: "Urgency" }],
    onSortChange: mock(),
    sort: { field: "amount", dir: "desc" },
    pager: { page: 1, limit: 10, total: 26, onPageChange: mock() },
    itemNoun: (count: number) => (count === 1 ? "contract" : "contracts"),
  };
  const dateRangeFacets = [{ field: "createdAt", label: "When", from: "", to: "" }];

  test("below sm the filters are inline chips and one sort line names only the order", () => {
    mountTable(sorted, PHONE);
    expect(absent("t-filter-toggle")).toBe(true);
    const chip = byId("facet-status-open");
    expect(chip.getAttribute("aria-haspopup")).toBeNull();
    expect(chip.getAttribute("aria-pressed")).toBe("false");
    expect(byId("t-sort-label").textContent).toBe("Sorted by Urgency ↓");
    expect(absent("t-sorted-by")).toBe(true);
  });

  test("between sm and md the toolbar and the plain sort label stay", () => {
    mountTable({ ...sorted, dateRangeFacets }, 700);
    expect(absent("t-filter-toggle")).toBe(true);
    byId("facet-status-open");
    expect(byId("t-sort-label").textContent).toBe("Sorted by: Urgency");
  });

  test("with a date range the facets hide behind a toggle that opens them", () => {
    mountTable({ ...filtered, dateRangeFacets }, PHONE);
    const toggle = byId("t-filter-toggle");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(absent("facet-status-open")).toBe(true);
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    byId("facet-status-open");
  });
});

test("a double click on a bulk form action runs it once while it is pending", async () => {
  const { promise, resolve } = Promise.withResolvers<void>();
  const openForm = mock(() => promise);
  mountTable({
    bulk: { reload: async () => {}, actions: [{ id: "dl", label: "Download", openForm }] },
  });
  fireEvent.click(byId("select-all"));
  const button = await screen.findByTestId("bulk-action-dl");
  fireEvent.click(button);
  fireEvent.click(button);
  expect(openForm).toHaveBeenCalledTimes(1);
  resolve();
  await waitFor(() => {
    fireEvent.click(byId("bulk-action-dl"));
    expect(openForm).toHaveBeenCalledTimes(2);
  });
});

describe("bulk download action", () => {
  const bulk = { kind: "download", id: "dl", label: "Download", query: "docs:query:zip" } as const;
  const selection: readonly ListRowViewModel[] = [
    { id: "a", values: {} },
    { id: "b", values: {} },
  ];

  /** Runs the download for rows a and b; the server answers with this file. */
  function download(file: { fileName: string; url: string }) {
    const payloads: unknown[] = [];
    const started = mock((_fileName: string, _url: string) => {});
    const dispatcher = createMockDispatcher({
      query: (_name, payload) => {
        payloads.push(payload);
        return { isSuccess: true, data: file };
      },
    });
    const action = buildBulkDownloadAction(bulk, (key) => key, dispatcher, started);
    return { payloads, started, finished: Promise.resolve(action.openForm(selection)) };
  }

  test("sends the selected ids and triggers the returned file", async () => {
    const url = "https://files.example/x.zip";
    const { payloads, started, finished } = download({ fileName: "x.zip", url });
    await finished;
    expect(payloads).toEqual([{ ids: ["a", "b"] }]);
    expect(started.mock.calls).toEqual([["x.zip", url]]);
  });

  test("rejects a javascript: url", async () => {
    const { started, finished } = download({ fileName: "x", url: "javascript:alert(1)" });
    await expect(finished).rejects.toThrow("kumiko.download.failed");
    expect(started).not.toHaveBeenCalled();
  });
});
