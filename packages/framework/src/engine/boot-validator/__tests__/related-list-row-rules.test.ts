import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { listScreen, stubWrite, textEntity, validateBoot } from "../../__tests__/boot-fixtures.ts";
import { defineFeature } from "../../define-feature.ts";

const OPEN_TO_ALL = { openToAll: { reason: "test handler callable by any signed-in test user" } };

function detailWithSection(extra: Record<string, unknown>) {
  return defineFeature("shop", (r) => {
    r.queryHandler({
      name: "item:detail",
      schema: z.object({}),
      handler: async () => ({ id: "i1", phase: "open" }),
      access: OPEN_TO_ALL,
      outputSchema: z.object({ id: z.string(), phase: z.string() }),
    });
    r.queryHandler({
      name: "item:rows",
      schema: z.object({}),
      handler: async () => ({ rows: [], nextCursor: null }),
      access: OPEN_TO_ALL,
      outputSchema: z.object({
        rows: z.array(z.object({ id: z.string(), status: z.string() })),
        nextCursor: z.string().nullable(),
      }),
    });
    r.writeHandler(stubWrite("go", { access: { roles: ["Admin"] }, data: null }));
    r.screen({
      id: "item-detail",
      type: "projectionDetail",
      query: "shop:query:item:detail",
      layout: {
        sections: [
          {
            kind: "relatedList",
            title: "Rows",
            query: "shop:query:item:rows",
            columns: ["id", "status"],
            ...extra,
          },
        ],
      },
    } as never);
  });
}

const bootsWith = (extra: Record<string, unknown>) => () =>
  validateBoot([detailWithSection(extra)]);

const rule = (field: string, eq: string, tone: "bad" | "ok") => ({ field, eq, tone });
const goAction = (active: Record<string, unknown>) => ({
  rowActions: [{ id: "go", label: "Go", handler: "shop:write:go", active }],
});

describe("relatedList rowTone rules", () => {
  test.each<[string, Record<string, unknown>]>([
    [
      "a rule list over row fields",
      { rowTone: [rule("status", "lost", "bad"), rule("status", "edited", "ok")] },
    ],
    ["a rule with fill", { rowTone: [{ ...rule("status", "lost", "bad"), fill: true }] }],
  ])("%s boots", (_case, extra) => {
    expect(bootsWith(extra)).not.toThrow();
  });

  test.each<[string, Record<string, unknown>]>([
    ["in a later rule", { rowTone: [rule("status", "lost", "bad"), rule("ghost", "x", "ok")] }],
    ["in a single rule", { rowTone: rule("ghost", "x", "ok") }],
  ])("an unknown field %s is rejected", (_case, extra) => {
    expect(bootsWith(extra)).toThrow(/rowTone references field "ghost"/);
  });
});

describe("relatedList rowActionsWhen", () => {
  const when = (field: string) => bootsWith({ rowActionsWhen: { field, eq: "open" } });

  test("a condition on a field of the parent record boots", () => {
    expect(when("phase")).not.toThrow();
  });

  test.each<[string, string, RegExp]>([
    [
      "a field the detail query does not return",
      "ghost",
      /rowActionsWhen references field "ghost"/,
    ],
    [
      "a row field that the parent record lacks",
      "status",
      /rowActionsWhen references field "status"/,
    ],
  ])("%s is rejected", (_case, field, message) => {
    expect(when(field)).toThrow(message);
  });
});

describe("rowAction active", () => {
  test("a condition on a row field of a relatedList action boots", () => {
    const active = { when: { field: "status", eq: "lost" }, style: "danger" };
    expect(bootsWith(goAction(active))).not.toThrow();
  });

  test("an unknown field in active.when of a relatedList action is rejected", () => {
    expect(bootsWith(goAction({ when: { field: "ghost", eq: "lost" } }))).toThrow(
      /rowAction "go" active\.field references field "ghost"/,
    );
  });

  function entityListWithActive(field: string) {
    return defineFeature("shop", (r) => {
      r.entity(textEntity("product", ["name"]));
      r.screen(
        listScreen("product-list", "product", ["name"], {
          rowActions: [
            {
              id: "archive",
              label: "actions.archive",
              handler: "shop:write:archive",
              active: { when: { field, eq: "x" } },
            },
          ],
        }),
      );
      r.writeHandler(stubWrite("archive", { access: { roles: ["Admin"] }, data: null }));
    });
  }

  test("an entityList action checks active.when against the entity fields", () => {
    expect(() => validateBoot([entityListWithActive("name")])).not.toThrow();
    expect(() => validateBoot([entityListWithActive("ghost")])).toThrow(
      /rowAction "archive" active\.field references unknown field "ghost"/,
    );
  });
});
