import { describe, expect, test } from "bun:test";
import { DefaultPhotoGrid } from "../primitives/photo-grid.tsx";
import { DefaultRecordSteps } from "../primitives/record-steps.tsx";
import { render, screen } from "./test-utils.tsx";

describe("steps done icon", () => {
  test("done steps lead with a check, open ones with a circle, plain steps with nothing", () => {
    render(
      <DefaultRecordSteps
        title="Steps"
        emptyLabel="none"
        reasonLabel="Why"
        inTab
        items={[
          { id: "a", title: "Done one", done: true },
          { id: "b", title: "Open one", done: false },
          { id: "c", title: "Plain one" },
        ]}
        testId="s"
      />,
    );
    const icon = (id: string) =>
      screen.getByTestId(`record-step-${id}`).querySelector("[data-slot=step-icon]");
    expect(icon("a")?.getAttribute("data-done")).toBe("true");
    expect(icon("b")?.getAttribute("data-done")).toBe("false");
    expect(icon("c")).toBeNull();
  });
});

describe("photo tiles from URL columns", () => {
  test("a tile with imageUrl renders an img plus title, meta and italic text", () => {
    render(
      <DefaultPhotoGrid
        tiles={[
          {
            id: "p1",
            imageUrl: "https://example.com/a.jpg",
            title: "Front door",
            meta: "Level 2",
            text: "Looks stuck",
          },
        ]}
        testId="pg"
      />,
    );
    const tile = screen.getByTestId("pg-tile-p1");
    expect(tile.querySelector("img")?.getAttribute("src")).toBe("https://example.com/a.jpg");
    expect(screen.getByText("Front door").getAttribute("data-slot")).toBe("photo-title");
    expect(screen.getByText("Level 2").getAttribute("data-slot")).toBe("photo-meta");
    expect(screen.getByText("Looks stuck").className).toContain("italic");
  });
});
