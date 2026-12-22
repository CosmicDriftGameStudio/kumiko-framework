import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { defineFeature } from "../define-feature.ts";
import { editScreen, stubQuery, stubWrite, textEntity, validateBoot } from "./boot-fixtures.ts";
import { registerStubQueryHandler } from "./stub-query-handler.ts";

// projectionDetail screens can declare header `actions`, reusing
// RowAction (the displayed record stands in for the row). `rowClick` has no
// row to target on a detail screen and is rejected outright; navigate/
// writeHandler actions get the same existence checks as entityList/
// projectionList rowActions/toolbarActions.
describe("validateBoot projectionDetail actions", () => {
  test("navigate action with rowClick: true throws, naming the screen and action", () => {
    const feature = defineFeature("app", (r) => {
      registerStubQueryHandler(r, "rent:detail");
      r.screen({
        id: "rent-detail",
        type: "projectionDetail",
        query: "app:query:rent:detail",
        layout: { sections: [{ title: "s", fields: ["description"] }] },
        actions: [
          {
            kind: "navigate",
            id: "edit",
            label: "actions.edit",
            screen: "rent-edit",
            rowClick: true,
          },
        ],
      });
      r.screen({ id: "rent-edit", type: "custom", renderer: { react: "stub" } });
    });
    expect(() => validateBoot([feature])).toThrow(
      /Screen "app:screen:rent-detail" \(projectionDetail\) action "edit" sets rowClick: true/,
    );
  });

  test("drawer action with rowClick: true throws, like navigate's", () => {
    const feature = defineFeature("app", (r) => {
      registerStubQueryHandler(r, "rent:detail");
      r.screen({
        id: "rent-detail",
        type: "projectionDetail",
        query: "app:query:rent:detail",
        layout: { sections: [{ title: "s", fields: ["description"] }] },
        actions: [
          {
            kind: "drawer",
            id: "edit",
            label: "actions.note",
            screen: "rent-note",
            rowClick: true,
          },
        ],
      });
      r.screen({
        id: "rent-note",
        type: "actionForm",
        handler: "app:write:rent:note",
        fields: { note: { type: "text" } },
        layout: { sections: [{ fields: ["note"] }] },
      });
    });
    expect(() => validateBoot([feature])).toThrow(
      /Screen "app:screen:rent-detail" \(projectionDetail\) action "edit" sets rowClick: true/,
    );
  });

  test("valid navigate + writeHandler actions boot cleanly", () => {
    const feature = defineFeature("app", (r) => {
      r.queryHandler(stubQuery("rent:detail", { result: { description: "x" } }));
      r.writeHandler(stubWrite("archive", { schema: z.object({ id: z.string() }) }));
      r.screen({
        id: "rent-detail",
        type: "projectionDetail",
        query: "app:query:rent:detail",
        layout: { sections: [{ title: "s", fields: ["description"] }] },
        actions: [
          { kind: "navigate", id: "edit", label: "actions.edit", screen: "rent-edit" },
          {
            kind: "writeHandler",
            id: "archive",
            label: "actions.archive",
            handler: "app:write:archive",
          },
        ],
      });
      r.screen({ id: "rent-edit", type: "custom", renderer: { react: "stub" } });
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("navigate action to an unregistered screen throws, via the same existence check as entityList/projectionList", () => {
    const feature = defineFeature("app", (r) => {
      registerStubQueryHandler(r, "rent:detail");
      r.screen({
        id: "rent-detail",
        type: "projectionDetail",
        query: "app:query:rent:detail",
        layout: { sections: [{ title: "s", fields: ["description"] }] },
        actions: [{ kind: "navigate", id: "edit", label: "actions.edit", screen: "ghost-screen" }],
      });
    });
    expect(() => validateBoot([feature])).toThrow(
      /action "edit" navigate-target "ghost-screen" does not resolve to a registered screen/,
    );
  });

  test("navigate action with params targeting an entityEdit of the SAME entity (via detailFor) throws — params are a no-op on an update target (review finding 3b)", () => {
    const feature = defineFeature("app", (r) => {
      registerStubQueryHandler(r, "rent:detail");
      r.entity(textEntity("rent", ["name"]));
      r.screen({
        id: "rent-detail",
        type: "projectionDetail",
        query: "app:query:rent:detail",
        layout: { sections: [{ title: "s", fields: ["description"] }] },
        detailFor: "rent",
        actions: [
          {
            kind: "navigate",
            id: "edit",
            label: "actions.edit",
            screen: "rent-edit",
            params: { pick: ["name"] },
          },
        ],
      });
      r.screen(editScreen("rent-edit", "rent", ["name"]));
    });
    expect(() => validateBoot([feature])).toThrow(
      /rowAction "edit" sets params on navigate-target "rent-edit" which resolves to UPDATE mode \(same entity "rent" auto-fills row\["id"\]\)/,
    );
  });

  test("writeHandler action referencing an unregistered handler QN throws", () => {
    const feature = defineFeature("app", (r) => {
      registerStubQueryHandler(r, "rent:detail");
      r.screen({
        id: "rent-detail",
        type: "projectionDetail",
        query: "app:query:rent:detail",
        layout: { sections: [{ title: "s", fields: ["description"] }] },
        actions: [
          {
            kind: "writeHandler",
            id: "archive",
            label: "actions.archive",
            handler: "app:write:ghost",
          },
        ],
      });
    });
    expect(() => validateBoot([feature])).toThrow(
      /action "archive" handler "app:write:ghost" is not a registered write-handler/,
    );
  });
});

describe("validateBoot projectionDetail field actions", () => {
  test("a field action naming an unregistered write handler throws", () => {
    const feature = defineFeature("app", (r) => {
      registerStubQueryHandler(r, "rent:detail");
      r.screen({
        id: "rent-detail",
        type: "projectionDetail",
        query: "app:query:rent:detail",
        layout: {
          sections: [
            {
              title: "s",
              fields: [
                {
                  field: "description",
                  actions: [
                    {
                      kind: "writeHandler",
                      id: "archive",
                      label: "actions.archive",
                      handler: "app:write:ghost",
                    },
                  ],
                },
              ],
            },
          ],
        },
      });
    });
    expect(() => validateBoot([feature])).toThrow(
      /action "archive" handler "app:write:ghost" is not a registered write-handler/,
    );
  });

  test("a field action on an actionForm field is rejected", () => {
    const feature = defineFeature("app", (r) => {
      r.writeHandler(stubWrite("rent:note", { schema: z.object({ note: z.string() }) }));
      r.screen({
        id: "rent-note",
        type: "actionForm",
        handler: "app:write:rent:note",
        fields: { note: { type: "text" } },
        layout: {
          sections: [
            {
              fields: [
                {
                  field: "note",
                  actions: [
                    { kind: "navigate", id: "go", label: "actions.go", screen: "rent-note" },
                  ],
                },
              ],
            },
          ],
        },
      });
    });
    expect(() => validateBoot([feature])).toThrow(
      /field "note" sets actions, but field actions exist only on projectionDetail fields sections/,
    );
  });
});
