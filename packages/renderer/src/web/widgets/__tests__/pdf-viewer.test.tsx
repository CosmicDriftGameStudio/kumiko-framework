// PdfViewer: page fit, toolbar, search, hits set by the host, scroll anchoring.
import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { type ComponentProps, Suspense } from "react";
import { fireEvent, render, screen, waitFor } from "../../__tests__/test-utils.tsx";
import { PdfViewer } from "../pdf-viewer.tsx";
import { stubsRestoredAfterEach } from "./_widget-stage.tsx";

// Stands in for pdf.js' TextLayer: writes the page's text items as spans, like the real layer.
class FakeTextLayer {
  constructor(private readonly options: { container: HTMLElement; textContentSource: string[] }) {}
  render(): Promise<void> {
    for (const text of this.options.textContentSource) {
      const span = document.createElement("span");
      span.textContent = text;
      this.options.container.append(span);
    }
    return Promise.resolve();
  }
  cancel(): void {}
}
mock.module("pdfjs-dist", () => ({ TextLayer: FakeTextLayer }));

const PAGE_TEXTS = [
  ["Techem Energy Services", "Heizkostenabrechnung"],
  ["Ergebnis je Nutzeinheit"],
  ["Heizung Whg. 3", "Heizung Whg. 4"],
];

// React's use() reads status/value off a settled thenable instead of suspending, so the viewer
// mounts synchronously.
function settled<T>(value: T): Promise<T> {
  return Object.assign(Promise.resolve(value), { status: "fulfilled" as const, value });
}

// pdf.js itself is not loadable in happy-dom; the viewer only needs page geometry and text.
function fakeDocument(): PDFDocumentProxy {
  const pages = PAGE_TEXTS.map((items) => ({
    getViewport: ({ scale }: { scale: number }) => ({ width: 595 * scale, height: 842 * scale }),
    getTextContent: async () => ({ items: items.map((str) => ({ str })) }),
    streamTextContent: () => items,
    render: () => ({ promise: Promise.resolve(), cancel: () => {} }),
  }));
  const document = {
    numPages: pages.length,
    getPage: (pageNumber: number) => settled(pages[pageNumber - 1]),
  };
  // test double for the pdf.js document proxy, which cannot be constructed without a real PDF
  return document as unknown as PDFDocumentProxy;
}

const viewer = (props: Partial<ComponentProps<typeof PdfViewer>> = {}) => (
  <Suspense fallback={null}>
    <PdfViewer document={fakeDocument()} {...props} />
  </Suspense>
);

function jumpToPage(pageNumber: string): void {
  const input = screen.getByLabelText("Page number");
  fireEvent.change(input, { target: { value: pageNumber } });
  fireEvent.keyDown(input, { key: "Enter" });
}

function searchFor(term: string): void {
  fireEvent.click(screen.getByLabelText("Search in document"));
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: term } });
}

const matchCount = () => screen.getByTestId("pdf-match-count").textContent;
const zoom = () => screen.getByTestId("pdf-zoom").textContent;

class IdleIntersectionObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

const stubProperty = stubsRestoredAfterEach();
// Without IntersectionObserver every slot counts as seen, so the pages render.
const renderEveryPage = () =>
  stubProperty(globalThis, "IntersectionObserver", { value: undefined });

const scrolledPages: string[] = [];
const scrolledHits: string[] = [];
const scrolledSheets: string[] = [];
const scrollOrder: string[] = [];

beforeEach(() => {
  scrolledPages.length = 0;
  scrolledHits.length = 0;
  scrolledSheets.length = 0;
  scrollOrder.length = 0;
  stubProperty(globalThis, "IntersectionObserver", { value: IdleIntersectionObserver });
  const value = function (this: Element, options?: boolean | ScrollIntoViewOptions) {
    const block = typeof options === "object" ? (options.block ?? "") : "";
    const isHit = this.classList.contains("pdf-hit-active");
    scrollOrder.push(`${isHit ? "hit" : (this.getAttribute("data-pdf-page") ?? "sheet")}:${block}`);
    if (isHit) scrolledHits.push(this.textContent ?? "");
    const slot = this.closest("[data-pdf-page]");
    if (slot !== null && slot !== this)
      scrolledSheets.push(slot.getAttribute("data-pdf-page") ?? "");
    scrolledPages.push(this.getAttribute("data-pdf-page") ?? "");
  };
  stubProperty(Element.prototype, "scrollIntoView", { value });
});

