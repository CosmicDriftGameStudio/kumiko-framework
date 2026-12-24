import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { createPortal } from "react-dom";
import { FloatingPanel, type FloatingPanelProps } from "../widgets/floating-panel.tsx";
import { FLOATING_PANEL_MARGIN_PX } from "../widgets/floating-panel-geometry.ts";
import { act, fireEvent, render, screen } from "./test-utils.tsx";

const STORAGE_KEY = "test:floating-panel";
/** Where a panel opens in the 1280x800 viewport: 400x560 with 24px to the right and bottom. */
const DOCKED = { x: 856, y: 216, width: 400, height: 560 };

type HappyDomWindow = {
  readonly happyDOM: {
    setViewport: (viewport: { width: number; height: number }) => void;
  };
};
function setViewport(width: number, height: number): void {
  act(() => (window as unknown as HappyDomWindow).happyDOM.setViewport({ width, height }));
}

const showPanel = (props: Partial<FloatingPanelProps> = {}) =>
  render(
    <FloatingPanel
      title="Assistant"
      headerActions={<button type="button">Close</button>}
      testId="panel"
      {...props}
    >
      <p>Body</p>
    </FloatingPanel>,
  );
const panel = () => screen.getByRole("dialog");
const geometry = () => {
  const { left, top, width, height } = panel().style;
  const [x, y] = [Number.parseFloat(left), Number.parseFloat(top)];
  return { x, y, width: Number.parseFloat(width), height: Number.parseFloat(height) };
};
const grip = () => screen.getByRole("button", { name: "Move panel" });
const edge = (side: string) =>
  screen.getByRole("separator", { name: `Resize panel from the ${side} edge` });

const stored = () => JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "null");
const store = (value: unknown) => window.localStorage.setItem(STORAGE_KEY, JSON.stringify(value));

const realStorage = window.localStorage;
const originalViewport = [window.innerWidth, window.innerHeight] as const;
beforeEach(() => {
  window.localStorage.clear();
  setViewport(1280, 800);
});
afterEach(() => {
  Object.defineProperty(window, "localStorage", { configurable: true, value: realStorage });
  window.localStorage.clear();
  setViewport(...originalViewport);
});

describe("FloatingPanel", () => {
  test("is a non-modal dialog in body, named by its title, docked bottom right", () => {
    showPanel();
    expect(screen.getByRole("dialog", { name: "Assistant" }).parentElement).toBe(document.body);
    expect(panel().getAttribute("aria-modal")).toBe("false");
    expect(panel().textContent).toContain("Body");
    expect(geometry()).toEqual(DOCKED);
  });

  test("defaultGeometry overrides where it opens", () => {
    const defaultGeometry = { x: 30, y: 40, width: 300, height: 300 };
    showPanel({ defaultGeometry });
    expect(geometry()).toEqual(defaultGeometry);
  });
});

describe("FloatingPanel by keyboard", () => {
  // The opposite edge stays in place while resizing.
  test.each<[string, () => HTMLElement, key: string, shiftKey: boolean, Partial<typeof DOCKED>]>([
    ["the grip moves by 16px", grip, "ArrowLeft", false, { x: 840 }],
    ["the grip moves by 40px with Shift", grip, "ArrowUp", true, { y: 176 }],
    ["the left edge resizes", () => edge("left"), "ArrowLeft", false, { x: 840, width: 416 }],
    ["the top edge resizes", () => edge("top"), "ArrowUp", false, { y: 200, height: 576 }],
    ["the top edge ignores horizontal arrows", () => edge("top"), "ArrowLeft", false, {}],
    ["the bottom edge resizes", () => edge("bottom"), "ArrowUp", false, { height: 544 }],
  ])("%s and the result is stored", (_name, handle, key, shiftKey, change) => {
    showPanel({ storageKey: STORAGE_KEY });
    fireEvent.keyDown(handle(), { key, shiftKey });
    expect(geometry()).toEqual({ ...DOCKED, ...change });
    expect({ ...DOCKED, ...stored() }).toEqual({ ...DOCKED, ...change });
  });

  test("without a storageKey nothing is stored", () => {
    showPanel();
    fireEvent.keyDown(grip(), { key: "ArrowLeft" });
    expect(window.localStorage).toHaveLength(0);
  });

  test("moving stops 16px before the viewport's edge", () => {
    showPanel({ defaultGeometry: { x: 0, y: 0 } });
    fireEvent.keyDown(grip(), { key: "ArrowLeft" });
    fireEvent.keyDown(grip(), { key: "ArrowUp" });
    expect(geometry()).toMatchObject({ x: 16, y: 16 });
  });

  test("resizing stops at the minimum; the separators describe orientation and values", () => {
    showPanel({ minWidthPx: 380 });
    const right = edge("right");
    expect(edge("left").getAttribute("aria-orientation")).toBe("vertical");
    expect(edge("top").getAttribute("aria-orientation")).toBe("horizontal");
    expect(right.getAttribute("aria-valuenow")).toBe("400");
    fireEvent.keyDown(right, { key: "ArrowLeft" });
    fireEvent.keyDown(right, { key: "ArrowLeft" });
    expect(geometry().width).toBe(380);
    expect(right.getAttribute("aria-valuenow")).toBe("380");
    expect(right.getAttribute("aria-valuemin")).toBe("380");
  });
});

