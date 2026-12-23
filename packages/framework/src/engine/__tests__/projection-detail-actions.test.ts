import { describe, expect, test } from "bun:test";
import type { ProjectionDetailScreenDefinition } from "@cosmicdrift/kumiko-types/screen";
import * as z from "zod";
import { defineFeature } from "../define-feature.ts";
import {
  editScreen,
  projectionDetail,
  stubQuery,
  stubWrite,
  textEntity,
  validateBoot,
} from "./boot-fixtures.ts";
import { registerStubQueryHandler } from "./stub-query-handler.ts";

type Registrar = Parameters<Parameters<typeof defineFeature>[1]>[0];
type Actions = NonNullable<ProjectionDetailScreenDefinition["actions"]>;

const detail = (rest: Partial<ProjectionDetailScreenDefinition>) =>
  projectionDetail("rent-detail", "app:query:rent:detail", ["description"], rest);

/** Boot thunk of feature "app": the rent detail query plus whatever `setup` registers. */
const booting = (setup: (r: Registrar) => void) => () =>
  validateBoot([
    defineFeature("app", (r) => {
      registerStubQueryHandler(r, "rent:detail");
      setup(r);
    }),
  ]);

const customEditScreen = (r: Registrar) =>
  r.screen({ id: "rent-edit", type: "custom", renderer: { react: "stub" } });
const noteForm = {
  id: "rent-note",
  type: "actionForm",
  handler: "app:write:rent:note",
  fields: { note: { type: "text" } },
  layout: { sections: [{ fields: ["note"] }] },
} as const;
const edit = { kind: "navigate", id: "edit", label: "actions.edit", screen: "rent-edit" } as const;
const ghostArchive = {
  kind: "writeHandler",
  id: "archive",
  label: "actions.archive",
  handler: "app:write:ghost",
} as const;
const rowClickError =
  /Screen "app:screen:rent-detail" \(projectionDetail\) action "edit" sets rowClick: true/;
const ghostHandlerError =
  /action "archive" handler "app:write:ghost" is not a registered write-handler/;

// rowClick has no row to target on a detail screen; navigate/writeHandler actions get the
// same existence checks as the rowActions of list screens.
describe("validateBoot projectionDetail actions", () => {
  test.each<[string, Actions, RegExp, (r: Registrar) => void]>([
    [
      "navigate action with rowClick: true",
      [{ ...edit, rowClick: true }],
      rowClickError,
      customEditScreen,
    ],
    [
      "drawer action with rowClick: true",
      [
        {
          kind: "drawer",
          id: "edit",
          label: "actions.note",
          screen: "rent-note",
          rowClick: true,
        },
      ],
      rowClickError,
      (r) => r.screen(noteForm),
    ],
    [
      "navigate action to an unregistered screen",
      [{ ...edit, screen: "ghost-screen" }],
      /action "edit" navigate-target "ghost-screen" does not resolve to a registered screen/,
      () => {},
    ],
    [
      "writeHandler action referencing an unregistered handler QN",
      [ghostArchive],
      ghostHandlerError,
      () => {},
    ],
  ])("%s throws", (_case, actions, message, setup) => {
    const boot = booting((r) => {
      r.screen(detail({ actions }));
      setup(r);
    });
    expect(boot).toThrow(message);
  });

  test("valid navigate + writeHandler actions boot cleanly", () => {
    const archive = { ...ghostArchive, handler: "app:write:archive" };
    const feature = defineFeature("app", (r) => {
      r.queryHandler(stubQuery("rent:detail", { result: { description: "x" } }));
      r.writeHandler(stubWrite("archive", { schema: z.object({ id: z.string() }) }));
      r.screen(detail({ actions: [edit, archive] }));
      customEditScreen(r);
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  // params are a no-op on an update target.
  test("params on a navigate to an entityEdit of the same entity (via detailFor) throw", () => {
    const boot = booting((r) => {
      r.entity(textEntity("rent", ["name"]));
      const actions: Actions = [{ ...edit, params: { pick: ["name"] } }];
      r.screen(detail({ detailFor: "rent", actions }));
      r.screen(editScreen("rent-edit", "rent", ["name"]));
    });
    expect(boot).toThrow(
      /rowAction "edit" sets params on navigate-target "rent-edit" which resolves to UPDATE mode \(same entity "rent" auto-fills row\["id"\]\)/,
    );
  });
});

describe("validateBoot projectionDetail field actions", () => {
  test("a field action naming an unregistered write handler throws", () => {
    const fields = [{ field: "description", actions: [ghostArchive] }];
    const boot = booting((r) => {
      r.screen(detail({ layout: { sections: [{ title: "s", fields }] } }));
    });
    expect(boot).toThrow(ghostHandlerError);
  });

  test("a field action on an actionForm field is rejected", () => {
    const go = { kind: "navigate", id: "go", label: "actions.go", screen: "rent-note" } as const;
    const boot = booting((r) => {
      r.writeHandler(stubWrite("rent:note", { schema: z.object({ note: z.string() }) }));
      const sections = [{ fields: [{ field: "note", actions: [go] }] }];
      r.screen({ ...noteForm, layout: { sections } });
    });
    expect(boot).toThrow(
      /field "note" sets actions, but field actions exist only on projectionDetail fields sections/,
    );
  });
});
