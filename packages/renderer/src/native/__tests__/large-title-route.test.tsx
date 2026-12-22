import { describe, expect, test } from "bun:test";
import type { AppSchema } from "../../app/feature-schema.ts";

await import("../test-setup/react-native-web-alias.ts");
const { opensWithLargeTitle } = await import("../native-shell.tsx");

const app: AppSchema = {
  features: [
    {
      featureName: "core",
      entities: {},
      screens: [
        {
          id: "deadline-list",
          type: "projectionList",
          query: "core:query:deadline:overview",
          columns: ["title"],
        },
        { id: "unit-list", type: "entityList", entity: "unit", columns: ["name"] },
        {
          id: "gated-list",
          type: "entityList",
          entity: "unit",
          columns: ["name"],
          visibleWhen: { query: "core:query:gate", field: "open", eq: true },
        },
        {
          id: "unit-form",
          type: "actionForm",
          handler: "core:write:rename",
          fields: {},
          layout: { sections: [] },
        },
      ],
    },
  ],
};

const translations: Record<string, string> = {
  "nav.deadlines": "Deadlines",
  "nav.units": "Units",
  "screen:deadline-list.title": "Deadlines",
  "screen:unit-list.title": "All units of the house",
};
const labels = new Map([
  ["deadline-list", "nav.deadlines"],
  ["unit-list", "nav.units"],
]);
const opens = (route: { screenId: string; entityId?: string }, systemLook: boolean): boolean =>
  opensWithLargeTitle({ app, route, systemLook, labels, t: (key) => translations[key] ?? key });

describe("opensWithLargeTitle", () => {
  test("system look: every list page, but no form, record or unknown page", () => {
    expect(opens({ screenId: "deadline-list" }, true)).toBe(true);
    expect(opens({ screenId: "core:screen:unit-list" }, true)).toBe(true);
    expect(opens({ screenId: "unit-form" }, true)).toBe(false);
    expect(opens({ screenId: "unit-list", entityId: "u1" }, true)).toBe(false);
    expect(opens({ screenId: "elsewhere" }, true)).toBe(false);
    expect(opens({ screenId: "gated-list" }, true)).toBe(false);
  });

  test("brand look: a list that shows its own, different title keeps the small bar", () => {
    expect(opens({ screenId: "deadline-list" }, false)).toBe(true);
    expect(opens({ screenId: "unit-list" }, false)).toBe(false);
  });
});
