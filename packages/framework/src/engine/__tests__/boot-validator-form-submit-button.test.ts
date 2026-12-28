import { describe, expect, test } from "bun:test";
import type { RowActionDrawer } from "@cosmicdrift/kumiko-types/screen";
import type {
  ActionFormScreenDefinition,
  ScreenDefinition,
  SecretMintScreenDefinition,
} from "../types/screen.ts";
import { listScreen, rawBooting, ruleIdsOf, stubWrite, textEntity } from "./boot-fixtures.ts";

const RULE = "screen/form-without-submit-button";
const locked = { field: "name", readOnly: true } as const;
const hidden = { field: "name", visible: false } as const;

function form(
  rest: Partial<ActionFormScreenDefinition> = {},
  field: object = locked,
): ActionFormScreenDefinition {
  return {
    id: "confirm",
    type: "actionForm",
    handler: "app:write:run",
    fields: { name: { type: "text" } },
    layout: { sections: [{ fields: [field as typeof locked] }] },
    ...rest,
  };
}

const openInDrawer = {
  kind: "drawer",
  id: "go",
  label: "Go",
  screen: "confirm",
} as RowActionDrawer;

function brokenRules(screen: ScreenDefinition, ...others: ScreenDefinition[]) {
  return ruleIdsOf(
    rawBooting("app", (r) => {
      r.entity(textEntity("item", ["name"]));
      r.writeHandler(stubWrite("run"));
      for (const each of [screen, ...others]) r.screen(each);
    }),
  ).filter((id) => id === RULE);
}

describe("validateBoot — a form needs a submit button", () => {
  test.each<[string, ScreenDefinition]>([
    ["locked fields", form()],
    ["hidden fields on a page nothing returns from", form({}, hidden)],
    ["a hidden form whose cancel is switched off", form({ cancelTarget: false }, hidden)],
    [
      "a hidden form that needs the page",
      form({ redirect: "items", typeToConfirm: { field: "name" } }, hidden),
    ],
    [
      "a secretMint",
      {
        ...form(),
        type: "secretMint",
        reveal: { fields: ["token"] },
      } as unknown as SecretMintScreenDefinition,
    ],
  ])("rejects %s", (_name, screen) => {
    expect(brokenRules(screen)).toEqual([RULE]);
  });

  test.each<[string, ScreenDefinition]>([
    ["submitPrefilled", form({ submitPrefilled: true })],
    ["an editable field", form({}, { field: "name" })],
    ["conditional readOnly", form({}, { field: "name", readOnly: { field: "name", eq: "x" } })],
    ["conditional visible", form({}, { field: "name", visible: { field: "name", eq: "x" } })],
    ["a form without fields", form({ fields: {}, layout: { sections: [] } })],
    ["a locked list field", form({ fields: { name: { type: "embedded", schema: {} } } })],
    [
      "an extension section",
      form({
        layout: {
          sections: [
            { fields: [locked] },
            { kind: "extension", title: "More", component: { react: { __component: "x" } } },
          ],
        },
      }),
    ],
    ["wizard steps", form({ layout: { mode: "wizard", sections: [{ fields: [locked] }] } })],
    ["a hidden form asked as a dialog after a redirect", form({ redirect: "items" }, hidden)],
  ])("lets %s boot", (_name, screen) => {
    expect(brokenRules(screen)).toEqual([]);
  });

  test("lets a hidden form opened in a drawer boot", () => {
    const items = listScreen("items", "item", ["name"], { rowActions: [openInDrawer] });
    expect(brokenRules(form({}, hidden), items)).toEqual([]);
  });
});
