import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { stubQuery, textEntity, validateBoot } from "../../__tests__/boot-fixtures.ts";
import { defineFeature } from "../../define-feature.ts";

const OPEN_TO_ALL = { openToAll: { reason: "test handler callable by any signed-in test user" } };

function mediaFeature(downloadQuery: string) {
  return defineFeature("shop", (r) => {
    r.queryHandler(stubQuery("media:list", { access: OPEN_TO_ALL }));
    r.queryHandler(
      stubQuery("media:download", {
        schema: z.object({ ids: z.array(z.string()) }),
        access: OPEN_TO_ALL,
        result: { fileName: "a.mp4", url: "https://files.example/a.mp4" },
      }),
    );
    r.screen({
      id: "media",
      type: "projectionList",
      query: "shop:query:media:list",
      columns: ["title"],
      rowActions: [{ kind: "download", id: "fetch", label: "shop.fetch", query: downloadQuery }],
    });
  });
}

function entityListFeature(rowAction: Record<string, unknown>) {
  return defineFeature("shop", (r) => {
    r.entity(textEntity("item", ["name"]));
    r.queryHandler(
      stubQuery("item:download", {
        schema: z.object({ ids: z.array(z.string()) }),
        access: OPEN_TO_ALL,
        result: { fileName: "a.mp4", url: "https://files.example/a.mp4" },
      }),
    );
    r.screen({
      id: "item-list",
      type: "entityList",
      entity: "item",
      columns: ["name"],
      defaultSort: { field: "name", dir: "asc" },
      rowActions: [
        {
          kind: "download",
          id: "fetch",
          label: "shop.fetch",
          query: "shop:query:item:download",
          ...rowAction,
        },
      ],
    } as never);
  });
}

describe("download row action field refs", () => {
  test("a payload pick of a field the entity has boots", () => {
    expect(() => validateBoot([entityListFeature({ payload: { pick: ["name"] } })])).not.toThrow();
  });

  test("a payload pick of an unknown field is rejected", () => {
    expect(() => validateBoot([entityListFeature({ payload: { pick: ["ghost"] } })])).toThrow(
      /ghost/,
    );
  });
});

describe("download row action query ref", () => {
  test("a registered query boots", () => {
    expect(() => validateBoot([mediaFeature("shop:query:media:download")])).not.toThrow();
  });

  test("an unregistered query is rejected", () => {
    expect(() => validateBoot([mediaFeature("shop:query:media:ghost")])).toThrow(
      /rowAction "fetch" download.*not a registered query-handler/s,
    );
  });
});
