// The icon check behind every action in a card title row: screen and section actions and the
// emptyState action of a relatedList. Its booted cases are in projection-detail-guidance.test.ts.
import { describe, expect, test } from "bun:test";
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
