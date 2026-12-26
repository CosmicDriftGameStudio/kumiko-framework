import { afterEach, describe, expect, spyOn, test } from "bun:test";
import type { ListColumnViewModel } from "../../headless/index.ts";
import type { DataTableProps } from "../../primitives.tsx";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";
import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext({ top: 0, left: 0, right: 0, bottom: 0 });

await import("../test-setup/react-native-web-alias.ts");
const { AccessibilityInfo, Platform } = await import("react-native");
const { NativeDataTable } = await import("../data-table.tsx");
const { NativeForm } = await import("../form.tsx");
const { EmbeddedRowsContext } = await import("../embedded-rows-context.ts");
const { COLORS } = await import("../palette.ts");
const { FAB_CLEARANCE } = await import("../fab.tsx");

afterEach(cleanup);

const LONG_BODY = "Anmeldung dauert bis zu einer Minute, wir arbeiten an der Ursache.";

const columns: readonly ListColumnViewModel[] = [
  { field: "who", label: "Von", type: "text", sortable: false },
  { field: "status", label: "Status", type: "text", sortable: false, cardLabel: true },
  {
    field: "body",
    label: "Update",
    type: "text",
    sortable: false,
    cardLabel: true,
    multiline: true,
  },
];

const rows: DataTableProps["rows"] = [
  { id: "u1", values: { id: "u1", who: "Anna", status: "Offen", body: LONG_BODY } },
  { id: "u2", values: { id: "u2", who: "Jonas", status: "Gelöst", body: "Behoben." } },
];

const props: DataTableProps = { columns, rows, testId: "history", showHeader: false };

function scrollingElements(root: HTMLElement): HTMLElement[] {
  return [root, ...root.querySelectorAll<HTMLElement>("*")].filter((element) =>
    ["auto", "scroll"].includes(getComputedStyle(element).overflowY),
  );
}

function isSingleLine(element: HTMLElement): boolean {
  return getComputedStyle(element).whiteSpace === "nowrap";
}

// happy-dom drops -webkit-line-clamp; the ellipsis is what tells a cut text from a full one.
function isCutOff(element: HTMLElement): boolean {
  return getComputedStyle(element.closest("div") ?? element).textOverflow === "ellipsis";
}

function rgbOf(css: string): string {
  return (css.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).join(",");
}

function cardRgb(): string {
  return [0, 2, 4]
    .map((at) => Number.parseInt(COLORS.card.replace("#", "").slice(at, at + 2), 16))
    .join(",");
}

function sitsOnCard(element: HTMLElement): boolean {
  for (let node = element.parentElement; node !== null; node = node.parentElement) {
    if (rgbOf(getComputedStyle(node).backgroundColor) === cardRgb()) return true;
  }
  return false;
}