describe("FloatingPanel by pointer", () => {
  const header = () => {
    const element = screen.getByText("Assistant").parentElement;
    if (element === null) throw new Error("header not found");
    return element;
  };
  /** Presses on `from` and moves; the button is still down afterwards. */
  function drag(from: Element, byX: number, byY: number, moved: Element = from): void {
    fireEvent.pointerDown(from, { pointerId: 1, clientX: 500, clientY: 300 });
    fireEvent.pointerMove(moved, { pointerId: 1, clientX: 500 + byX, clientY: 300 + byY });
  }

  test.each([
    ["header", header],
    ["grip", grip],
  ])("dragging the %s moves the panel, stored only on release", (_name, handle) => {
    showPanel({ storageKey: STORAGE_KEY });
    drag(handle(), -40, -30);
    const moved = { ...DOCKED, x: 816, y: 186 };
    expect(geometry()).toEqual(moved);
    expect(stored()).toBeNull();
    fireEvent.pointerUp(handle(), { pointerId: 1, clientX: 460, clientY: 270 });
    expect(stored()).toEqual(moved);
  });

  test.each([
    ["header", header],
    ["button", () => screen.getByRole("button", { name: "Close" })],
  ])("a press on a header button starts no drag (move over the %s)", (_name, moved) => {
    showPanel();
    drag(screen.getByRole("button", { name: "Close" }), -100, -100, moved());
    expect(geometry()).toEqual(DOCKED);
  });

  // React events bubble through the portal into the header.
  test("a press on a portalled header menu neither drags nor swallows the click", () => {
    const onSelect = mock();
    const item = (
      <button type="button" role="menuitem" onClick={onSelect}>
        Clear
      </button>
    );
    showPanel({ headerActions: createPortal(item, document.body) });
    // false would mean preventDefault(), after which a browser fires no click.
    expect(fireEvent.pointerDown(screen.getByRole("menuitem"), { pointerId: 1 })).toBe(true);
    drag(screen.getByRole("menuitem"), -100, -100, header());
    fireEvent.click(screen.getByRole("menuitem"));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(geometry()).toEqual(DOCKED);
  });

  test("a corner resizes both ways, the top left one moves the origin with it", () => {
    showPanel({ defaultGeometry: { x: 200, y: 100, width: 400, height: 400 } });
    const corners = panel().querySelectorAll('div[aria-hidden="true"]');
    const [topLeft, bottomRight] = [corners[0], corners[3]];
    if (!topLeft || !bottomRight) throw new Error("corner handles missing");
    drag(bottomRight, 50, 40);
    fireEvent.pointerUp(bottomRight, { pointerId: 1 });
    expect(geometry()).toEqual({ x: 200, y: 100, width: 450, height: 440 });
    drag(topLeft, 30, 20);
    expect(geometry()).toEqual({ x: 230, y: 120, width: 420, height: 420 });
  });
});

describe("FloatingPanel storage", () => {
  test("a stored geometry is restored, clamped into the viewport", () => {
    const fitting = { x: 100, y: 50, width: 500, height: 400 };
    store(fitting);
    const { unmount } = showPanel({ storageKey: STORAGE_KEY });
    expect(geometry()).toEqual(fitting);
    unmount();
    store({ x: 5000, y: 5000, width: 9000, height: 9000 });
    showPanel({ storageKey: STORAGE_KEY });
    expect(geometry()).toEqual({ x: 32, y: 32, width: 1232, height: 752 });
  });

  test.each([
    ["invalid JSON", "{not json"],
    ["a non-object", "42"],
    ["null", "null"],
    ["a missing field", JSON.stringify({ x: 1, y: 2, width: 300 })],
    ["a non-number field", JSON.stringify({ x: "1", y: 2, width: 300, height: 300 })],
  ])("%s falls back to the default geometry", (_label, raw) => {
    window.localStorage.setItem(STORAGE_KEY, raw);
    showPanel({ storageKey: STORAGE_KEY });
    expect(geometry()).toEqual(DOCKED);
  });

  test("a storage that throws leaves the panel usable", () => {
    const deny = () => {
      throw new Error("storage denied");
    };
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: { getItem: deny, setItem: deny },
    });
    showPanel({ storageKey: STORAGE_KEY });
    expect(geometry()).toEqual(DOCKED);
    fireEvent.keyDown(grip(), { key: "ArrowLeft" });
    expect(geometry().x).toBe(840);
  });
});

