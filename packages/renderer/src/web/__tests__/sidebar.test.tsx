import { describe, expect, test } from "bun:test";
import { createRef } from "react";
import { Sidebar } from "../layout/sidebar.tsx";
import {
  Sidebar as SheetSidebar,
  SidebarContent,
  SidebarProvider,
  SidebarRail,
  SidebarTrigger,
} from "../ui/sidebar.tsx";
import { atViewportWidth, fireEvent, render, renderWithSidebar, screen } from "./test-utils.tsx";

describe("Sidebar slots", () => {
  /** Slot name and content of every section, top to bottom. */
  const sections = () =>
    [...screen.getByTestId("sidebar").children].map((section) => [
      section.getAttribute("data-kumiko-layout"),
      section.textContent,
    ]);

  test("header, actions, nav and footer stand in this order with their content", () => {
    render(
      <Sidebar header="brand" actions="icons" footer="profile" testId="sidebar">
        nav-content
      </Sidebar>,
    );
    expect(sections()).toEqual([
      ["sidebar-header", "brand"],
      ["sidebar-actions", "icons"],
      ["sidebar-nav", "nav-content"],
      ["sidebar-footer", "profile"],
    ]);
  });

  test("with children only there is no header, actions or footer section", () => {
    render(<Sidebar testId="sidebar">nav</Sidebar>);
    expect(sections()).toEqual([["sidebar-nav", "nav"]]);
  });
});

test("SidebarRail is a click toggle: a pointer cursor, no resize cursor", () => {
  const { container } = renderWithSidebar(<SidebarRail />);
  const rail = container.querySelector("[data-slot='sidebar-rail']");
  expect(rail?.className).toContain("cursor-pointer");
  expect(rail?.className).not.toContain("resize");
});

test("the mobile sidebar sheet has inner padding", () => {
  atViewportWidth(500, () => {
    render(
      <SidebarProvider>
        <SidebarTrigger data-testid="open" />
        <SheetSidebar>
          <span data-testid="nav">nav</span>
        </SheetSidebar>
      </SidebarProvider>,
    );
    fireEvent.click(screen.getByTestId("open"));
    const nav = screen.getByTestId("nav");
    expect(nav.closest("[data-mobile='true']")).not.toBeNull();
    expect(nav.closest("div")?.className).toContain("px-2");
    expect(nav.closest("div")?.className).toContain("py-3");
  });
});

describe("SidebarContent scroll fade", () => {
  /** Scrolls 300px of visible content; happy-dom has no layout, so both heights are stubbed. */
  function scrolledTo(scrollTop: number, scrollHeight = 800, ref = createRef<HTMLDivElement>()) {
    render(
      <SidebarContent ref={ref} data-testid="nav">
        x
      </SidebarContent>,
    );
    const nav = screen.getByTestId("nav");
    Object.defineProperty(nav, "scrollHeight", { value: scrollHeight });
    Object.defineProperty(nav, "clientHeight", { value: 300 });
    nav.scrollTop = scrollTop;
    fireEvent.scroll(nav);
    return { nav, mask: nav.style.maskImage, hasMoreBelow: nav.hasAttribute("data-scroll-end") };
  }

  test("without overflow there is no mask, only bottom padding", () => {
    const { nav, mask, hasMoreBelow } = scrolledTo(0, 300);
    expect(mask).toBeFalsy();
    expect(hasMoreBelow).toBe(false);
    expect(nav.className).toContain("pb-4");
    expect(nav.className).not.toContain("mask-image");
  });

  test("at the top only the bottom edge fades", () => {
    const { mask, hasMoreBelow } = scrolledTo(0);
    expect(mask).toContain("to top");
    expect(hasMoreBelow).toBe(true);
  });

  test("at the very bottom only the top edge fades", () => {
    const { mask, hasMoreBelow } = scrolledTo(500);
    expect(mask).toContain("to bottom");
    expect(mask).not.toContain("calc(100%");
    expect(hasMoreBelow).toBe(false);
  });

  test("in the middle both edges fade", () => {
    expect(scrolledTo(200).mask).toContain("calc(100%");
  });

  test("a caller ref receives the element", () => {
    const ref = createRef<HTMLDivElement>();
    const { nav } = scrolledTo(0, 800, ref);
    expect(nav === ref.current).toBe(true);
  });
});
