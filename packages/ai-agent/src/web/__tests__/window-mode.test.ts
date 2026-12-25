import { describe, expect, test } from "bun:test";
import { type LayerModeInput, layerModesOf } from "../window-mode.ts";

const openWide: LayerModeInput = {
  defaultModeProp: undefined,
  narrowViewport: false,
  compact: false,
  chosenOpenMode: null,
  open: true,
  minimized: false,
};

describe("layerModesOf", () => {
  test("floats on a wide viewport and docks on a narrow one until the user picks a mode", () => {
    expect(layerModesOf(openWide)).toEqual({ openMode: "floating", windowMode: "floating" });
    expect(layerModesOf({ ...openWide, narrowViewport: true })).toEqual({
      openMode: "docked",
      windowMode: "docked",
    });
  });

  test("the user's chosen mode wins over the default", () => {
    expect(layerModesOf({ ...openWide, chosenOpenMode: "docked" })).toEqual({
      openMode: "docked",
      windowMode: "docked",
    });
  });

  test("the compact window ignores a stored mode, since it offers no switch back", () => {
    expect(layerModesOf({ ...openWide, compact: true, chosenOpenMode: "docked" })).toEqual({
      openMode: "floating",
      windowMode: "floating",
    });
  });

  test("a quiet header ignores the default prop and a stored mode, since it offers no switch", () => {
    expect(
      layerModesOf({
        ...openWide,
        narrowViewport: true,
        quietHeader: true,
        defaultModeProp: "floating",
        chosenOpenMode: "floating",
      }),
    ).toEqual({ openMode: "docked", windowMode: "docked" });
  });

  test("a minimized window reports minimized but keeps its open mode", () => {
    expect(layerModesOf({ ...openWide, minimized: true, chosenOpenMode: "docked" })).toEqual({
      openMode: "docked",
      windowMode: "minimized",
    });
  });
});