describe("a list inside a plain scroll view", () => {
  for (const embedded of [true, false]) {
    test(`a notice is announced once (${embedded ? "embedded" : "standalone"})`, () => {
      const announce = spyOn(AccessibilityInfo, "announceForAccessibility").mockImplementation(
        () => {},
      );
      const list = (notice: string) => (
        <EmbeddedRowsContext value={embedded}>
          <NativeDataTable {...props} noticeAnnouncement={notice} />
        </EmbeddedRowsContext>
      );
      const { rerender } = render(list(""));
      expect(announce).not.toHaveBeenCalled();
      rerender(list("Show 2 changes"));
      rerender(list("Show 2 changes"));
      expect(announce.mock.calls).toEqual([["Show 2 changes"]]);
      announce.mockRestore();
    });
  }

  test("android: the content itself ends below the last row, so the last row scrolls clear of the floating button", () => {
    const originalOs = Platform.OS;
    Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
    try {
      render(<NativeDataTable {...props} />);
      const content = screen.getByTestId("history").firstElementChild;
      if (content === null) throw new Error("the list has no content container");
      expect(getComputedStyle(content).paddingBottom).toBe(`${FAB_CLEARANCE}px`);
    } finally {
      cleanup();
      Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
    }
  });

  test("web: with a notice the content ends clear of it, without one the list is not padded", () => {
    const originalOs = Platform.OS;
    Object.defineProperty(Platform, "OS", { value: "web", configurable: true });
    try {
      const { rerender } = render(<NativeDataTable {...props} />);
      const bottomPadding = () => {
        const content = screen.getByTestId("history").firstElementChild;
        if (content === null) throw new Error("the list has no content container");
        return getComputedStyle(content).paddingBottom;
      };
      expect(bottomPadding()).not.toBe(`${FAB_CLEARANCE}px`);
      rerender(<NativeDataTable {...props} toolbarNotice={<span>Show 2 changes</span>} />);
      expect(bottomPadding()).toBe(`${FAB_CLEARANCE}px`);
    } finally {
      cleanup();
      Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
    }
  });

  for (const os of ["ios", "android", "web"]) {
    test(`${os}: a notice floats beside the scrolling list, so no row moves`, () => {
      const originalOs = Platform.OS;
      Object.defineProperty(Platform, "OS", { value: os, configurable: true });
      try {
        const { rerender } = render(<NativeDataTable {...props} />);
        const list = screen.getByTestId("history");
        const textBefore = list.textContent;

        rerender(<NativeDataTable {...props} toolbarNotice={<span>Show 2 changes</span>} />);

        const lane = screen.getByTestId("list-notice");
        expect(lane.textContent).toBe("Show 2 changes");
        expect(getComputedStyle(lane).position).toBe("absolute");
        expect(screen.getByTestId("history")).toBe(list);
        expect(list.contains(lane)).toBe(false);
        expect(list.textContent).toBe(textBefore);
      } finally {
        cleanup();
        Object.defineProperty(Platform, "OS", { value: originalOs, configurable: true });
      }
    });
  }

  test("outside the context the list is virtualized as before", () => {
    render(<NativeDataTable {...props} />);
    expect(scrollingElements(screen.getByTestId("history")).length).toBeGreaterThan(0);
  });

  test("draws its rows in a card without a virtualized list", () => {
    render(
      <EmbeddedRowsContext value>
        <NativeDataTable {...props} />
      </EmbeddedRowsContext>,
    );
    expect(scrollingElements(screen.getByTestId("history"))).toEqual([]);
    screen.getByTestId("row-u1");
    screen.getByTestId("row-u2");
    expect(sitsOnCard(screen.getByTestId("row-u1"))).toBe(true);
    expect(screen.queryByText("›")).toBeNull();
  });

  test("shows a multiline column in full, as its own paragraph without the column label", () => {
    render(
      <EmbeddedRowsContext value>
        <NativeDataTable {...props} />
      </EmbeddedRowsContext>,
    );
    expect(isSingleLine(screen.getByText(LONG_BODY))).toBe(false);
    expect(isCutOff(screen.getByText("Status: Offen"))).toBe(true);
    expect(screen.queryByText(/Update:/)).toBeNull();
  });

  test("outside the context a row that opens nothing shows its long text in full", () => {
    render(<NativeDataTable {...props} />);
    expect(isSingleLine(screen.getByText(LONG_BODY))).toBe(false);
  });

  test("outside the context a row that opens a page keeps the subtitle cut off after two lines", () => {
    render(<NativeDataTable {...props} onRowClick={() => {}} />);
    expect(isCutOff(screen.getByText(/Update: Anmeldung/))).toBe(true);
  });

  test("the text of a row that opens nothing ends before the card edge", () => {
    render(
      <EmbeddedRowsContext value>
        <NativeDataTable {...props} />
      </EmbeddedRowsContext>,
    );
    const body = screen.getByText(LONG_BODY).parentElement;
    expect(getComputedStyle(body as HTMLElement).paddingRight).toBe("16px");
  });

  test("an empty list shows just its text", () => {
    render(
      <EmbeddedRowsContext value>
        <NativeDataTable {...props} rows={[]} emptyState="Noch keine Updates" />
      </EmbeddedRowsContext>,
    );
    screen.getByText("Noch keine Updates");
    expect(scrollingElements(screen.getByTestId("history"))).toEqual([]);
  });

  test("inside the real form the list is a card of rows, not a list in the scroll view", () => {
    render(
      <NativeForm onSubmit={() => {}} testId="form">
        <NativeDataTable {...props} />
      </NativeForm>,
    );
    expect(scrollingElements(screen.getByTestId("history"))).toEqual([]);
    expect(isSingleLine(screen.getByText(LONG_BODY))).toBe(false);
  });
});
