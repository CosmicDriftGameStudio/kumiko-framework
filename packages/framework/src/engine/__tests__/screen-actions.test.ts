import { expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import type { ActionFormScreenDefinition, EntityEditScreenDefinition } from "../types/screen.ts";
import {
  booting,
  editScreen,
  projectionDetail,
  stubQuery,
  stubWrite,
  textEntity,
} from "./boot-fixtures.ts";

type Screen = Parameters<FeatureRegistrar["screen"]>[0];
type DetailRest = Parameters<typeof projectionDetail>[3];

const edit = { kind: "navigate", id: "edit", label: "actions.edit", screen: "other" } as const;
const archive = {
  kind: "writeHandler",
  id: "archive",
  label: "actions.archive",
  handler: "app:write:archive",
} as const;
const ghostArchive = { ...archive, handler: "app:write:ghost" };

const detail = (rest: DetailRest) =>
  projectionDetail("rent-detail", "app:query:rent:detail", ["description"], rest);
const entityEdit = (actions: EntityEditScreenDefinition["actions"]) =>
  editScreen("rent-edit", "rent", ["name"], { actions });
const noteForm = (rest: Partial<ActionFormScreenDefinition> = {}): ActionFormScreenDefinition => ({
  id: "rent-note",
  type: "actionForm",
  handler: "app:write:note",
  fields: { note: { type: "text" } },
  layout: { sections: [{ fields: ["note"] }] },
  ...rest,
});

const bootingWith = (...screens: Screen[]) =>
  booting("app", (r) => {
    r.entity(textEntity("rent", ["name"]));
    r.queryHandler(stubQuery("rent:detail", { result: {} }));
    r.writeHandler(stubWrite("archive"));
    r.writeHandler(stubWrite("note"));
    r.screen({ id: "other", type: "custom", renderer: { react: "stub" } });
    for (const screen of screens) r.screen(screen);
  });

const ROW_CLICK =
  /Screen "app:screen:rent-detail" \(projectionDetail\) action "edit" sets rowClick: true/;
const GHOST_HANDLER =
  /action "archive" handler "app:write:ghost" is not a registered write-handler/;

test.each<[string, Screen[], RegExp]>([
  // rowClick has no row to target on a detail or edit screen.
  [
    "projectionDetail navigate with rowClick",
    [detail({ actions: [{ ...edit, rowClick: true }] })],
    ROW_CLICK,
  ],
  [
    "projectionDetail drawer with rowClick",
    [
      detail({ actions: [{ ...edit, kind: "drawer", screen: "rent-note", rowClick: true }] }),
      noteForm(),
    ],
    ROW_CLICK,
  ],
  [
    "entityEdit navigate with rowClick",
    [entityEdit([{ ...edit, rowClick: true }])],
    /action "edit" sets rowClick: true/,
  ],
  [
    "projectionDetail navigate to an unregistered screen",
    [detail({ actions: [{ ...edit, screen: "ghost-screen" }] })],
    /action "edit" navigate-target "ghost-screen" does not resolve to a registered screen/,
  ],
  [
    "projectionDetail with an unregistered handler",
    [detail({ actions: [ghostArchive] })],
    GHOST_HANDLER,
  ],
  ["entityEdit with an unregistered handler", [entityEdit([ghostArchive])], /ghost/],
  [
    "projectionDetail field action with an unregistered handler",
    [
      detail({
        layout: {
          sections: [{ title: "s", fields: [{ field: "description", actions: [ghostArchive] }] }],
        },
      }),
    ],
    GHOST_HANDLER,
  ],
  [
    "field action on an actionForm",
    [noteForm({ layout: { sections: [{ fields: [{ field: "note", actions: [edit] }] }] } })],
    /field "note" sets actions, but field actions exist only on projectionDetail fields sections/,
  ],
  // The target opens in update mode, where params are a no-op.
  [
    "params on a navigate to the edit screen of the same entity",
    [
      detail({
        detailFor: "rent",
        actions: [{ ...edit, screen: "rent-edit", params: { pick: ["name"] } }],
      }),
      entityEdit([]),
    ],
    /rowAction "edit" sets params on navigate-target "rent-edit" which resolves to UPDATE mode \(same entity "rent" auto-fills row\["id"\]\)/,
  ],
])("%s fails the boot", (_case, screens, message) => {
  expect(bootingWith(...screens)).toThrow(message);
});

test.each<[string, Screen]>([
  ["projectionDetail", detail({ actions: [edit, archive] })],
  ["entityEdit", entityEdit([edit, archive])],
])("%s boots with navigate and writeHandler actions", (_type, screen) => {
  expect(bootingWith(screen)).not.toThrow();
});
