import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import type {
  ListColumnSpec,
  ListRowAction,
  ToolbarAction,
} from "@cosmicdrift/kumiko-types/screen";
import { validateBoot } from "../boot-validator.ts";
import { defineFeature } from "../define-feature.ts";
import { createEntity, createTextField } from "../factories.ts";
import { editScreen, listScreen, textEntity } from "./boot-fixtures.ts";

type ListRest = NonNullable<Parameters<typeof listScreen>[3]>;

function demo(setup: (r: FeatureRegistrar) => void) {
  return defineFeature("demo", setup);
}

// The raw validator also demands translations, which only the passing cases have to satisfy.
function translate(r: FeatureRegistrar, ...keys: string[]): void {
  r.translations({ keys: Object.fromEntries(keys.map((key) => [key, { de: key, en: key }])) });
}

function bootError(setup: (r: FeatureRegistrar) => void): string {
  try {
    validateBoot([demo(setup)]);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return "";
}

const sortableItem = createEntity({
  name: "item",
  table: "Items",
  fields: { name: createTextField({ sortable: true, personal: false, reason: "test_fixture" }) },
});

function listWithEdit(rest: EditListRest) {
  return (r: FeatureRegistrar) => {
    r.entity(sortableItem);
    r.screen(
      listScreen("item-list", "item", ["name"], {
        defaultSort: { field: "name", dir: "asc" },
        ...rest,
      }),
    );
    r.screen(editScreen("item-edit", "item", ["name"]));
  };
}

type EditListRest = Pick<ListRest, "createScreen" | "rowActions">;

const createScreenList = (createScreen: string) =>
  listWithEdit({
    createScreen,
    rowActions: [{ kind: "navigate", id: "edit", label: "Edit", screen: "item-edit" }],
  });

describe("validateBoot — entityList screens", () => {
  test.each([
    [
      "a searchable list without defaultSort",
      (r: FeatureRegistrar) => {
        r.entity(sortableItem);
        r.screen(listScreen("item-list", "item", ["name"]));
      },
      /defaultSort required/,
    ],
    [
      "searchable:false on an operator list not on the whitelist",
      (r: FeatureRegistrar) => {
        r.entity(textEntity("item", ["name"], "Items"));
        r.screen(listScreen("item-list", "item", ["name"], { searchable: false }));
      },
      /searchable defaults to true/,
    ],
    [
      "a list without navigate rowAction next to an entityEdit",
      listWithEdit({}),
      /navigate rowAction/,
    ],
    [
      "createScreen naming an unknown screen",
      createScreenList("ghost-edit"),
      /createScreen "ghost-edit" does not resolve/,
    ],
  ])("rejects %s", (_name, setup, message) => {
    expect(() => validateBoot([demo(setup)])).toThrow(message);
  });

  test("allows searchable:false on download-attempt-list whitelist", () => {
    const feature = demo((r) => {
      r.entity(textEntity("attempt", ["id"], "Attempts"));
      r.screen(listScreen("download-attempt-list", "attempt", ["id"], { searchable: false }));
      translate(r, "screen:download-attempt-list.title", "demo:entity:attempt:field:id");
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("createScreen naming a screen of the same feature passes boot", () => {
    const feature = demo((r) => {
      createScreenList("item-edit")(r);
      const keys = ["screen:item-list.title", "screen:item-edit.title"];
      translate(r, ...keys, "demo:entity:item:field:name");
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });
});

test("validateBoot — a malformed clientAction name on an entityList rowAction fails boot", () => {
  const feature = demo((r) => {
    r.entity(textEntity("item", ["name"], "Items"));
    r.screen(
      listScreen("item-list", "item", ["name"], {
        rowActions: [
          { kind: "clientAction", id: "send", label: "actions.send", action: "Not Valid" },
        ],
      }),
    );
  });
  expect(() => validateBoot([feature])).toThrow(
    /\(entityList\) rowAction "send" action "Not Valid" is not a client action name/,
  );
});

describe("validateBoot — entityList card roles and action intent", () => {
  function listError(options: {
    readonly columns: readonly ListColumnSpec[];
    readonly rowActions?: readonly ListRowAction[];
    readonly toolbarActions?: readonly ToolbarAction[];
  }): string {
    return bootError((r) => {
      r.entity(textEntity("item", ["name", "note"], "Items"));
      r.screen({ id: "item-list", type: "entityList", entity: "item", ...options });
    });
  }

  const CLASH = /sets cardTime together with cardTitle, cardBadge, hint or emphasis/;

  test.each<[string, readonly ListColumnSpec[], RegExp]>([
    [
      "list/card-title-multiple",
      [
        { field: "name", cardTitle: true },
        { field: "note", cardTitle: true },
      ],
      /marks 2 columns cardTitle/,
    ],
    [
      "list/card-time-multiple",
      [
        { field: "name", cardTime: true },
        { field: "note", cardTime: true },
      ],
      /marks 2 columns cardTime/,
    ],
    [
      "list/card-time-on-other-role (cardTitle)",
      [{ field: "name", cardTime: true, cardTitle: true }],
      CLASH,
    ],
    [
      "list/card-time-on-other-role (cardBadge)",
      [{ field: "name", cardTime: true, cardBadge: true }],
      CLASH,
    ],
    [
      "list/card-time-on-other-role (emphasis)",
      [{ field: "name", cardTime: true, emphasis: true }],
      CLASH,
    ],
    [
      "list/card-title-hidden-on-narrow",
      [{ field: "name", cardTitle: true, hideOnNarrow: true }],
      /sets cardTitle together with hideOnNarrow/,
    ],
    [
      "list/card-time-hidden-on-narrow",
      [{ field: "name", cardTime: true, hideOnNarrow: true }],
      /sets cardTime together with hideOnNarrow/,
    ],
  ])("%s", (_name, columns, message) => {
    expect(listError({ columns })).toMatch(message);
  });

  test("one title and one time column on different columns raise no card rule", () => {
    const columns: readonly ListColumnSpec[] = [
      { field: "name", cardTitle: true },
      { field: "note", cardTime: true },
    ];
    expect(listError({ columns })).not.toMatch(/cardTitle|cardTime/);
  });

  test("screen/action-intent-invalid on a row and a toolbar action", () => {
    const action = { id: "send", label: "a.send", intent: "boom" as never };
    const rowAction = { ...action, kind: "clientAction" as const, action: "send" };
    const toolbarAction = { ...action, kind: "navigate" as const, screen: "item-list" };
    const message = /action "send" has intent "boom"/;
    expect(listError({ columns: ["name"], rowActions: [rowAction] })).toMatch(message);
    expect(listError({ columns: ["name"], toolbarActions: [toolbarAction] })).toMatch(message);
  });
});

describe("validateBoot — entityEdit recordTitleField", () => {
  function bootWithRecordTitleField(recordTitleField: string) {
    const feature = demo((r) => {
      r.entity(textEntity("item", ["name"], "Items"));
      r.screen(editScreen("item-edit", "item", ["name"], { recordTitleField }));
      translate(r, "screen:item-edit.title", "demo:entity:item:field:name");
    });
    return () => validateBoot([feature]);
  }

  test("a field that is not on the entity fails boot", () => {
    expect(bootWithRecordTitleField("title")).toThrow(
      /recordTitleField "title" is not a field of entity "item"/,
    );
  });

  test("an entity field passes boot", () => {
    expect(bootWithRecordTitleField("name")).not.toThrow();
  });
});

describe("validateBoot — entityEdit cards options", () => {
  test.each<[string, object, RegExp]>([
    [
      "layout.sectionStyle",
      { sectionStyle: "cards", sections: [{ fields: ["name"] }] },
      /sets layout\.sectionStyle/,
    ],
    ["a section width", { sections: [{ fields: ["name"], width: "half" }] }, /sets width/],
  ])("%s fails boot", (_name, layout, message) => {
    const feature = demo((r) => {
      r.entity(textEntity("item", ["name"], "Items"));
      r.screen({ id: "item-edit", type: "entityEdit", entity: "item", layout } as never);
    });
    expect(() => validateBoot([feature])).toThrow(message);
  });
});
