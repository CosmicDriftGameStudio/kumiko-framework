import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import * as z from "zod";
import { createApp } from "../create-app.ts";
import { createRegistry, dedupeFeatures, defineFeature } from "../index.ts";

const featureX = (
  dedupeOptions?: Record<string, unknown>,
  setup: (r: FeatureRegistrar<"x">) => void = () => {},
) => defineFeature("x", setup, dedupeOptions && { dedupeOptions });

const withScreen: (r: FeatureRegistrar<"x">) => void = (r) => {
  r.screen({
    id: "overview",
    type: "projectionList",
    query: "x:query:items:list",
    columns: ["name"],
  });
};

describe("dedupeFeatures", () => {
  test("same reference mounted twice collapses to one entry, order preserved", () => {
    const shared = defineFeature("shared", () => {});
    const other = defineFeature("other", () => {});

    const result = dedupeFeatures([shared, other, shared]);

    expect(result).toEqual([shared, other]);
    expect(result[0]).toBe(shared);
  });

  test("registry builds when the same reference is mounted twice", () => {
    const shared = defineFeature("shared", () => {});

    expect(() => createRegistry([shared, shared])).not.toThrow();
  });

  test("two instances with shallow-equal dedupeOptions collapse — first instance kept", () => {
    const a = featureX({ limit: 3 });
    const other = defineFeature("y", () => {});

    const result = dedupeFeatures([a, other, featureX({ limit: 3 })]);

    expect(result).toEqual([a, other]);
    expect(result[0]).toBe(a);
  });

  const onTrigger = () => {};
  test.each([
    ["same function reference in dedupeOptions", { onTrigger }, { onTrigger }],
    ["{ a: undefined } and {} (missing key == undefined)", { a: undefined }, {}],
  ])("%s collapses", (_name, first, second) => {
    const a = featureX(first);
    expect(dedupeFeatures([a, featureX(second)])).toEqual([a]);
  });

  test.each([
    [
      "differing primitive dedupeOptions",
      featureX({ limit: 3 }),
      featureX({ limit: 5 }),
      /Duplicate feature: "x".*different options/,
    ],
    [
      "a different function reference in dedupeOptions",
      featureX({ onTrigger: () => {} }),
      featureX({ onTrigger: () => {} }),
      /Duplicate feature: "x".*different options/,
    ],
    [
      "a differing nav surface despite equal dedupeOptions",
      featureX({}, (r) => r.nav({ id: "a", label: "A" })),
      featureX({}, (r) => r.nav({ id: "b", label: "B" })),
      /Duplicate feature: "x"/,
    ],
    [
      "two distinct instances with no dedupeOptions",
      featureX(),
      featureX(),
      /Duplicate feature: "x" mounted twice as distinct instances/,
    ],
    [
      "different registered handlers despite equal dedupeOptions",
      featureX({}),
      featureX({}, (r) => {
        r.writeHandler({
          name: "x:do",
          schema: z.object({}),
          handler: async () => undefined as never,
          access: { roles: ["Admin"] },
        });
      }),
      /Duplicate feature: "x"/,
    ],
    [
      "different screens despite equal dedupeOptions",
      featureX({}),
      featureX({}, withScreen),
      /Duplicate feature: "x"/,
    ],
  ])("throws on %s", (_name, first, second, error) => {
    expect(() => dedupeFeatures([first, second])).toThrow(error);
  });

  test("nested object in dedupeOptions is rejected at definition time", () => {
    expect(() => featureX({ cookie: { secure: true } })).toThrow(
      /dedupeOptions\.cookie must be a primitive or a stable function reference/,
    );
  });

  test("createApp boots end-to-end with a feature mounted twice via dedupeOptions", () => {
    expect(() =>
      createApp({ roles: ["Admin"], features: [featureX({}), featureX({})] }),
    ).not.toThrow();
  });

  test("identical declarations with equal dedupeOptions still collapse", () => {
    const first = featureX({}, withScreen);

    expect(dedupeFeatures([first, featureX({}, withScreen)])).toEqual([first]);
  });
});
