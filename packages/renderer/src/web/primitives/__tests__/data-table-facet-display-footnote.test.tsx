import { afterEach, describe, expect, mock, test } from "bun:test";
import { buildBulkDownloadAction } from "../../../app/download-actions.ts";
import { buildFilterFacets, type ResolvedFacetSpec } from "../../../app/list-facets.ts";
import type { ListRowViewModel } from "../../../headless/index.ts";
import { createMockDispatcher } from "../../../testing.ts";
import { fireEvent, render, screen, waitFor, within } from "../../__tests__/test-utils.tsx";
import { defaultPrimitives } from "../index.tsx";

const { DataTable } = defaultPrimitives;

const columns = [{ field: "title", label: "Title", type: "string", sortable: false }] as const;
const rows = [{ id: "a1", values: { title: "Rent" } }];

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

function renderFacet(spec: ResolvedFacetSpec, record: Record<string, unknown>) {
  const onFilterChange = mock();
  render(
    <DataTable
      columns={columns}
      rows={rows}
      testId="t"
      filterFacets={buildFilterFacets([spec], record)}
      filterValues={{}}
      onFilterChange={onFilterChange}
    />,
  );
  return onFilterChange;
}

describe("facet display chips and segment", () => {
  test("chips: an All chip first, a tone from the record map beats the static tone", () => {
    renderFacet(languageSpec, { langTones: { pt: "warn", de: "negative" } });
    const labels = Array.from(screen.getByTestId("facet-lang").querySelectorAll("button")).map(
      (button) => button.textContent,
    );
    expect(labels).toEqual(["All", "DE", "PT"]);
    expect(
      screen
        .getByTestId("facet-lang-pt")
        .querySelector("[data-facet-chip-tone]")
        ?.getAttribute("data-facet-chip-tone"),
    ).toBe("warn");
    expect(
      screen
        .getByTestId("facet-lang-de")
        .querySelector("[data-facet-chip-tone]")
        ?.getAttribute("data-facet-chip-tone"),
    ).toBe("negative");
  });

  test("chips: without a record entry the static tone stays, an unknown word is ignored", () => {
    renderFacet(languageSpec, { langTones: { pt: "chartreuse" } });
    expect(screen.getByTestId("facet-lang-pt").querySelector("[data-facet-chip-tone]")).toBeNull();
    expect(
      screen
        .getByTestId("facet-lang-de")
        .querySelector("[data-facet-chip-tone]")
        ?.getAttribute("data-facet-chip-tone"),
    ).toBe("positive");
  });

  test("segment: button group, the click selects one option, All clears", () => {
    const onFilterChange = renderFacet({ ...languageSpec, display: "segment" }, {});
    const group = screen.getByRole("group", { name: "Language" });
    const labels = within(group)
      .getAllByRole("button")
      .map((button) => button.textContent);
    expect(labels).toEqual(["All", "DE", "PT"]);
    expect(within(group).getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    fireEvent.click(within(group).getByRole("button", { name: "PT" }));
    expect(onFilterChange).toHaveBeenCalledWith("lang", ["pt"]);
  });
});

describe("DataTable footnote", () => {
  test("renders the text under the table", () => {
    render(
      <DataTable columns={columns} rows={rows} testId="t" footnote="240 titles in the archive" />,
    );
    expect(screen.getByRole("note").textContent).toBe("240 titles in the archive");
  });

  test("no footnote prop, no footnote", () => {
    render(<DataTable columns={columns} rows={rows} testId="t" />);
    expect(screen.queryByRole("note")).toBeNull();
  });
});

describe("hint detailPlacement", () => {
  const hintColumn = (detailPlacement?: "below" | "inline") =>
    [
      {
        field: "title",
        label: "Title",
        type: "string",
        sortable: false,
        hint: {
          emptyLabel: "none",
          reasonLabel: "why",
          detailField: "year",
          ...(detailPlacement !== undefined && { detailPlacement }),
        },
      },
    ] as const;
  const hintRows = [{ id: "r1", values: { title: "The Lost Lullaby", year: "1962" } }];

  test("inline puts the muted detail on the sentence line", () => {
    render(<DataTable columns={hintColumn("inline")} rows={hintRows} testId="t" />);
    const cell = screen.getByTestId("cell-r1-title");
    const detail = cell.querySelector("[data-hint-detail-inline]");
    expect(detail?.textContent).toBe("1962");
    expect(detail?.parentElement?.textContent).toContain("The Lost Lullaby");
  });

  test("default keeps the detail on its own line below", () => {
    render(<DataTable columns={hintColumn()} rows={hintRows} testId="t" />);
    const cell = screen.getByTestId("cell-r1-title");
    expect(cell.querySelector("[data-hint-detail-inline]")).toBeNull();
    expect(cell.textContent).toContain("1962");
  });
});

describe("bulk form action in flight", () => {
  test("a double click runs the action once while its promise is pending", async () => {
    let release: () => void = () => {};
    const openForm = mock(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    render(
      <DataTable
        columns={columns}
        rows={rows}
        testId="t"
        bulk={{
          reload: async () => {},
          actions: [{ id: "dl", label: "Download", openForm }],
        }}
      />,
    );
    fireEvent.click(screen.getByTestId("select-all"));
    const button = await screen.findByTestId("bulk-action-dl");
    fireEvent.click(button);
    fireEvent.click(button);
    expect(openForm).toHaveBeenCalledTimes(1);
    release();
    await waitFor(() => {
      fireEvent.click(screen.getByTestId("bulk-action-dl"));
      expect(openForm).toHaveBeenCalledTimes(2);
    });
  });
});

describe("bulk download action", () => {
  afterEach(() => mock.restore());

  const bulk = { kind: "download", id: "dl", label: "Download", query: "docs:query:zip" } as const;
  const selection: readonly ListRowViewModel[] = [
    { id: "a", values: {} },
    { id: "b", values: {} },
  ];

  test("sends the selected ids and triggers the returned file", async () => {
    const downloads: Array<{ fileName: string; url: string }> = [];
    const seen: unknown[] = [];
    const dispatcher = createMockDispatcher({
      query: (_name, payload) => {
        seen.push(payload);
        return { isSuccess: true, data: { fileName: "x.zip", url: "https://files.example/x.zip" } };
      },
    });
    await buildBulkDownloadAction(
      bulk,
      (key) => key,
      dispatcher,
      (fileName, url) => downloads.push({ fileName, url }),
    ).openForm(selection);
    expect(seen).toEqual([{ ids: ["a", "b"] }]);
    expect(downloads).toEqual([{ fileName: "x.zip", url: "https://files.example/x.zip" }]);
  });

  test("rejects a javascript: url", async () => {
    const dispatcher = createMockDispatcher({
      query: () => ({ isSuccess: true, data: { fileName: "x", url: "javascript:alert(1)" } }),
    });
    const downloads: string[] = [];
    await expect(
      Promise.resolve(
        buildBulkDownloadAction(
          bulk,
          (key) => key,
          dispatcher,
          (_fileName, url) => downloads.push(url),
        ).openForm(selection),
      ),
    ).rejects.toThrow("kumiko.download.failed");
    expect(downloads).toEqual([]);
  });
});
