import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { stubWrite, validateBoot } from "../../__tests__/boot-fixtures.ts";
import { registerStubQueryHandler } from "../../__tests__/stub-query-handler.ts";
import { defineFeature } from "../../define-feature.ts";

type FooterDrawerFixture = {
  readonly screenActionIds?: readonly string[];
  readonly drawerParams?: { readonly pick: readonly string[] };
  readonly targetFields?: Record<string, unknown>;
  readonly targetLayoutFields?: readonly unknown[];
  readonly targetLoad?: boolean;
};

const text = { type: "text" };

function footerDrawerFeature(fixture: FooterDrawerFixture) {
  const {
    screenActionIds = [],
    drawerParams,
    targetFields = { memo: text },
    targetLayoutFields = ["memo"],
    targetLoad = false,
  } = fixture;
  return defineFeature("shop", (r) => {
    registerStubQueryHandler(r, "order-detail");
    registerStubQueryHandler(r, "note-detail");
    const memo = z.string().optional();
    r.writeHandler(stubWrite("save", { schema: z.object({ id: z.string(), memo }) }));
    r.writeHandler(stubWrite("add-note", { schema: z.object({ memo }) }));
    r.screen({
      id: "order-detail",
      type: "projectionDetail",
      query: "shop:query:order-detail",
      actions: screenActionIds.map((id) => ({
        kind: "navigate",
        id,
        label: "actions.go",
        icon: "lock",
        screen: "note-form",
      })),
      layout: {
        sections: [
          { fields: ["total"] },
          {
            id: "footer",
            kind: "writeForm",
            placement: "footer",
            fieldDefs: { memo: text },
            fields: ["memo"],
            actions: [
              {
                kind: "writeHandler",
                id: "save",
                label: "actions.save",
                handler: "shop:write:save",
              },
              {
                kind: "drawer",
                id: "send-note",
                label: "actions.sendNote",
                screen: "note-form",
                ...(drawerParams !== undefined && { params: drawerParams }),
              },
            ],
          },
        ],
      },
    } as never);
    r.screen({
      id: "note-form",
      type: "actionForm",
      handler: "shop:write:add-note",
      fields: targetFields,
      layout: { sections: [{ fields: targetLayoutFields }] },
      ...(targetLoad && { load: { query: "shop:query:note-detail" } }),
    } as never);
  });
}

const boot = (fixture: FooterDrawerFixture) => () => validateBoot([footerDrawerFeature(fixture)]);

describe("footer form drawer actions", () => {
  test.each<[string, FooterDrawerFixture]>([
    ["a drawer target listing every footer field", {}],
    [
      "a footer field the target lists with visible: false",
      { targetLayoutFields: [{ field: "memo", visible: false }] },
    ],
    [
      "drawer params with a key that is no footer field",
      {
        drawerParams: { pick: ["orderRef"] },
        targetFields: { memo: text, orderRef: text },
        targetLayoutFields: ["memo", "orderRef"],
      },
    ],
  ])("boots %s", (_case, fixture) => {
    expect(boot(fixture)).not.toThrow();
  });

  test.each<[string, FooterDrawerFixture, RegExp]>([
    [
      "a drawer action reusing a screen action id",
      { screenActionIds: ["send-note"] },
      /action "send-note" has the id of an action of the screen/,
    ],
    [
      "a writeHandler action reusing a screen action id",
      { screenActionIds: ["save"] },
      /action "save" has the id of an action of the screen/,
    ],
    [
      "a drawer params key equal to a footer field",
      { drawerParams: { pick: ["memo"] } },
      /field "memo", which action "send-note" also sends in its payload/,
    ],
    [
      "a target without the footer field in its layout",
      { targetFields: { memo: text, other: text }, targetLayoutFields: ["other"] },
      /does not list the footer field\(s\) "memo"/,
    ],
    [
      "a target marking the footer field sensitive",
      { targetFields: { memo: { type: "text", sensitive: true } } },
      /marks the footer field "memo" as sensitive or password/,
    ],
    [
      "a target marking the footer field as password",
      { targetFields: { memo: { type: "text", format: "password" } } },
      /marks the footer field "memo" as sensitive or password/,
    ],
    ["a target with load", { targetLoad: true }, /which declares load/],
  ])("rejects %s", (_case, fixture, error) => {
    expect(boot(fixture)).toThrow(error);
  });
});
