import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { defineFeature } from "../define-feature.ts";
import { stubQuery, stubWrite, validateBoot } from "./boot-fixtures.ts";

function settingsFeature(
  load: { readonly singleton?: boolean; readonly idParam?: string },
  querySchema: z.ZodType = z.object({}),
) {
  return defineFeature("app", (r) => {
    r.queryHandler(
      stubQuery("settings", { schema: querySchema, result: { domain: "status.example.de" } }),
    );
    r.writeHandler(stubWrite("save-settings", { schema: z.object({ domain: z.string() }) }));
    r.screen({
      id: "settings",
      type: "actionForm",
      handler: "app:write:save-settings",
      fields: { domain: { type: "text", required: true } },
      layout: { sections: [{ fields: ["domain"] }] },
      load: { query: "app:query:settings", ...load },
    });
  });
}

describe("validateBoot — actionForm load.singleton", () => {
  test("singleton + idParam throws", () => {
    expect(() => validateBoot([settingsFeature({ singleton: true, idParam: "tenantId" })])).toThrow(
      /Screen "settings" \(actionForm\) sets both load\.singleton: true and load\.idParam/,
    );
  });

  test("singleton without idParam boots cleanly", () => {
    expect(() => validateBoot([settingsFeature({ singleton: true })])).not.toThrow();
  });

  test("singleton against a query that requires input throws", () => {
    expect(() =>
      validateBoot([settingsFeature({ singleton: true }, z.object({ tenantId: z.string() }))]),
    ).toThrow(/load\.singleton query "app:query:settings" requires input/);
  });

  test("idParam without singleton still boots", () => {
    expect(() => validateBoot([settingsFeature({ idParam: "tenantId" })])).not.toThrow();
  });
});
