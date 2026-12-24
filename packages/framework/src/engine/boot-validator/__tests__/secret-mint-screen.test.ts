import { describe, expect, test } from "bun:test";
import { booting } from "../../__tests__/boot-fixtures.ts";
import { customScreen, type Loose, registerWrites, screenFrom } from "./_screen-fixtures.ts";

const TEXT = { type: "text" };
const MONEY = { type: "money" };
const EUR = { type: "money", currency: { kind: "literal", code: "EUR" } };
const GHOST_LAYOUT = { layout: { sections: [{ title: "x", fields: ["ghost"] }] } };
const layoutOf = (fields: Loose) => ({
  sections: Object.keys(fields).length === 0 ? [] : [{ title: "x", fields: Object.keys(fields) }],
});

/** Mint form, one-time reveal of the secret, optional confirm step. */
const mint = (screen: Loose = {}, fields: Loose = { label: TEXT }) =>
  booting("shop", (r) => {
    registerWrites(r, "token:mint", "token:confirm");
    r.screen(customScreen("after-mint"));
    r.screen(
      screenFrom({
        id: "mint-token",
        type: "secretMint",
        handler: "shop:write:token:mint",
        fields,
        layout: layoutOf(fields),
        reveal: { fields: [{ field: "token", label: "Token" }] },
        ...screen,
      }),
    );
  });
const confirming = (confirm: Loose = {}, fields: Loose = { code: TEXT }) => {
  const handler = "shop:write:token:confirm";
  return mint({ confirm: { handler, fields, layout: layoutOf(fields), ...confirm } });
};
const confirmLayout = (rest: Loose) =>
  confirming({ layout: { ...layoutOf({ code: TEXT }), ...rest } });
const reveal = (...fields: Loose[]) => mint({ reveal: { fields } });

describe("secretMint screen", () => {
  test.each<[string, () => void]>([
    ["consistent handler, fields, layout and reveal", mint()],
    // The secret is server-generated: the mint step is just its submit button.
    ["a mint without any input", mint({}, {})],
    ["a redirect to an existing screen", mint({ redirect: "after-mint" })],
    ["a confirm step", confirming()],
    ["a carry field the confirm step does not ask for", confirming({ carry: ["setupToken"] })],
    ["money with a declared currency", mint({}, { fee: EUR })],
    [
      "money with a declared currency in the confirm step",
      confirming({}, { topUp: { ...MONEY, currency: { kind: "tenant" } } }),
    ],
  ])("accepts %s", (_name, boot) => {
    expect(boot).not.toThrow();
  });

  test.each<[RegExp, () => void]>([
    [
      /\(secretMint\) handler "shop:query:token:list" is not a registered write-handler/,
      mint({ handler: "shop:query:token:list" }),
    ],
    [/\(secretMint\) layout references unknown field "ghost"/, mint(GHOST_LAYOUT)],
    [/\(secretMint\) layout references unknown field "ghost"/, mint(GHOST_LAYOUT, {})],
    [/\(secretMint\) has an empty sections list/, mint({ layout: { sections: [] } })],
    [
      /\(secretMint\) redirect "ghost-screen" does not resolve to a registered screen/,
      mint({ redirect: "ghost-screen" }),
    ],
    [
      /Screen "mint-token" \(secretMint\) money field "fee" must declare where its currency comes from/,
      mint({}, { fee: MONEY }),
    ],
    [/has an empty reveal\.fields list/, reveal()],
    [
      /has a reveal\.fields entry with an empty or non-string "field"/,
      reveal({ field: "", label: "Token" }),
    ],
    [
      /reveal\.fields has a duplicate field "token"/,
      reveal({ field: "token", label: "a" }, { field: "token", label: "b" }),
    ],
    [
      /reveal\.fields entry "token" has an empty or non-string "label"/,
      reveal({ field: "token", label: "" }),
    ],

    [
      /\(secretMint confirm\) handler "shop:query:token:list" is not a registered write-handler/,
      confirming({ handler: "shop:query:token:list" }),
    ],
    [/\(secretMint confirm\) has empty fields map/, confirming({}, {})],
    [/\(secretMint confirm\) layout references unknown field "ghost"/, confirming(GHOST_LAYOUT)],
    [/\(secretMint confirm\) sets layout\.mode: "wizard"/, confirmLayout({ mode: "wizard" })],
    [/\(secretMint confirm\) sets layout\.draft: true/, confirmLayout({ draft: true })],
    [
      /\(secretMint confirm\) carry field "code" also names a confirm\.fields entry/,
      confirming({ carry: ["code"] }),
    ],
    [
      /Screen "mint-token" \(secretMint confirm\) money field "topUp" must declare where its currency comes from/,
      confirming({}, { topUp: MONEY }),
    ],
  ])("rejects %p", (message, boot) => {
    expect(boot).toThrow(message);
  });
});
