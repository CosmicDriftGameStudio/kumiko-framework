import { describe, expect, test } from "bun:test";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { createStaticLocaleResolver, LocaleProvider } from "../../../index.ts";
import { defaultPrimitives } from "../index.tsx";

const { DataTable, Button } = defaultPrimitives;

function renderWithLocale(
  ui: ReactElement,
  translations?: Readonly<Record<string, Readonly<Record<string, string>>>>,
) {
  return render(
    <LocaleProvider
      resolver={createStaticLocaleResolver()}
      fallbackBundles={translations !== undefined ? [translations] : []}
    >
      {ui}
    </LocaleProvider>,
  );
}

// coa-mapping-list / statement-upload-list on a 390px viewport: toolbarEnd's
// rightmost button got cut off because neither the toolbar container nor its
// toolbarEnd wrapper allowed wrapping. happy-dom doesn't compute real layout
// (no measured widths here), so this pins the classes that make wrapping
// possible instead: both containers carry flex-wrap, and toolbarEnd's
// buttons sit inside that wrapping container rather than one that would
// force them onto a single non-wrapping row.
describe("DataTable toolbar wraps instead of overflowing on narrow viewports", () => {
  test("toolbar container and toolbarEnd wrapper both allow wrapping", () => {
    render(
      <DataTable
        columns={[]}
        rows={[]}
        testId="tbl"
        toolbarStart={<div>search</div>}
        toolbarEnd={<Button testId="tbl-action">Action</Button>}
      />,
    );

    const toolbar = screen.getByTestId("tbl-toolbar");
    expect(toolbar.className).toContain("flex-wrap");

    const actionButton = screen.getByTestId("tbl-action");
    const toolbarEndWrapper = actionButton.parentElement;
    expect(toolbarEndWrapper).not.toBeNull();
    expect(toolbarEndWrapper?.className).toContain("flex-wrap");
    expect(toolbarEndWrapper?.parentElement).toBe(toolbar);
  });
});

// A notice must lead the right-hand group, so its arrival never pushes the other controls under the pointer.
describe("DataTable toolbarNotice", () => {
  const exportList = {
    screen: "shop:screen:item-list",
    screenShortId: "item-list",
    payload: {},
    columns: ["name"],
  };
  const position = (a: Node, b: Node) => a.compareDocumentPosition(b);

  test("stands first in the right-hand group, before export and the caller's end content", () => {
    render(
      <DataTable
        columns={[]}
        rows={[]}
        testId="tbl"
        exportList={exportList}
        toolbarNotice={<Button testId="tbl-notice">New</Button>}
        toolbarEnd={<Button testId="tbl-action">Action</Button>}
      />,
    );
    const notice = screen.getByTestId("tbl-notice");
    const exportButton = screen.getByTestId("list-export");
    const action = screen.getByTestId("tbl-action");
    expect(position(notice, exportButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(position(exportButton, action) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(notice.closest("[role=status]")).toBeNull();
  });

  test("keeps the order of the other controls without a notice", () => {
    render(
      <DataTable
        columns={[]}
        rows={[]}
        testId="tbl"
        exportList={exportList}
        toolbarEnd={<Button testId="tbl-action">Action</Button>}
      />,
    );
    const exportButton = screen.getByTestId("list-export");
    const action = screen.getByTestId("tbl-action");
    expect(position(exportButton, action) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });

  test("a requested announcement keeps an empty hidden status region and fills it later", () => {
    const { rerender } = render(
      <DataTable columns={[]} rows={[]} testId="tbl" noticeAnnouncement="" />,
    );
    const region = screen.getByRole("status");
    expect(region.textContent).toBe("");
    expect(region.className).toContain("sr-only");
    rerender(<DataTable columns={[]} rows={[]} testId="tbl" noticeAnnouncement="Show 2 changes" />);
    expect(screen.getByRole("status")).toBe(region);
    expect(region.textContent).toBe("Show 2 changes");
  });

  test("without a request there is no status region", () => {
    render(<DataTable columns={[]} rows={[]} testId="tbl" />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  test("below sm the icon stays beside a short hidden-from-readers text, the full label is the name", () => {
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

  test("a notice alone is enough to show the toolbar", () => {
    render(
      <DataTable
        columns={[]}
        rows={[]}
        testId="tbl"
        toolbarNotice={<Button testId="tbl-notice">New</Button>}
      />,
    );
    expect(screen.getByTestId("tbl-notice").textContent).toBe("New");
  });
});

// Facet-Reset used a hardcoded "Reset" label regardless of UI language —
// now goes through the translation function with "Reset" only as its
// fallback string.
describe("DataTable facet-reset label goes through translation", () => {
  const filterFacets = [
    { field: "status", label: "Status", options: [{ value: "draft", label: "Draft" }] },
  ];

  test("without a LocaleProvider, falls back to the literal 'Reset'", () => {
    render(
      <DataTable
        columns={[]}
        rows={[]}
        testId="tbl"
        filterFacets={filterFacets}
        filterValues={{ status: ["draft"] }}
        onFilterChange={() => {}}
        onFilterReset={() => {}}
      />,
    );
    expect(screen.getByTestId("facet-reset").textContent).toContain("Reset");
  });

  test("with a LocaleProvider bundle for the key, renders the translation instead of the hardcoded literal", () => {
    renderWithLocale(
      <DataTable
        columns={[]}
        rows={[]}
        testId="tbl"
        filterFacets={filterFacets}
        filterValues={{ status: ["draft"] }}
        onFilterChange={() => {}}
        onFilterReset={() => {}}
      />,
      { en: { "kumiko.list.filter.reset": "Clear filters" } },
    );
    expect(screen.getByTestId("facet-reset").textContent).toContain("Clear filters");
    expect(screen.getByTestId("facet-reset").textContent).not.toContain("Reset");
  });
});

// A facet with dozens of options (e.g. one entry per property) ran past the
// viewport bottom, so the lower options could not be clicked.
describe("DataTable facet dropdown stays inside the viewport", () => {
  test("the option list is height-capped to the available viewport space and scrolls", async () => {
    const user = userEvent.setup();
    render(
      <DataTable
        columns={[]}
        rows={[]}
        testId="tbl"
        filterFacets={[
          {
            field: "property",
            label: "Property",
            options: Array.from({ length: 60 }, (_, i) => ({
              value: `p${i}`,
              label: `Property ${i}`,
            })),
          },
        ]}
        filterValues={{}}
        onFilterChange={() => {}}
        onFilterReset={() => {}}
      />,
    );

    await user.click(screen.getByTestId("facet-property"));

    const menu = screen.getByRole("menu");
    expect(menu.className).toContain("max-h-[var(--radix-dropdown-menu-content-available-height)]");
    expect(menu.className).toContain("overflow-y-auto");
    expect(within(menu).getAllByRole("menuitemcheckbox")).toHaveLength(60);
  });
});
