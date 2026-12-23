import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { stubWrite, validateBoot } from "../../__tests__/boot-fixtures.ts";
import { defineFeature } from "../../define-feature.ts";
import { createEntity } from "../../factories.ts";

const OPEN_TO_ALL = { openToAll: { reason: "test handler callable by any signed-in test user" } };

function featureWith(rowFields: readonly string[], edit: Record<string, unknown>) {
  return defineFeature("shop", (r) => {
    r.entity(
      createEntity({
        name: "item",
        fields: {
          status: { type: "select", options: ["open", "done"] },
          phase: { type: "select", options: ["a", "b"] },
        },
      }),
    );
    r.queryHandler({
      name: "order:detail",
      schema: z.object({}),
      handler: async () => ({ id: "o1" }),
      access: OPEN_TO_ALL,
      outputSchema: z.object({ id: z.string() }),
    });
    r.queryHandler({
      name: "item:rows",
      schema: z.object({}),
      handler: async () => ({ rows: [], nextCursor: null }),
      access: OPEN_TO_ALL,
      outputSchema: z.object({
        rows: z.array(z.object(Object.fromEntries(rowFields.map((f) => [f, z.string()])))),
        nextCursor: z.string().nullable(),
      }),
    });
    r.writeHandler(
      stubWrite("item:set-status", {
        schema: z.object({ id: z.string(), value: z.string() }),
      }),
    );
    r.screen({
      id: "order-detail",
      type: "projectionDetail",
      query: "shop:query:order:detail",
      layout: {
        sections: [
          {
            kind: "relatedList",
            title: "Items",
            query: "shop:query:item:rows",
            entity: "item",
            columns: [
              { field: "status", edit: { handler: "shop:write:item:set-status", ...edit } },
            ],
          },
        ],
      },
    } as never);
  });
}

describe("relatedList column edit reads row values from the section query", () => {
  test("a query outputting id, the edited field and the when field boots", () => {
    expect(() =>
      validateBoot([featureWith(["id", "status", "phase"], { when: { field: "phase", eq: "a" } })]),
    ).not.toThrow();
  });

  test("a query without the edited field is rejected", () => {
    expect(() => validateBoot([featureWith(["id", "status"], { field: "phase" })])).toThrow(
      /column "status" edit\.field references field "phase"/,
    );
  });

  test("a query without id is rejected", () => {
    expect(() => validateBoot([featureWith(["status"], {})])).toThrow(
      /column "status" edit references field "id"/,
    );
  });

  test("a when field missing from the query is rejected", () => {
    expect(() =>
      validateBoot([featureWith(["id", "status"], { when: { field: "phase", ne: "a" } })]),
    ).toThrow(/column "status" edit\.when references field "phase"/);
  });

  test("an unregistered handler names the feature once", () => {
    expect(() =>
      validateBoot([featureWith(["id", "status"], { handler: "shop:write:ghost" })]),
    ).toThrow(
      /unregistered\] \[Feature shop\] Screen [^[]*column "status" edit handler "shop:write:ghost" is not/,
    );
  });
});
