import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { booting, stubWrite } from "../../__tests__/boot-fixtures.ts";
import { type Loose, registerQueries, screenFrom } from "./_screen-fixtures.ts";

const text = { type: "text" };
const memo = z.string().optional();

type Footer = {
  /** Id of an action in the header of the screen. */
  readonly header?: string;
  /** Extra options of the drawer action in the footer form. */
  readonly drawer?: Loose;
  /** Fields of the form that the drawer opens, and the rest of that screen. */
  readonly fields?: Loose;
  readonly listed?: readonly unknown[];
  readonly target?: Loose;
};

/** A detail screen whose footer form has the field `memo`; its action "send-note" opens a drawer. */
const footer = ({ header, drawer, fields = { memo: text }, listed = ["memo"], target }: Footer) =>
  booting("shop", (r) => {
    registerQueries(r, "order-detail", "note-detail");
    r.writeHandler(stubWrite("save", { schema: z.object({ id: z.string(), memo }) }));
    r.writeHandler(stubWrite("add-note", { schema: z.object({ memo }) }));
    const screen = "note-form";
    const inHeader = { kind: "navigate", id: header, label: "actions.go", icon: "lock", screen };
    const save = { kind: "writeHandler", id: "save", label: "save", handler: "shop:write:save" };
    const sendNote = { kind: "drawer", id: "send-note", label: "send", screen, ...drawer };
    const form = {
      id: "footer",
      kind: "writeForm",
      placement: "footer",
      fieldDefs: { memo: text },
      fields: ["memo"],
      actions: [save, sendNote],
    };
    r.screen(
      screenFrom({
        id: "order-detail",
        type: "projectionDetail",
        query: "shop:query:order-detail",
        actions: header === undefined ? [] : [inHeader],
        layout: { sections: [{ fields: ["total"] }, form] },
      }),
    );
    r.screen(
      screenFrom({
        id: screen,
        type: "actionForm",
        handler: "shop:write:add-note",
        fields,
        layout: { sections: [{ fields: listed }] },
        ...target,
      }),
    );
  });

describe("drawer actions of a footer form", () => {
  test.each<[string, () => void]>([
    ["a target listing every footer field", footer({})],
    [
      "a footer field the target lists with visible: false",
      footer({ listed: [{ field: "memo", visible: false }] }),
    ],
    [
      "params with a key that is no footer field",
      footer({
        drawer: { params: { pick: ["orderRef"] } },
        fields: { memo: text, orderRef: text },
        listed: ["memo", "orderRef"],
      }),
    ],
  ])("accept %s", (_name, boot) => {
    expect(boot).not.toThrow();
  });

  test.each<[RegExp, () => void]>([
    [/action "send-note" has the id of an action of the screen/, footer({ header: "send-note" })],
    [/action "save" has the id of an action of the screen/, footer({ header: "save" })],
    [
      /field "memo", which action "send-note" also sends in its payload/,
      footer({ drawer: { params: { pick: ["memo"] } } }),
    ],
    [
      /does not list the footer field\(s\) "memo"/,
      footer({ fields: { memo: text, other: text }, listed: ["other"] }),
    ],
    [
      /marks the footer field "memo" as sensitive or password/,
      footer({ fields: { memo: { type: "text", sensitive: true } } }),
    ],
    [
      /marks the footer field "memo" as sensitive or password/,
      footer({ fields: { memo: { type: "text", format: "password" } } }),
    ],
    [/which declares load/, footer({ target: { load: { query: "shop:query:note-detail" } } })],
  ])("reject %p", (message, boot) => {
    expect(boot).toThrow(message);
  });
});
