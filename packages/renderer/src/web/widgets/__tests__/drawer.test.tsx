import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import userEvent from "@testing-library/user-event";
import { act, atViewportWidth, fireEvent, render, screen } from "../../__tests__/test-utils.tsx";
import { Drawer, type DrawerPanelProps } from "../drawer.tsx";

type Props = Partial<DrawerPanelProps>;

const drawer = (props: Props = {}) => (
  <Drawer open={true} onOpenChange={() => {}} testId="drawer" {...props}>
    {props.children ?? <div>Body</div>}
  </Drawer>
);

function renderDrawer(props: Props = {}): HTMLElement {
  render(drawer(props));
  return screen.getByTestId("drawer");
}

function expectClasses(content: HTMLElement, present: string[], absent: string[]): void {
  for (const name of present) expect(content.className).toContain(name);
  for (const name of absent) expect(content.className).not.toContain(name);
}

const maximize = /maximize drawer width/i;
const maximizeButton = () => screen.getByRole("button", { name: maximize });
const valueNow = () => screen.getByRole("separator").getAttribute("aria-valuenow");
const sized = (defaultWidthPx: number) => ({ defaultWidthPx, minWidthPx: 300, maxWidthPx: 500 });
const RADIUS = "rounded-[2rem]";
const HEADER_VAR = "--shell-header-height";

