import { describe, expect, test } from "bun:test";
import { findUndeclaredNativeScreens, formatNativeScreenWarning } from "../native-screen-gaps";

type FeatureInput = Parameters<typeof findUndeclaredNativeScreens>[0][number];

const renderer = { react: () => null, native: null };

function feature(name: string, screens: Record<string, object>): FeatureInput {
  // The test feeds only the two fields the finder reads.
  return { name, screens } as unknown as FeatureInput;
}

describe("findUndeclaredNativeScreens", () => {
  test("lists hand-built screens without a native decision, skipping declared, dormant and declarative ones", () => {
    const features = [
      feature("billing", {
        undecided: { id: "invoice-print", type: "custom", renderer },
        webOnly: { id: "report", type: "custom", renderer, native: "web-only" },
        done: { id: "profile", type: "custom", renderer, native: "implemented" },
        quiet: { id: "settings-area", type: "custom", renderer, dormant: true },
        list: { id: "invoice-list", type: "entityList" },
      }),
      feature("crm", { undecided: { id: "map", type: "custom", renderer } }),
    ];
    expect(findUndeclaredNativeScreens(features)).toEqual(["billing:invoice-print", "crm:map"]);
  });

  test("the warning names every screen", () => {
    const lines = formatNativeScreenWarning(["billing:invoice-print", "crm:map"]);
    expect(lines[0]).toContain("2 hand-built screens");
    expect(lines).toContain("    billing:invoice-print");
    expect(lines).toContain("    crm:map");
  });
});
