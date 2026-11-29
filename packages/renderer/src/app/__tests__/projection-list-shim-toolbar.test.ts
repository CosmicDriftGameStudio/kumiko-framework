import { describe, expect, test } from "bun:test";
import type { ProjectionListScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { synthesizeProjectionScreen } from "../projection-list-shim.ts";

const base: ProjectionListScreenDefinition = {
  id: "contracts",
  type: "projectionList",
  query: "shop:query:contract:rows",
  columns: ["name"],
};

describe("synthesizeProjectionScreen toolbar options", () => {
  test("passes toolbarSort and toolbarActionsPlacement to the list screen", () => {
    const synthesized = synthesizeProjectionScreen({
      ...base,
      toolbarSort: true,
      toolbarActionsPlacement: "toolbar",
    });
    expect(synthesized.toolbarSort).toBe(true);
    expect(synthesized.toolbarActionsPlacement).toBe("toolbar");
  });

  test("passes narrowFacets to the list screen", () => {
    expect(synthesizeProjectionScreen({ ...base, narrowFacets: "pills" }).narrowFacets).toBe(
      "pills",
    );
    expect(synthesizeProjectionScreen(base).narrowFacets).toBeUndefined();
  });

  test("passes createIcon to the list screen and omits the key without one", () => {
    expect(synthesizeProjectionScreen({ ...base, createIcon: "calendar" }).createIcon).toBe(
      "calendar",
    );
    expect("createIcon" in synthesizeProjectionScreen(base)).toBe(false);
  });

  test("leaves both unset by default", () => {
    const synthesized = synthesizeProjectionScreen(base);
    expect(synthesized.toolbarSort).toBeUndefined();
    expect(synthesized.toolbarActionsPlacement).toBeUndefined();
  });
});
