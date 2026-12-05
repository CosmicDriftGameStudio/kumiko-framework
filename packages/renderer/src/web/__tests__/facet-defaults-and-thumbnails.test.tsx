// Facet defaults (reset button, unselecting a chip without "All") and url images that fail to load.

import { afterEach, describe, expect, test } from "bun:test";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createStaticLocaleResolver, LocaleProvider } from "../../index.ts";
import { defaultPrimitives } from "../primitives/index.tsx";

const { DataTable, PhotoGrid } = defaultPrimitives;

afterEach(cleanup);

const chipFacet = {
  field: "language",
  label: "Language",
  options: [
    { value: "de", label: "DE" },
    { value: "en", label: "EN" },
  ],
  chips: [
    { id: "de", label: "DE", values: ["de"] },
    { id: "en", label: "EN", values: ["en"] },
  ],
};

type Selection = Readonly<Record<string, readonly string[]>>;

function renderTable(props: {
  readonly filterValues: Selection;
  readonly defaultFilterValues?: Selection;
  readonly onFilterChange?: (field: string, values: readonly string[]) => void;
}): void {
  render(
    <DataTable
      columns={[]}
      rows={[]}
      testId="tbl"
      filterFacets={[chipFacet]}
      filterValues={props.filterValues}
      {...(props.defaultFilterValues !== undefined && {
        defaultFilterValues: props.defaultFilterValues,
      })}
      onFilterChange={props.onFilterChange ?? (() => {})}
      onFilterReset={() => {}}
    />,
  );
}

describe("reset button against defaultFilterValues", () => {
  test("is hidden while only the default selection is active", () => {
    renderTable({ filterValues: { language: ["de"] }, defaultFilterValues: { language: ["de"] } });
    expect(screen.queryByTestId("facet-reset")).toBeNull();
  });

  test("stays hidden when only a facet without an All chip leaves its default", () => {
    renderTable({ filterValues: { language: ["en"] }, defaultFilterValues: { language: ["de"] } });
    expect(screen.queryByTestId("facet-reset")).toBeNull();
  });

  test("a filter key without a visible facet still counts as a deviation", () => {
    renderTable({
      filterValues: { language: ["de"], hidden: ["x"] },
      defaultFilterValues: { language: ["de"] },
    });
    expect(screen.queryByTestId("facet-reset")).not.toBeNull();
  });

  test("shows once another facet leaves its default, even next to a mandatory one", () => {
    render(
      <DataTable
        columns={[]}
        rows={[]}
        testId="tbl"
        filterFacets={[
          chipFacet,
          {
            field: "status",
            label: "Status",
            options: [
              { value: "open", label: "Open" },
              { value: "done", label: "Done" },
            ],
            chips: [
              { id: "all", label: "All", values: [] },
              { id: "open", label: "Open", values: ["open"] },
              { id: "done", label: "Done", values: ["done"] },
            ],
          },
        ]}
        filterValues={{ language: ["en"], status: ["done"] }}
        defaultFilterValues={{ language: ["de"] }}
        onFilterChange={() => {}}
        onFilterReset={() => {}}
      />,
    );
    expect(screen.queryByTestId("facet-reset")).not.toBeNull();
  });

  test("without defaults any selection shows it", () => {
    renderTable({ filterValues: { language: ["en"] } });
    expect(screen.queryByTestId("facet-reset")).not.toBeNull();
  });
});

describe("chip facet without an All chip", () => {
  test("pressing the active chip clears the selection when the field has no default", () => {
    const calls: Array<readonly [string, readonly string[]]> = [];
    renderTable({
      filterValues: { language: ["de"] },
      onFilterChange: (field, values) => calls.push([field, values]),
    });
    fireEvent.click(screen.getByTestId("facet-language-de"));
    expect(calls).toEqual([["language", []]]);
  });

  test("with a default the active chip stays chosen", () => {
    const calls: Array<readonly [string, readonly string[]]> = [];
    renderTable({
      filterValues: { language: ["de"] },
      defaultFilterValues: { language: ["de"] },
      onFilterChange: (field, values) => calls.push([field, values]),
    });
    fireEvent.click(screen.getByTestId("facet-language-de"));
    expect(calls).toEqual([["language", ["de"]]]);
  });
});

describe("url images that fail to load", () => {
  test("a photo tile falls back to the placeholder", () => {
    render(
      <PhotoGrid
        testId="grid"
        tiles={[{ id: "a", imageUrl: "https://example.test/missing.jpg" }]}
      />,
    );
    const img = document.querySelector("img");
    if (img === null) throw new Error("expected the image");
    fireEvent.error(img);
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector("svg")).not.toBeNull();
  });

  test("an image column cell falls back to the placeholder", () => {
    render(
      <DataTable
        columns={[
          {
            field: "preview",
            label: "Preview",
            type: "text",
            fileDisplay: { kind: "image" },
          } as never,
        ]}
        rows={[{ id: "1", values: { preview: "https://example.test/missing.jpg" } } as never]}
        testId="tbl"
      />,
    );
    const img = document.querySelector("tbody img");
    if (img === null) throw new Error("expected the image");
    fireEvent.error(img);
    expect(document.querySelector("tbody img")).toBeNull();
    expect(document.querySelector("tbody svg")).not.toBeNull();
  });
});

describe("footnote of a framed table", () => {
  test("sits inside the card frame, under the pager", () => {
    render(
      <LocaleProvider resolver={createStaticLocaleResolver()}>
        <DataTable
          columns={[{ field: "name", label: "Name", type: "text" } as never]}
          rows={[{ id: "1", values: { name: "A" } } as never]}
          testId="tbl"
          frame="card"
          footnote="1 hit."
          pager={{ page: 1, limit: 10, total: 1, onPageChange: () => {} }}
        />
      </LocaleProvider>,
    );
    const frame = screen.getByTestId("tbl-frame");
    const note = screen.getByRole("note");
    expect(frame.contains(note)).toBe(true);
    expect(frame.lastElementChild).toBe(note);
  });
});
