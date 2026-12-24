import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { validateBoot } from "../../boot-validator.ts";
import { defineFeature } from "../../define-feature.ts";
import { createEntity, createTextField } from "../../factories.ts";

const OPEN_TO_ALL = { openToAll: { reason: "test handler callable by any signed-in test user" } };

function boot(list: Record<string, unknown>) {
  const feature = defineFeature("shop", (r) => {
    const name = createTextField({ personal: false, reason: "test fixture label" });
    r.entity(createEntity({ name: "item", fields: { name } }));
    r.queryHandler({
      name: "part:rows",
      schema: z.object({}),
      handler: async () => ({ rows: [], nextCursor: null }),
      access: OPEN_TO_ALL,
      outputSchema: z.object({
        rows: z.array(z.object({ id: z.string() })),
        nextCursor: z.string().nullable(),
      }),
    });
    r.screen({ id: "item-list", type: "entityList", entity: "item", columns: ["name"], ...list });
  });
  return () => validateBoot(withBootValidatorFixture([feature]));
}

const link = { titleField: "name", screen: "item-list", entityIdField: "id" };
const subList = (phoneRow: Record<string, unknown>) => ({
  expandableRow: {
    kind: "relatedList",
    title: "Parts",
    query: "shop:query:part:rows",
    columns: ["id"],
    phoneRow,
  },
});

describe("phoneRow", () => {
  test.each([
    ["an unknown field", { phoneRow: { summaryField: "sumary" } }, /item-list.*"sumary"/],
    ["an unknown screen", { phoneRow: { link: { ...link, screen: "nope" } } }, /item-list.*"nope"/],
    ["an unknown column", { phoneRow: { hidesOnPage: ["nmae"] } }, /item-list.*"nmae"/],
    ["an unknown sub-list field", subList({ pageStatusField: "stat" }), /item-list.*"stat"/],
  ])("stops the boot on %s", (_case, list, message) => {
    expect(boot(list)).toThrow(message);
  });

  test("boots with known fields, screen and columns", () => {
    const phoneRow = { summaryField: "name", hidesOnPage: ["name"], link };
    expect(boot({ phoneRow, ...subList({ summaryField: "id" }) })).not.toThrow();
  });
});
