// ListEmptyStateSpec.tip / icon: the tip is a hint box under the description, the icon leads it.

import { describe, expect, test } from "bun:test";
import { render, screen } from "@testing-library/react";
import { PrimitivesProvider } from "../../primitives.tsx";
import { createStubPrimitives } from "../../testing.ts";
import { ListEmptyStateBody, type ListEmptyStateContent } from "../list-empty-state.tsx";

const primitives = createStubPrimitives({
  Banner: ({ children, icon, testId }) => (
    <div data-testid={testId} data-icon={icon}>
      {children}
    </div>
  ),
  Text: ({ children }) => <span>{children}</span>,
});

function renderEmpty(content: ListEmptyStateContent) {
  return render(
    <PrimitivesProvider value={primitives}>
      <ListEmptyStateBody
        content={content}
        narrowed={false}
        createButton={undefined}
        translate={(key) => key}
      />
    </PrimitivesProvider>,
  );
}

describe("list empty state tip", () => {
  test("a tip shows as a hint box without an icon", () => {
    renderEmpty({ title: "Nothing yet", tip: "Import a file to start" });
    const tip = screen.getByTestId("render-list-empty-tip");
    expect(tip.textContent).toBe("Import a file to start");
    expect(tip.getAttribute("data-icon")).toBeNull();
  });

  test("an icon leads the tip", () => {
    renderEmpty({ title: "Nothing yet", tip: "Import a file to start", icon: "upload" });
    expect(screen.getByTestId("render-list-empty-tip").getAttribute("data-icon")).toBe("upload");
  });

  test("an empty list draws no icon at all, so nothing reads as done", () => {
    renderEmpty({ title: "Nothing yet" });
    expect(document.body.querySelector("svg, [data-icon]")).toBeNull();
  });

  test("an icon without a tip adds nothing", () => {
    renderEmpty({ title: "Nothing yet", icon: "upload" });
    expect(screen.queryByTestId("render-list-empty-tip")).toBeNull();
    expect(document.body.textContent).toBe("Nothing yet");
  });
});
