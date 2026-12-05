import { describe, expect, test } from "bun:test";
import { resolveHomeScreenQn } from "../home-screen.ts";

describe("resolveHomeScreenQn", () => {
  test("without a home nav there is no answer, so the client keeps its own landing", () => {
    const features = [
      { featureName: "a", screens: [{ id: "list" }], navs: [{ screen: "a:screen:list" }] },
    ];
    expect(resolveHomeScreenQn(features)).toBeUndefined();
  });

  test("a home nav with a bare short screen id is qualified with its feature", () => {
    const features = [
      { featureName: "a", screens: [{ id: "list" }], navs: [{ screen: "list", home: true }] },
    ];
    expect(resolveHomeScreenQn(features)).toBe("a:screen:list");
  });

  test("the first home nav in menu order wins", () => {
    const features = [
      {
        featureName: "a",
        screens: [{ id: "late" }, { id: "early" }],
        navs: [
          { screen: "a:screen:late", home: true, order: 20 },
          { screen: "a:screen:early", home: true, order: 10 },
        ],
      },
      {
        featureName: "b",
        screens: [{ id: "other" }],
        navs: [{ screen: "b:screen:other", home: true, order: 10 }],
      },
    ];
    expect(resolveHomeScreenQn(features)).toBe("a:screen:early");
  });

  test("a home nav whose screen was stripped from the schema is skipped", () => {
    const features = [
      { featureName: "a", screens: [], navs: [{ screen: "a:screen:gone", home: true, order: 1 }] },
      {
        featureName: "b",
        screens: [{ id: "kept" }],
        navs: [{ screen: "b:screen:kept", home: true }],
      },
    ];
    expect(resolveHomeScreenQn(features)).toBe("b:screen:kept");
  });

  test("a home nav without a screen is ignored", () => {
    const features = [{ featureName: "a", screens: [], navs: [{ home: true }] }];
    expect(resolveHomeScreenQn(features)).toBeUndefined();
  });
});
