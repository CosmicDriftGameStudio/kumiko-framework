import { describe, expect, test } from "bun:test";
import type { AppSchema } from "../../app/feature-schema.ts";

await import("../test-setup/react-native-web-alias.ts");
const { opensAsList } = await import("../native-shell.tsx");

const app = {
  features: [
    {
      featureName: "core",
      entities: {},
      screens: [
        { id: "deadline-list", type: "projectionList" },
        { id: "unit-list", type: "entityList" },
        { id: "unit-form", type: "actionForm" },
      ],
    },
  ],
} as unknown as AppSchema; // @cast-boundary test fixture

describe("opensAsList", () => {
  test("list pages open with the large title, forms, records and unknown pages do not", () => {
    expect(opensAsList(app, { screenId: "deadline-list" })).toBe(true);
    expect(opensAsList(app, { screenId: "unit-list" })).toBe(true);
    expect(opensAsList(app, { screenId: "unit-form" })).toBe(false);
    expect(opensAsList(app, { screenId: "unit-list", entityId: "u1" })).toBe(false);
    expect(opensAsList(app, { screenId: "elsewhere" })).toBe(false);
  });
});
