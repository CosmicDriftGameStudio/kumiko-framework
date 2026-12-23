import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { validateBoot } from "../boot-validator.ts";
import { defineFeature } from "../define-feature.ts";
import type { ScreenDefinition } from "../types/screen.ts";
import { stubQuery } from "./boot-fixtures.ts";

const OPEN = { openToAll: { reason: "test handler callable by any signed-in test user" } };

type GatedScreen = Pick<ScreenDefinition, "visibleWhen" | "fallback">;

const statusGate = (query: string, field = "enabled") => ({
  query: `demo:query:${query}`,
  field,
  eq: true,
});
const visibleWhen = statusGate("tier:status");

function gatedFeature(
  gate: GatedScreen,
  upgradeGate: GatedScreen = {},
  gatedScreen: { readonly type: "projectionList" | "projectionDetail" } = {
    type: "projectionList",
  },
) {
  return defineFeature("demo", (r) => {
    for (const [name, schema] of [
      ["tier:scoped-status", z.object({ tierId: z.string() })],
      ["tier:status", z.object({})],
      ["tier:detail-status", z.object({ recordId: z.string().uuid() })],
      ["tier:detail-status-extra", z.object({ recordId: z.string().uuid(), other: z.string() })],
    ] as const) {
      r.queryHandler({
        name,
        schema,
        handler: async () => ({ enabled: true }),
        access: OPEN,
        outputSchema: z.object({ enabled: z.boolean() }),
      });
    }
    r.queryHandler(stubQuery("items:list"));
    r.screen({
      id: "upgrade",
      type: "projectionList",
      query: "demo:query:items:list",
      columns: ["name"],
      ...upgradeGate,
    });
    if (gatedScreen.type === "projectionDetail") {
      r.screen({
        id: "items",
        type: "projectionDetail",
        query: "demo:query:items:list",
        layout: { sections: [{ title: "s", fields: ["name"] }] },
        ...gate,
      });
    } else {
      r.screen({
        id: "items",
        type: "projectionList",
        query: "demo:query:items:list",
        columns: ["name"],
        ...gate,
      });
    }
    r.translations({
      keys: {
        "screen:items.title": { de: "Artikel", en: "Items" },
        "screen:upgrade.title": { de: "Upgrade", en: "Upgrade" },
        "entity:__projection-detail__:field:name": { de: "Name", en: "Name" },
      },
    });
  });
}

describe("validateBoot — screen visibleWhen", () => {
  test("accepts a known query, field and fallback screen", () => {
    const feature = gatedFeature({ visibleWhen, fallback: "upgrade" });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test.each<[string, GatedScreen, RegExp]>([
    [
      "an unknown visibleWhen query",
      { visibleWhen: statusGate("tier:ghost") },
      /Screen "items" \(projectionList\) visibleWhen query "demo:query:tier:ghost" is not a registered query-handler/,
    ],
    [
      "a visibleWhen field missing from the outputSchema",
      { visibleWhen: statusGate("tier:status", "enable") },
      /Screen "items" \(projectionList\) visibleWhen references field "enable" which is not present in query "demo:query:tier:status"'s outputSchema/,
    ],
    [
      "a visibleWhen query whose input requires fields",
      { visibleWhen: statusGate("tier:scoped-status") },
      /visibleWhen query "demo:query:tier:scoped-status" requires input; visibleWhen queries run with an empty payload/,
    ],
    [
      "a fallback that resolves to no registered screen",
      { visibleWhen, fallback: "ghost" },
      /fallback "ghost" does not resolve/,
    ],
    ["a fallback without visibleWhen", { fallback: "upgrade" }, /fallback without visibleWhen/],
    [
      "a fallback pointing at the screen itself",
      { visibleWhen, fallback: "items" },
      /fallback points at the screen itself/,
    ],
  ])("rejects %s", (_name, gate, error) => {
    expect(() => validateBoot([gatedFeature(gate)])).toThrow(error);
  });

  test("rejects a fallback that carries its own visibleWhen", () => {
    const feature = gatedFeature({ visibleWhen, fallback: "upgrade" }, { visibleWhen });
    expect(() => validateBoot([feature])).toThrow(/fallback "upgrade" has its own visibleWhen/);
  });

  describe("fallback by reason", () => {
    test("accepts a map whose entries resolve to registered screens", () => {
      const fallback = { forbidden: "upgrade", notFound: "upgrade" };
      expect(() => validateBoot([gatedFeature({ visibleWhen, fallback })])).not.toThrow();
    });

    // A string-keyed map stands in for untyped (JS or generated) callers.
    const misspelled: Record<string, string> = { forbiden: "upgrade" };

    test.each<[string, GatedScreen["fallback"], RegExp]>([
      ["an empty map", {}, /fallback map is empty/],
      ["an unknown reason key", misspelled, /unknown reason "forbiden"/],
      [
        "a map entry that resolves to no registered screen",
        { notFound: "ghost" },
        /fallback "ghost" does not resolve/,
      ],
      [
        "a map entry pointing at the screen itself",
        { error: "items" },
        /fallback points at the screen itself/,
      ],
    ])("rejects %s", (_name, fallback, error) => {
      const feature = gatedFeature({ visibleWhen, fallback });
      expect(() => validateBoot([feature])).toThrow(error);
    });

    test("rejects a map entry that carries its own visibleWhen", () => {
      const gate = { visibleWhen, fallback: { hidden: "upgrade" } };
      const feature = gatedFeature(gate, { visibleWhen });
      expect(() => validateBoot([feature])).toThrow(/fallback "upgrade" has its own visibleWhen/);
    });
  });

  describe("idParam", () => {
    const detailGate = (query: string) => ({
      visibleWhen: { ...statusGate(query), idParam: "recordId" },
    });
    const onDetail = { type: "projectionDetail" } as const;

    test("accepts a query with a required id on projectionDetail", () => {
      const feature = gatedFeature(detailGate("tier:detail-status"), {}, onDetail);
      expect(() => validateBoot([feature])).not.toThrow();
    });

    test("rejects the same query without idParam, pointing at idParam", () => {
      const gate = { visibleWhen: statusGate("tier:detail-status") };
      const feature = gatedFeature(gate, {}, onDetail);
      expect(() => validateBoot([feature])).toThrow(/requires input; .*set visibleWhen\.idParam/);
    });

    test("rejects idParam on a screen type without a route id", () => {
      const feature = gatedFeature(detailGate("tier:detail-status"));
      expect(() => validateBoot([feature])).toThrow(
        /Screen "items" \(projectionList\) visibleWhen\.idParam is only supported on projectionDetail/,
      );
    });

    test("rejects a query that needs another required field besides the id", () => {
      const feature = gatedFeature(detailGate("tier:detail-status-extra"), {}, onDetail);
      expect(() => validateBoot([feature])).toThrow(/requires input beyond idParam "recordId"/);
    });
  });
});
