// SidebarPanel tone (fw bedienkonzept point 8): a screen list can carry the
// page's own content colors instead of always reading as shell navigation.

import { describe, expect, test } from "bun:test";
import { fireEvent, render, screen } from "@testing-library/react";
import { SidebarPanel } from "../sidebar-panel.tsx";

describe("SidebarPanel — resize handle", () => {
  const handleSelector = '[data-kumiko-layout="sidebar-panel-handle"]';

  test("the default range renders the drag handle", () => {
    const { container } = render(<SidebarPanel>rows</SidebarPanel>);
    expect(container.querySelector(handleSelector)).not.toBeNull();
  });

  test("a fixed width (minWidth equals maxWidth) renders no handle", () => {
    const { container } = render(
      <SidebarPanel defaultWidth={240} minWidth={240} maxWidth={240}>
        rows
      </SidebarPanel>,
    );
    expect(container.querySelector(handleSelector)).toBeNull();
  });

  test("a panel that closes during the drag restores cursor and text selection", () => {
    const { container, unmount } = render(<SidebarPanel>rows</SidebarPanel>);
    const handle = container.querySelector(handleSelector);
    if (handle === null) throw new Error("handle not found");
    const { style } = document.body;
    fireEvent.pointerDown(handle, { pointerId: 1 });
    expect([style.cursor, style.userSelect]).toEqual(["col-resize", "none"]);
    unmount();
    expect([style.cursor, style.userSelect]).toEqual(["", ""]);
  });
});

describe("SidebarPanel — tone", () => {
  test("default (nav) keeps the shell's sidebar chrome classes", () => {
    render(
      <SidebarPanel>
        <div data-testid="child">rows</div>
      </SidebarPanel>,
    );
    const body = screen.getByTestId("child").parentElement;
    expect(body?.className).toContain("bg-sidebar");
    expect(body?.className).toContain("border-sidebar-border");
  });

  test("tone=surface drops the sidebar classes for content-colored ones", () => {
    render(
      <SidebarPanel tone="surface">
        <div data-testid="child">rows</div>
      </SidebarPanel>,
    );
    const body = screen.getByTestId("child").parentElement;
    expect(body?.className).toContain("bg-muted");
    expect(body?.className).toContain("border-border");
    expect(body?.className).not.toContain("bg-sidebar");
    expect(body?.className).not.toContain("border-sidebar-border");
  });
});
