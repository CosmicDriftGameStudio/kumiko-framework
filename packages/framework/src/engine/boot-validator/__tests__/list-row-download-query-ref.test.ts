import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { validateBoot as validateBootRaw } from "../../boot-validator.ts";
import { defineFeature } from "../../define-feature.ts";

function validateBoot(features: Parameters<typeof validateBootRaw>[0]): void {
  validateBootRaw(withBootValidatorFixture(features));
}

const OPEN_TO_ALL = { openToAll: { reason: "test handler callable by any signed-in test user" } };

function mediaFeature(downloadQuery: string) {
  return defineFeature("shop", (r) => {
    r.queryHandler({
      name: "media:list",
      schema: z.object({}),
      handler: async () => ({ rows: [], nextCursor: null }),
      access: OPEN_TO_ALL,
    });
    r.queryHandler({
      name: "media:download",
      schema: z.object({ ids: z.array(z.string()) }),
      handler: async () => ({ fileName: "a.mp4", url: "https://files.example/a.mp4" }),
      access: OPEN_TO_ALL,
    });
    r.screen({
      id: "media",
      type: "projectionList",
      query: "shop:query:media:list",
      columns: ["title"],
      rowActions: [{ kind: "download", id: "fetch", label: "shop.fetch", query: downloadQuery }],
    });
  });
}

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