describe("FloatingPanel and the viewport", () => {
  test("narrow: a full-screen sheet without handles that leaves the storage alone", () => {
    const wide = { x: 100, y: 50, width: 500, height: 400 };
    store(wide);
    setViewport(500, 800);
    showPanel({ storageKey: STORAGE_KEY });
    expect(panel().className).toContain("inset-0");
    expect(panel().style.left).toBe("");
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["Close"]);
    expect(screen.queryByRole("separator")).toBeNull();
    expect(panel().textContent).toContain("Body");
    expect(stored()).toEqual(wide);
  });

  test("back on a wide viewport the panel is fitted into it", () => {
    setViewport(500, 800);
    showPanel({ defaultGeometry: { x: 100, y: 50, width: 400, height: 500 } });
    // happy-dom reports a media query change only on a flip, so a first narrow resize primes it.
    setViewport(600, 800);
    setViewport(900, 300);
    expect(geometry().height).toBe(252);
  });

  test("a panel right of the middle keeps its distance to the right and bottom edge", () => {
    showPanel();
    setViewport(900, 500);
    expect(geometry()).toEqual({ x: 476, y: 24, width: 400, height: 452 });
  });

  test("it follows the right edge in both directions", () => {
    showPanel({ defaultGeometry: { x: 780, y: 100, width: 400, height: 400 } });
    setViewport(1000, 800);
    expect(geometry()).toMatchObject({ x: 500, y: 100 });
    setViewport(1100, 800);
    expect(geometry()).toMatchObject({ x: 600, y: 100 });
  });

  test("a panel near the left edge stays there", () => {
    showPanel({ defaultGeometry: { x: 40, y: 60, width: 400, height: 400 } });
    setViewport(900, 700);
    expect(geometry()).toMatchObject({ x: 40, y: 60 });
  });

  test("a panel wider than the viewport shrinks and keeps 16px to both sides", () => {
    const defaultGeometry = { x: 100, y: 100, width: 1000, height: 400 };
    showPanel({ defaultGeometry, maxWidthPx: 5000 });
    setViewport(800, 800);
    expect(geometry()).toMatchObject({ x: 16, width: 768 });
  });
});

describe("FloatingPanel with a fixed placement", () => {
  const showFixed = (props: Partial<FloatingPanelProps> = {}) => {
    const size = { widthPx: 420, heightPx: 600 };
    showPanel({ placement: { mode: "fixed", rightPx: 364, bottomPx: 24, ...size }, ...props });
    return screen.getByTestId("panel");
  };

  test("sits at its offsets, leaves room for them and has no handles", () => {
    const { style, innerHTML } = showFixed();
    expect([style.right, style.bottom, style.width, style.height]).toEqual([
      "364px",
      "24px",
      "420px",
      "600px",
    ]);
    expect(style.maxWidth).toBe(`calc(100vw - ${364 + FLOATING_PANEL_MARGIN_PX}px)`);
    expect(style.maxHeight).toBe(`calc(100vh - ${24 + FLOATING_PANEL_MARGIN_PX}px)`);
    expect(screen.queryByRole("button", { name: /move/i })).toBeNull();
    expect(screen.queryByRole("separator")).toBeNull();
    expect(innerHTML).not.toContain("cursor-grab");
  });

  test("ignores the storage", () => {
    const other = { x: 1, y: 1, width: 300, height: 300 };
    store(other);
    expect(showFixed({ storageKey: STORAGE_KEY }).style.width).toBe("420px");
    expect(stored()).toEqual(other);
  });

  test.each([
    [undefined, true],
    ["fill", false],
  ] as const)("bodyLayout=%p pads the body: %p", (bodyLayout, padded) => {
    showFixed({ bodyLayout });
    expect(screen.getByText("Body").parentElement?.classList.contains("p-4")).toBe(padded);
  });

  test("surface=ai paints the window", () => {
    expect(showFixed({ surface: "ai" }).className).toContain("bg-ai-surface");
  });
});