describe("PdfViewer fit-page with pagesOnly", () => {
  const PAGE_HEIGHT = 842 * (96 / 72);

  beforeEach(() => {
    // A wide pane, so only the height can limit the scale.
    stubProperty(HTMLElement.prototype, "clientWidth", { get: () => 2000 });
    stubProperty(HTMLElement.prototype, "clientHeight", { get: () => 400 });
  });

  function placeholderHeight(): number {
    const placeholder = screen.getByTestId("pdf-page-1").querySelector(":scope > div > div");
    return Number.parseFloat((placeholder as HTMLElement).style.height);
  }

  test("a tall page in a short pane shrinks to the pane height", async () => {
    render(viewer({ pagesOnly: true }));
    await screen.findByTestId("pdf-page-1");
    expect(placeholderHeight()).toBeCloseTo(400, 3);
  });

  test("without pagesOnly the page only fits the width", async () => {
    render(viewer());
    await screen.findByTestId("pdf-page-1");
    expect(placeholderHeight()).toBeCloseTo(PAGE_HEIGHT, 3);
  });
});

describe("PdfViewer", () => {
  test("shows toolbar, thumbnail rail and one slot per page before rendering a page", async () => {
    render(viewer());
    await screen.findByTestId("pdf-toolbar");
    screen.getByLabelText("Page number");
    screen.getByText("of 3");
    expect(zoom()).toBe("100 %");
    screen.getByRole("navigation", { name: "Pages" });
    screen.getByTestId("pdf-thumbnail-3");
    screen.getByTestId("pdf-page-2");
    expect(screen.getByTestId("pdf-page-2").querySelector("canvas")).toBeNull();
  });

  test("a default viewer keeps its 480px floor", async () => {
    render(viewer());
    expect((await screen.findByTestId("pdf-viewer")).className).toContain("min-h-[480px]");
  });

  test("fill drops the floor so the host layout sizes the viewer", async () => {
    render(viewer({ fill: true }));
    const pane = await screen.findByTestId("pdf-viewer");
    expect(pane.className).not.toContain("min-h-[480px]");
    expect(pane.className).toContain("min-h-0");
  });

  test("page input jumps to the page and reports it", async () => {
    const onPageChange = mock((_page: number) => {});
    render(viewer({ onPageChange }));
    await screen.findByLabelText("Page number");
    jumpToPage("3");
    expect(scrolledPages).toContain("3");
    expect(onPageChange).toHaveBeenCalledWith(3);
    expect(screen.getByTestId("pdf-thumbnail-3").getAttribute("aria-current")).toBe("page");
  });

  test("an out-of-range page number is clamped", async () => {
    render(viewer());
    await screen.findByLabelText("Page number");
    jumpToPage("99");
    expect(scrolledPages).toContain("3");
  });

  test("zoom buttons step the percentage", async () => {
    render(viewer());
    await screen.findByTestId("pdf-toolbar");
    fireEvent.click(screen.getByLabelText("Zoom in"));
    expect(zoom()).toBe("125 %");
    fireEvent.click(screen.getByLabelText("Zoom out"));
    fireEvent.click(screen.getByLabelText("Zoom out"));
    expect(zoom()).toBe("75 %");
  });

  test("search counts matches across pages, steps through them and jumps to the page", async () => {
    render(viewer());
    await screen.findByTestId("pdf-toolbar");
    searchFor("heizung");
    // The scroll runs in a passive effect after the render that shows the count.
    await waitFor(() => {
      expect(matchCount()).toBe("Match 1 of 2");
      expect(scrolledPages).toContain("3");
    });
    fireEvent.click(screen.getByLabelText("Next match"));
    expect(matchCount()).toBe("Match 2 of 2");
    fireEvent.click(screen.getByLabelText("Next match"));
    expect(matchCount()).toBe("Match 1 of 2");
  });

  test("a term without hits says so", async () => {
    render(viewer());
    await screen.findByTestId("pdf-toolbar");
    searchFor("Wasserschaden");
    await waitFor(() => expect(matchCount()).toBe("No match"));
  });

  test("searchTerm opens the search on the first hit", async () => {
    render(viewer({ searchTerm: "Nutzeinheit" }));
    await waitFor(() => {
      expect(matchCount()).toBe("Match 1 of 1");
      expect(scrolledPages).toContain("2");
    });
    expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("Nutzeinheit");
  });

  test("a controlled matchIndex scrolls to that hit and reports count and index", async () => {
    const onMatchesChange = mock((_info: { count: number; index: number }) => {});
    const hosted = { searchTerm: "heiz", onMatchesChange };
    const { rerender } = render(viewer({ ...hosted, matchIndex: 0 }));
    await waitFor(() => expect(onMatchesChange).toHaveBeenCalledWith({ count: 3, index: 0 }));
    expect(scrolledPages).toContain("1");
    scrolledPages.length = 0;
    rerender(viewer({ ...hosted, matchIndex: 2 }));
    await waitFor(() => expect(onMatchesChange).toHaveBeenCalledWith({ count: 3, index: 2 }));
    expect(scrolledPages).toContain("3");
  });

  test("pagesOnly shows the pages and the host-stepped hit without rail and toolbar", async () => {
    const onMatchesChange = mock((_info: { count: number; index: number }) => {});
    render(viewer({ searchTerm: "Whg. 4", matchIndex: 0, onMatchesChange, pagesOnly: true }));
    await screen.findByTestId("pdf-page-3");
    await waitFor(() => expect(onMatchesChange).toHaveBeenCalledWith({ count: 1, index: 0 }));
    expect(scrolledPages).toContain("3");
    expect(screen.queryByTestId("pdf-toolbar")).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Pages" })).toBeNull();
  });

  test("pages share the pane width at 100 % and only overflow when zoomed in", async () => {
    render(viewer());
    // Fit-to-width measures the pages at the pane's width.
    const pages = await screen.findByTestId("pdf-pages");
    expect(pages.className).toContain("w-full");
    expect(pages.className).not.toContain("w-max");
    fireEvent.click(screen.getByLabelText("Zoom in"));
    expect(screen.getByTestId("pdf-pages").className).toContain("w-max");
  });

  test("the active hit's page top comes into view first, then the hit itself", async () => {
    renderEveryPage();
    render(viewer({ searchTerm: "Whg. 4", matchIndex: 0 }));
    await waitFor(() => expect(scrolledHits).toEqual(["Whg. 4"]));
    const hitAt = scrollOrder.indexOf("hit:nearest");
    expect(scrollOrder[hitAt - 1]).toBe("sheet:start");
  });

  test("the opening page re-anchors once rendered, until the reader jumps elsewhere", async () => {
    renderEveryPage();
    render(viewer({ initialPage: 3 }));
    await waitFor(() => expect(scrolledSheets).toContain("3"));
    jumpToPage("1");
    scrolledSheets.length = 0;
    scrolledPages.length = 0;
    fireEvent.click(screen.getByLabelText("Zoom in"));
    await waitFor(() => expect(zoom()).toBe("125 %"));
    await screen.findByTestId("pdf-page-3");
    expect(scrolledSheets).not.toContain("3");
    expect(scrolledPages).not.toContain("3");
  });

  test("markTerm marks the passage and re-anchors its page, search stays usable", async () => {
    renderEveryPage();
    render(viewer({ markTerm: "Whg. 4", initialPage: 3 }));
    const page = await screen.findByTestId("pdf-page-3");
    await waitFor(() => expect(page.querySelector("mark.pdf-hit")?.textContent).toBe("Whg. 4"));
    expect(page.querySelector(".pdf-hit-active")).toBeNull();
    expect(scrolledHits).toEqual([]);
    expect(scrolledPages).toContain("3");
    await waitFor(() => expect(scrolledSheets).toContain("3"));
    expect(scrolledSheets).not.toContain("1");
    expect(screen.queryByRole("searchbox")).toBeNull();
    searchFor("Nutzeinheit");
    await waitFor(() => expect(matchCount()).toBe("Match 1 of 1"));
    await waitFor(() => expect(page.querySelector("mark.pdf-hit")).toBeNull());
  });
});