describe("Drawer", () => {
  test("renders title + content when open", () => {
    renderDrawer({ title: "Mail" });
    screen.getByText("Mail");
    screen.getByText("Body");
  });

  test("footer wraps (flex-wrap) so many actions do not run past the panel edge", () => {
    renderDrawer({ title: "Mail", footer: <button type="button">Save</button> });
    const footer = screen
      .getByRole("button", { name: "Save" })
      .closest('[data-slot="sheet-footer"]');
    expect(footer).not.toBeNull();
    expect(footer?.className).toContain("flex-wrap");
  });

  test("open=false renders nothing", () => {
    render(drawer({ open: false, title: "Mail" }));
    expect(screen.queryByText("Body")).toBeNull();
  });

  test("Escape calls onOpenChange(false)", () => {
    const onOpenChange = mock((_open: boolean) => {});
    fireEvent.keyDown(renderDrawer({ title: "Mail", onOpenChange }), { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  describe("showCloseButton", () => {
    test("default true: Close button present in the header", () => {
      renderDrawer({ title: "Mail" });
      screen.getByRole("button", { name: "Close" });
    });

    test("false: no Close button, title and maximize remain", () => {
      renderDrawer({ title: "Mail", showCloseButton: false, resize: {} });
      expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
      screen.getByText("Mail");
      maximizeButton();
    });

    test("the header keeps clear of the corner buttons, maximize moves into the free corner", () => {
      const header = () => document.querySelector('[data-slot="sheet-header"]');
      const { unmount } = render(drawer({ title: "Mail", resize: {} }));
      expect(maximizeButton().className).toContain("right-14");
      expect(header()?.className).toContain("pr-24");
      unmount();

      render(drawer({ title: "Mail", showCloseButton: false, resize: {} }));
      expect(maximizeButton().className).toContain("right-4");
      expect(header()?.className).toContain("pr-12");
    });
  });

  describe("backdrop", () => {
    function overlayStyle(): CSSStyleDeclaration {
      const overlay = document.querySelector<HTMLElement>('[data-slot="sheet-overlay"]');
      if (overlay === null) throw new Error("sheet-overlay not found");
      return overlay.style;
    }

    test("default: no blur, 20% dimming", () => {
      renderDrawer({ title: "Mail" });
      expect(overlayStyle().backdropFilter).toBe("");
      expect(overlayStyle().backgroundColor).toBe("rgb(0 0 0 / 20%)");
    });

    test("backdrop={{ blurPx: 4 }}: backdrop-filter blur(4px)", () => {
      renderDrawer({ title: "Mail", backdrop: { blurPx: 4 } });
      expect(overlayStyle().backdropFilter).toBe("blur(4px)");
    });

    test("backdrop={{ dimPercent: 0 }}: no dimming", () => {
      renderDrawer({ title: "Mail", backdrop: { dimPercent: 0 } });
      expect(overlayStyle().backgroundColor).toBe("rgb(0 0 0 / 0%)");
    });
  });

  test.each<[string, Props, string[], string[]]>([
    [
      "default: flush against the right edge, full height, no radius, default width",
      { side: "right" },
      ["inset-y-0", "right-0", "border-l", "w-[max(600px,37.5vw)]"],
      [RADIUS],
    ],
    [
      'variant="floating": detached panel with margin and radius',
      { side: "right", variant: "floating" },
      ["inset-y-8", "right-8", RADIUS],
      [],
    ],
    [
      'variant="flush" side="right": inset-y-0, no radius, border-l only',
      { side: "right", variant: "flush" },
      ["inset-y-0", "border-l"],
      [RADIUS, "inset-y-8", "border-r"],
    ],
    [
      'variant="flush" side="left": border-r only',
      { side: "left", variant: "flush" },
      ["border-r"],
      ["border-l"],
    ],
    [
      "belowHeader + side=top: top offset instead of top-0",
      { side: "top", variant: "flush", belowHeader: true },
      [`top-(${HEADER_VAR})`],
      ["top-0"],
    ],
    [
      "belowHeader + side=bottom: unaffected (still bottom-anchored)",
      { side: "bottom", variant: "flush", belowHeader: true },
      ["bottom-0"],
      [HEADER_VAR],
    ],
    [
      "belowHeader + variant=floating: ignored, floating classes unchanged",
      { side: "right", variant: "floating", belowHeader: true },
      ["inset-y-8"],
      [HEADER_VAR],
    ],
  ])("panel classes, %s", (_name, props, present, absent) => {
    expectClasses(renderDrawer(props), present, absent);
  });

  describe("belowHeader", () => {
    test("default (false): variant=flush keeps inset-y-0 + h-full, no header offset", () => {
      const content = renderDrawer({ side: "right", variant: "flush" });
      expectClasses(content, ["inset-y-0", "h-full"], []);
      expect(content.style.top).toBe("");
    });

    test.each<[string, DrawerPanelProps["side"], string[]]>([
      ["right", "right", ["inset-y-0", "h-auto"]],
      ["left", "left", ["h-auto"]],
    ])(
      "true + side=%s: top offset by the header var, sticks to bottom, h-full becomes h-auto",
      (_name, side, present) => {
        const content = renderDrawer({ side, variant: "flush", belowHeader: true });
        expect(content.style.top).toBe(`var(${HEADER_VAR})`);
        expect(content.style.bottom).toBe("0px");
        expectClasses(content, present, ["h-full"]);
      },
    );
  });

  describe("width", () => {
    test.each<[string, Props, string]>([
      ["width={420}: inline pixel width", { side: "right", width: 420 }, "420px"],
      ['width="30rem": CSS length as-is', { side: "right", width: "30rem" }, "30rem"],
      ["no width prop: class-driven, no inline width", { side: "right" }, ""],
      ['side="top": width prop is ignored', { side: "top", width: 420 }, ""],
      ["resize + width: resize wins", { side: "right", width: 420, resize: sized(350) }, "350px"],
    ])("%s", (_name, props, width) => {
      expect(renderDrawer(props).style.width).toBe(width);
    });

    test("a numeric width is capped by max-width 85vw", () => {
      expect(renderDrawer({ side: "right", width: 420 }).style.maxWidth).toBe("85vw");
    });
  });

  describe("resize", () => {
    test("clamps an out-of-range defaultWidthPx on initial render, before any interaction", () => {
      renderDrawer({ side: "right", resize: { ...sized(1200), maxWidthPx: 800 } });
      expect(valueNow()).toBe("800");
    });

    test.each<[string, number, NonNullable<DrawerPanelProps["resize"]>, string]>([
      ["follows max(600px, 37.5vw) without defaultWidthPx", 1920, {}, "720"],
      ["defaultWidthPx is also clamped to the max width", 2000, { defaultWidthPx: 5000 }, "1000"],
      ["has a 600px minimum on a narrow viewport", 800, {}, "600"],
      ["defaultWidthPx beats the viewport formula", 3000, { defaultWidthPx: 600 }, "600"],
    ])("initial width %s", (_name, viewport, resize, expected) => {
      atViewportWidth(viewport, () => {
        renderDrawer({ side: "right", resize });
        expect(valueNow()).toBe(expected);
      });
    });

    test("initial width is clamped to the max width when 37.5vw exceeds it", () => {
      atViewportWidth(8000, () => {
        renderDrawer({ side: "right", resize: {} });
        expect(screen.getByRole("separator").getAttribute("aria-valuemax")).toBe("1000");
        expect(valueNow()).toBe("1000");
      });
    });

    test("side='right': ArrowLeft grows, ArrowRight shrinks", () => {
      renderDrawer({ side: "right", resize: sized(400) });
      const handle = screen.getByRole("separator");
      expect(valueNow()).toBe("400");
      fireEvent.keyDown(handle, { key: "ArrowLeft" });
      expect(valueNow()).toBe("416");
      fireEvent.keyDown(handle, { key: "ArrowRight" });
      expect(valueNow()).toBe("400");
    });

    test("side='left': ArrowRight grows, ArrowLeft shrinks (direction mirrored)", () => {
      renderDrawer({ side: "left", resize: sized(400) });
      const handle = screen.getByRole("separator");
      fireEvent.keyDown(handle, { key: "ArrowRight" });
      expect(valueNow()).toBe("416");
      fireEvent.keyDown(handle, { key: "ArrowLeft" });
      expect(valueNow()).toBe("400");
    });

    test("clamps growth at maxWidthPx and shrink at minWidthPx (shift = 40px step)", () => {
      renderDrawer({ side: "right", resize: sized(490) });
      const handle = screen.getByRole("separator");
      fireEvent.keyDown(handle, { key: "ArrowLeft", shiftKey: true });
      expect(valueNow()).toBe("500");
      for (let i = 0; i < 20; i++) {
        fireEvent.keyDown(handle, { key: "ArrowRight", shiftKey: true });
      }
      expect(valueNow()).toBe("300");
    });

    test("maximize toggle switches aria-pressed and expands to maxWidthPx", () => {
      renderDrawer({ side: "right", resize: sized(400) });
      const button = maximizeButton();
      expect(button.getAttribute("aria-pressed")).toBe("false");
      fireEvent.click(button);
      expect(button.getAttribute("aria-pressed")).toBe("true");
      expect(valueNow()).toBe("500");
      fireEvent.click(button);
      expect(button.getAttribute("aria-pressed")).toBe("false");
      expect(valueNow()).toBe("400");
    });

    test("arrow key after maximize resizes from the maximized width, not the previous one", () => {
      renderDrawer({ side: "right", resize: sized(400) });
      fireEvent.click(maximizeButton());
      expect(valueNow()).toBe("500");
      fireEvent.keyDown(screen.getByRole("separator"), { key: "ArrowRight" });
      // The 400px `width` state is never updated while maximized.
      expect(valueNow()).toBe("484");
    });

    test("PointerDown on the handle locks text selection, PointerUp restores it", () => {
      renderDrawer({ side: "right", resize: sized(400) });
      const handle = screen.getByRole("separator");
      expect(document.body.style.userSelect).toBe("");
      fireEvent.pointerDown(handle, { pointerId: 1, clientX: 100 });
      expect(document.body.style.userSelect).toBe("none");
      fireEvent.pointerUp(handle, { pointerId: 1, clientX: 100 });
      expect(document.body.style.userSelect).toBe("");
    });

    test("a drawer that closes during the drag restores text selection", () => {
      const { unmount } = render(drawer({ side: "right", resize: sized(400) }));
      fireEvent.pointerDown(screen.getByRole("separator"), { pointerId: 1, clientX: 100 });
      expect(document.body.style.userSelect).toBe("none");
      unmount();
      expect(document.body.style.userSelect).toBe("");
    });

    test.each<[string, Props]>([
      ["side='top' with resize set (vertical)", { side: "top", resize: { defaultWidthPx: 400 } }],
      ["resize prop omitted", { side: "right" }],
    ])("%s: no resize handle, no maximize button", (_name, props) => {
      renderDrawer(props);
      expect(screen.queryByRole("separator")).toBeNull();
      expect(screen.queryByRole("button", { name: maximize })).toBeNull();
    });
  });

  describe("narrow viewport", () => {
    // Restore the exact descriptor, otherwise the mock leaks into later test files.
    let originalDescriptor: PropertyDescriptor | undefined;

    function mockMatchMedia(matches: boolean): void {
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        writable: true,
        value: (query: string) => ({
          matches,
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        }),
      });
    }

    beforeEach(() => {
      originalDescriptor = Object.getOwnPropertyDescriptor(window, "matchMedia");
    });

    afterEach(() => {
      if (originalDescriptor) {
        Object.defineProperty(window, "matchMedia", originalDescriptor);
      } else {
        delete (window as unknown as { matchMedia?: unknown }).matchMedia;
      }
    });

    test.each<[string, Props, string[], string[]]>([
      [
        "full-screen classes replace the floating panel treatment",
        { side: "right" },
        ["inset-0", "w-full"],
        [RADIUS, "inset-y-8"],
      ],
      [
        "side=bottom stays docked to the bottom edge instead of going full-screen",
        { side: "bottom" },
        ["bottom-0", "h-auto"],
        ["inset-0", "h-full"],
      ],
      [
        "belowHeader: fullscreen unaffected (already covers the header)",
        { side: "right", variant: "flush", belowHeader: true },
        ["inset-0"],
        [HEADER_VAR],
      ],
    ])("narrow: %s", (_name, props, present, absent) => {
      mockMatchMedia(true);
      expectClasses(renderDrawer(props), present, absent);
    });

    test('narrow with variant="flush": fullscreen unaffected, no inline width', () => {
      mockMatchMedia(true);
      const content = renderDrawer({ side: "right", variant: "flush", width: 420 });
      expectClasses(content, ["inset-0", "w-full"], [RADIUS, "inset-y-8", "border-l"]);
      expect(content.style.width).toBe("");
    });

    test("narrow: panelClassName reaches the bottom sheet, not a full-screen panel", () => {
      mockMatchMedia(true);
      const panelClassName = "max-h-[60vh]";
      const { rerender } = render(drawer({ side: "bottom", panelClassName }));
      expect(screen.getByTestId("drawer").className).toContain(panelClassName);
      rerender(drawer({ side: "right", panelClassName }));
      expect(screen.getByTestId("drawer").className).not.toContain(panelClassName);
    });

    test("narrow with resize set: no inline width, no resize handle, no maximize button", () => {
      mockMatchMedia(true);
      expect(renderDrawer({ side: "right", resize: {} }).style.width).toBe("");
      expect(screen.queryByRole("separator")).toBeNull();
      expect(screen.queryByRole("button", { name: maximize })).toBeNull();
    });

    test("wide (regression clamp): inline width and handle still present with resize set", () => {
      mockMatchMedia(false);
      expect(renderDrawer({ side: "right", resize: sized(400) }).style.width).toBe("400px");
      screen.getByRole("separator");
    });
  });

  describe("modal", () => {
    const queryOverlay = () => document.querySelector('[data-slot="sheet-overlay"]');

    // Radix registers its outside-pointerdown listener in a setTimeout(0), and only the click
    // after that pointerdown dismisses. Without both, modal={false} would pass for any drawer.
    async function clickOutside(): Promise<void> {
      const pageBehind = document.createElement("div");
      document.body.appendChild(pageBehind);
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      await act(async () => {
        fireEvent.pointerDown(pageBehind);
        fireEvent.click(pageBehind);
      });
      pageBehind.remove();
    }

    test("default (no modal prop): overlay element present, page behind locked", () => {
      renderDrawer({ title: "Mail" });
      expect(queryOverlay()).not.toBeNull();
      expect(document.body.style.pointerEvents).toBe("none");
    });

    test("modal={false}: no overlay element, page behind stays selectable", () => {
      renderDrawer({ title: "Mail", modal: false });
      expect(queryOverlay()).toBeNull();
      screen.getByText("Body");
      // Radix locking the body's pointer events is what actually blocks selecting the page text.
      expect(document.body.style.pointerEvents).not.toBe("none");
    });

    test("modal={false}: Escape still closes", () => {
      const onOpenChange = mock((_open: boolean) => {});
      const content = renderDrawer({ title: "Mail", modal: false, onOpenChange });
      fireEvent.keyDown(content, { key: "Escape" });
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    test("default: a click beside the drawer closes it", async () => {
      const onOpenChange = mock((_open: boolean) => {});
      renderDrawer({ title: "Mail", onOpenChange });
      await clickOutside();
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    test("modal={false}: a click beside the drawer does NOT close it", async () => {
      const onOpenChange = mock((_open: boolean) => {});
      renderDrawer({ title: "Mail", modal: false, onOpenChange });
      await clickOutside();
      expect(onOpenChange).not.toHaveBeenCalled();
    });
  });

  describe("content inset of a non-modal side drawer", () => {
    const INSET_RIGHT = "--kumiko-drawer-inset-right";
    const INSET_LEFT = "--kumiko-drawer-inset-left";
    const originals = new Map<string, PropertyDescriptor | undefined>();
    let observerCallbacks: Array<() => void> = [];

    function stub(target: object, name: string, value: unknown): void {
      originals.set(name, Object.getOwnPropertyDescriptor(target, name));
      Object.defineProperty(target, name, { configurable: true, writable: true, value });
    }

    function restore(target: object, name: string): void {
      const original = originals.get(name);
      if (original) Object.defineProperty(target, name, original);
      else delete (target as Record<string, unknown>)[name];
    }

    function mockLayout(narrow: boolean, layout: { left: number; width: number }): void {
      stub(window, "matchMedia", (query: string) => ({
        matches: narrow,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }));
      stub(window, "innerWidth", 1280);
      stub(HTMLElement.prototype, "offsetLeft", undefined);
      Object.defineProperty(HTMLElement.prototype, "offsetLeft", {
        configurable: true,
        get: () => layout.left,
      });
      Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
        configurable: true,
        get: () => layout.width,
      });
    }

    beforeEach(() => {
      observerCallbacks = [];
      stub(
        globalThis,
        "ResizeObserver",
        class {
          constructor(callback: () => void) {
            observerCallbacks.push(callback);
          }
          observe(): void {}
          disconnect(): void {}
        },
      );
      originals.set(
        "offsetWidth",
        Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth"),
      );
    });

    afterEach(() => {
      restore(window, "matchMedia");
      restore(window, "innerWidth");
      restore(globalThis, "ResizeObserver");
      restore(HTMLElement.prototype, "offsetLeft");
      restore(HTMLElement.prototype, "offsetWidth");
      document.documentElement.style.removeProperty(INSET_RIGHT);
      document.documentElement.style.removeProperty(INSET_LEFT);
    });

    const insetOf = (property: string): string =>
      document.documentElement.style.getPropertyValue(property);

    test("an open non-modal right drawer publishes its occupied width, closing removes it", () => {
      mockLayout(false, { left: 880, width: 400 });
      const view = render(drawer({ side: "right", modal: false }));
      expect(insetOf(INSET_RIGHT)).toBe("400px");
      expect(insetOf(INSET_LEFT)).toBe("");

      view.rerender(drawer({ open: false, side: "right", modal: false }));
      expect(insetOf(INSET_RIGHT)).toBe("");
    });

    test("a resize of the sheet republishes the width, unmount removes it", () => {
      const layout = { left: 880, width: 400 };
      mockLayout(false, layout);
      const view = render(drawer({ side: "right", modal: false }));
      layout.left = 780;
      act(() => {
        for (const callback of observerCallbacks) callback();
      });
      expect(insetOf(INSET_RIGHT)).toBe("500px");
      view.unmount();
      expect(insetOf(INSET_RIGHT)).toBe("");
    });

    test("a left drawer publishes the left inset", () => {
      mockLayout(false, { left: 0, width: 360 });
      renderDrawer({ side: "left", modal: false });
      expect(insetOf(INSET_LEFT)).toBe("360px");
      expect(insetOf(INSET_RIGHT)).toBe("");
    });

    test.each<[string, boolean, { left: number; width: number }, Props]>([
      ["a modal drawer never publishes an inset", false, { left: 880, width: 400 }, {}],
      [
        "a narrow viewport keeps overlaying and publishes no inset",
        true,
        { left: 0, width: 1280 },
        { modal: false },
      ],
    ])("%s", (_name, narrow, layout, props) => {
      mockLayout(narrow, layout);
      renderDrawer({ side: "right", ...props });
      expect(insetOf(INSET_RIGHT)).toBe("");
    });
  });
});

describe("Drawer initial focus", () => {
  const withActions = (initialFocus?: "container" | "first") =>
    drawer({
      title: "Proposal",
      footer: <button type="button">Keep</button>,
      ...(initialFocus !== undefined && { initialFocus }),
      children: <button type="button">Accept</button>,
    });
  const panelContainsFocus = () => screen.getByTestId("drawer").contains(document.activeElement);

  test("default: focus lands on the panel, not on a button", () => {
    render(withActions());
    expect(document.activeElement).toBe(screen.getByTestId("drawer"));
    expect(document.activeElement?.tagName).not.toBe("BUTTON");
  });

  test("default: Tab from the panel reaches the first control", async () => {
    const user = userEvent.setup();
    render(withActions());
    await user.tab();
    expect(document.activeElement?.tagName).toBe("BUTTON");
    expect(panelContainsFocus()).toBe(true);
  });

  test('initialFocus="first" restores focus on the first focusable element', () => {
    render(withActions("first"));
    expect(document.activeElement?.tagName).toBe("BUTTON");
    expect(panelContainsFocus()).toBe(true);
  });
});
