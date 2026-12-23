// validateActionHasIcon is the single icon-resolvability check shared by
// every projectionDetail/entityEdit action rendered in a Card title row:
// screen-level `actions`, section-level `actions`, and relatedList
// `emptyState.action` (see screens.ts call sites). Tested directly here
// rather than only via a full feature boot, since all three call sites
// share this one function.

import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { stubWrite } from "../../__tests__/boot-fixtures.ts";
import { validateBoot } from "../../boot-validator.ts";
import { defineFeature } from "../../define-feature.ts";
import { BootValidationError } from "../boot-rule.ts";
import { validateActionHasIcon } from "../screens.ts";

describe("validateActionHasIcon", () => {
  const check =
    (
      kind: string,
      action: { id: string; icon?: "lock" },
      screen: Parameters<typeof validateActionHasIcon>[2] = "projectionDetail",
    ) =>
    () =>
      validateActionHasIcon("orders", "order-detail", screen, kind, action);
  test.each<[string, string, RegExp]>([
    ["a screen-level action", "action", /no resolvable icon/],
    [
      "a section action, naming the section",
      'section "Payments" action',
      /section "Payments" action "custom-thing" has no resolvable icon/,
    ],
    [
      "a relatedList emptyState action, naming it",
      'section "Payments" emptyState action',
      /emptyState action "custom-thing" has no resolvable icon/,
    ],
  ])("rejects %s without a declared or resolvable icon", (_name, kind, message) => {
    expect(check(kind, { id: "custom-thing" })).toThrow(message);
  });

  test("passes when the action declares an explicit icon", () => {
    expect(check("action", { id: "custom-thing", icon: "lock" }, "entityEdit")).not.toThrow();
  });

  test("passes when the id resolves a default icon via a kebab segment (no explicit icon needed)", () => {
    // "deletion" -> "trash" in the shared ACTION_ICON_BY_ID map.
    expect(() =>
      validateActionHasIcon("user-data-rights", "privacy-center", "projectionDetail", "action", {
        id: "request-deletion",
      }),
    ).not.toThrow();
  });

  // action.icon is typed IconKey (a closed union) — but that compile-time
  // guarantee only covers call sites inside this repo's typecheck
  // project graph. Samples and external consumers aren't in it, so an
  // unregistered literal (a typo, or a value copied from a different icon
  // set) can reach here as plain runtime data. The renderer's actionIconFor
  // (renderer/src/web/primitives/index.tsx) already falls back to "no icon"
  // for such a value instead of crashing — this must throw here instead of
  // silently accepting it, or the renderer/validator resolvers diverge.
  test("rejects a declared icon that is not a registered NAV_ICON key, even though it resolves to a value", () => {
    expect(() =>
      validateActionHasIcon("orders", "order-detail", "projectionDetail", "action", {
        id: "refresh-order",
        // @ts-expect-error — exercising a value outside the closed IconKey
        // union, exactly like an untypechecked caller (a sample, or a JS
        // consumer) would produce at runtime.
        icon: "refresh-cw",
      }),
    ).toThrow(/no resolvable icon/);
  });
});

describe("text-only buttons (footer form, field value)", () => {
  const OPEN = { openToAll: { reason: "test handler callable by any signed-in test user" } };
  const custom = {
    kind: "writeHandler",
    id: "custom-thing",
    label: "actions.custom",
    handler: "shop:write:custom",
  } as const;

  function ruleIds(sections: readonly unknown[]): readonly string[] {
    const feature = defineFeature("shop", (r) => {
      r.queryHandler({
        name: "order:detail",
        schema: z.object({}),
        handler: async () => ({}),
        access: OPEN,
        outputSchema: z.object({ title: z.string() }),
      });
      r.writeHandler(
        stubWrite("custom", {
          schema: z.object({ id: z.string(), memo: z.string().optional() }),
          access: OPEN,
        }),
      );
      r.screen({
        id: "order-detail",
        type: "projectionDetail",
        query: "shop:query:order:detail",
        layout: { sections },
      } as never);
    });
    try {
      validateBoot(withBootValidatorFixture([feature]));
    } catch (e) {
      if (e instanceof BootValidationError) return e.violations.map((v) => v.ruleId);
      throw e;
    }
    return [];
  }

  const footer = (action: object) => [
    { title: "s", fields: ["title"] },
    {
      id: "footer",
      kind: "writeForm",
      placement: "footer",
      fieldDefs: { memo: { type: "text" } },
      fields: ["memo"],
      actions: [action],
    },
  ];
  const beside = (action: object) => [
    { title: "s", fields: [{ field: "title", actions: [action] }] },
  ];

  test("an action without a resolvable icon boots in both places", () => {
    expect(ruleIds(footer(custom))).not.toContain("screen/action-icon");
    expect(ruleIds(beside(custom))).not.toContain("screen/action-icon");
  });

  test("a declared but unregistered icon is still rejected in both places", () => {
    const broken = { ...custom, icon: "refresh-cw" };
    expect(ruleIds(footer(broken))).toContain("screen/action-icon");
    expect(ruleIds(beside(broken))).toContain("screen/action-icon");
  });

  test("a section title action still needs an icon", () => {
    expect(ruleIds([{ title: "s", fields: ["title"], actions: [custom] }])).toContain(
      "screen/action-icon",
    );
  });
});
