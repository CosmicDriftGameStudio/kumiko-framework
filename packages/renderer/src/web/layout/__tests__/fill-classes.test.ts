import { describe, expect, test } from "bun:test";
import { fillClasses } from "../fill-classes.ts";

describe("fillClasses", () => {
  test("print lifts the height and the scroll box, so a long page is not cut off", () => {
    expect(fillClasses(true).provider.className).toContain("print:h-auto");
    expect(fillClasses(true).main).toContain("print:overflow-visible");
    expect(fillClasses(false).main).toContain("print:overflow-visible");
  });

  test("inset carries min-w-0 with and without fill, so wide content scrolls inside the inset", () => {
    expect(fillClasses(true).inset.split(" ")).toContain("min-w-0");
    expect(fillClasses(false).inset.split(" ")).toContain("min-w-0");
    expect(fillClasses(undefined).inset.split(" ")).toContain("min-w-0");
  });

  test("fill additionally constrains height on provider and inset", () => {
    // The marker lets styles.css shrink the shell below the offline banner.
    expect(fillClasses(true).provider).toEqual({
      className: "h-svh print:h-auto",
      "data-kumiko-fill": "true",
    });
    expect(fillClasses(true).inset.split(" ")).toContain("min-h-0");
    expect(fillClasses(undefined).provider).toEqual({});
    expect(fillClasses(undefined).inset.split(" ")).not.toContain("min-h-0");
  });
});
