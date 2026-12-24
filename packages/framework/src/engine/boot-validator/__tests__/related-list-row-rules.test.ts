// Boot rules of the rows of a relatedList: tone, actions, column edit and readOnly.
import { describe, expect, test } from "bun:test";
import * as z from "zod";
import {
  booting,
  listScreen,
  stubQuery,
  stubWrite,
  textEntity,
} from "../../__tests__/boot-fixtures.ts";
import { createEntity } from "../../factories.ts";
import { type Loose, recordOf, rowsOf, screenFrom } from "./_screen-fixtures.ts";

const shop = (section: Loose, rowFields = ["id", "status"]) =>
  booting("shop", (r) => {
    const status = { type: "select", options: ["open", "done"] } as const;
    const phase = { type: "select", options: ["a", "b"] } as const;
    r.entity(createEntity({ name: "item", fields: { status, phase } }));
    r.queryHandler(stubQuery("item:detail", { outputSchema: recordOf("id", "phase") }));
    r.queryHandler(stubQuery("item:rows", { outputSchema: rowsOf(...rowFields) }));
    r.writeHandler(stubWrite("go"));
    const schema = z.object({ id: z.string(), value: z.string() });
    r.writeHandler(stubWrite("item:set-status", { schema }));
    const query = "shop:query:item:rows";
    const rows = { kind: "relatedList", title: "Rows", query, columns: ["id"], ...section };
    r.screen(
      screenFrom({
        id: "item-detail",
        type: "projectionDetail",
        query: "shop:query:item:detail",
        layout: { sections: [rows] },
      }),
    );
  });

const lost = { field: "status", eq: "lost", tone: "bad" };
const ghost = { field: "ghost", eq: "x", tone: "ok" };
const when = (field: string) => shop({ rowActionsWhen: { field, eq: "open" } });
const go = { id: "go", label: "Go", handler: "shop:write:go" };
const active = (field: string) =>
  shop({ rowActions: [{ ...go, active: { when: { field, eq: "lost" }, style: "danger" } }] });
const activeInEntityList = (field: string) =>
  booting("shop", (r) => {
    r.entity(textEntity("product", ["name"]));
    r.writeHandler(stubWrite("go"));
    const rowActions = [{ ...go, active: { when: { field, eq: "x" } } }];
    r.screen(listScreen("product-list", "product", ["name"], { rowActions }));
  });
const edit = (rowFields: string[], options: Loose = {}) => {
  const handler = "shop:write:item:set-status";
  const columns = [{ field: "status", edit: { handler, ...options } }];
  return shop({ entity: "item", columns }, rowFields);
};

describe("relatedList rows", () => {
  test.each<[string, () => void]>([
    ["a list of rowTone rules", shop({ rowTone: [lost, { ...lost, eq: "edited", tone: "ok" }] })],
    ["a rowTone rule with fill", shop({ rowTone: [{ ...lost, fill: true }] })],
    ["rowActionsWhen on a field of the parent record", when("phase")],
    ["active.when on a row field", active("status")],
    ["active.when on an entity field of an entityList", activeInEntityList("name")],
    [
      "a column edit whose fields are all in the query",
      edit(["id", "status", "phase"], { when: { field: "phase", eq: "a" } }),
    ],
    ["readOnly without row interaction", shop({ readOnly: true })],
  ])("accept %s", (_name, boot) => {
    expect(boot).not.toThrow();
  });

  test.each<[RegExp, () => void]>([
    // The bad rule comes second in the list, then alone without a list.
    [/rowTone references field "ghost"/, shop({ rowTone: [lost, ghost] })],
    [/rowTone references field "ghost"/, shop({ rowTone: ghost })],
    [/rowActionsWhen references field "ghost"/, when("ghost")],
    // A field of the row, not of the parent record.
    [/rowActionsWhen references field "status"/, when("status")],
    [/rowAction "go" active\.field references field "ghost"/, active("ghost")],
    [/rowAction "go" active\.field references unknown field "ghost"/, activeInEntityList("ghost")],
    [
      /column "status" edit\.field references field "phase"/,
      edit(["id", "status"], { field: "phase" }),
    ],
    [/column "status" edit references field "id"/, edit(["status"])],
    [
      /column "status" edit\.when references field "phase"/,
      edit(["id", "status"], { when: { field: "phase", ne: "a" } }),
    ],
    // The message names the feature once.
    [
      /unregistered\] \[Feature shop\] Screen [^[]*column "status" edit handler "shop:write:ghost" is not/,
      edit(["id", "status"], { handler: "shop:write:ghost" }),
    ],
    [/readOnly but declares rowClick\/rowActions/, shop({ readOnly: true, rowActions: [go] })],
  ])("reject %p", (message, boot) => {
    expect(boot).toThrow(message);
  });
});
