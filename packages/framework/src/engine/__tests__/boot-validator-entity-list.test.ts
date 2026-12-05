import { describe, expect, test } from "bun:test";
import type {
  ListColumnSpec,
  ListRowAction,
  ToolbarAction,
} from "@cosmicdrift/kumiko-types/screen";
import { validateBoot } from "../boot-validator.ts";
import { defineFeature } from "../define-feature.ts";
import { createEntity, createTextField } from "../factories.ts";

describe("validateBoot — entityList screens", () => {
  test("requires defaultSort when searchable", () => {
    const feature = defineFeature("demo", (r) => {
      r.entity(
        createEntity({
          name: "item",
          table: "Items",
          fields: {
            name: createTextField({ sortable: true, personal: false, reason: "test_fixture" }),
          },
        }),
      );
      r.screen({
        id: "item-list",
        type: "entityList",
        entity: "item",
        columns: ["name"],
      });
      r.translations({
        keys: {
          "screen:item-list.title": { de: "Liste", en: "List" },
          "demo:entity:item:field:name": { de: "Name", en: "Name" },
        },
      });
    });
    expect(() => validateBoot([feature])).toThrow(/defaultSort required/);
  });

  test("rejects searchable:false on operator lists not on whitelist", () => {
    const feature = defineFeature("demo", (r) => {
      r.entity(
        createEntity({
          name: "item",
          table: "Items",
          fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
        }),
      );
      r.screen({
        id: "item-list",
        type: "entityList",
        entity: "item",
        columns: ["name"],
        searchable: false,
      });
      r.translations({
        keys: {
          "screen:item-list.title": { de: "Liste", en: "List" },
          "demo:entity:item:field:name": { de: "Name", en: "Name" },
        },
      });
    });
    expect(() => validateBoot([feature])).toThrow(/searchable defaults to true/);
  });

  test("allows searchable:false on download-attempt-list whitelist", () => {
    const feature = defineFeature("demo", (r) => {
      r.entity(
        createEntity({
          name: "attempt",
          table: "Attempts",
          fields: { id: createTextField({ personal: false, reason: "test_fixture" }) },
        }),
      );
      r.screen({
        id: "download-attempt-list",
        type: "entityList",
        entity: "attempt",
        columns: ["id"],
        searchable: false,
      });
      r.translations({
        keys: {
          "screen:download-attempt-list.title": { de: "Liste", en: "List" },
          "demo:entity:attempt:field:id": { de: "ID", en: "ID" },
        },
      });
    });
    expect(() => validateBoot([feature])).not.toThrow();
  });

  test("requires navigate rowAction when entityEdit exists", () => {
    const feature = defineFeature("demo", (r) => {
      r.entity(
        createEntity({
          name: "item",
          table: "Items",
          fields: {
            name: createTextField({ sortable: true, personal: false, reason: "test_fixture" }),
          },
        }),
      );
      r.screen({
        id: "item-list",
        type: "entityList",
        entity: "item",
        columns: ["name"],
        defaultSort: { field: "name", dir: "asc" },
      });
      r.screen({
        id: "item-edit",
        type: "entityEdit",
        entity: "item",
        layout: { sections: [{ fields: ["name"] }] },
      });
      r.translations({
        keys: {
          "screen:item-list.title": { de: "Liste", en: "List" },
          "screen:item-edit.title": { de: "Edit", en: "Edit" },
          "demo:entity:item:field:name": { de: "Name", en: "Name" },
        },
      });
    });
    expect(() => validateBoot([feature])).toThrow(/navigate rowAction/);
  });

  function featureWithCreateScreen(createScreen: string) {
    return defineFeature("demo", (r) => {
      r.entity(
        createEntity({
          name: "item",
          table: "Items",
          fields: {
            name: createTextField({ sortable: true, personal: false, reason: "test_fixture" }),
          },
        }),
      );
      r.screen({
        id: "item-list",
        type: "entityList",
        entity: "item",
        columns: ["name"],
        defaultSort: { field: "name", dir: "asc" },
        createScreen,
        rowActions: [{ kind: "navigate", id: "edit", label: "Edit", screen: "item-edit" }],
      });
      r.screen({
        id: "item-edit",
        type: "entityEdit",
        entity: "item",
        layout: { sections: [{ fields: ["name"] }] },
      });
      r.translations({
        keys: {
          "screen:item-list.title": { de: "Liste", en: "List" },
          "screen:item-edit.title": { de: "Edit", en: "Edit" },
          "demo:entity:item:field:name": { de: "Name", en: "Name" },
        },
      });
    });
  }

  test("createScreen naming an unknown screen fails boot", () => {
    expect(() => validateBoot([featureWithCreateScreen("ghost-edit")])).toThrow(
      /createScreen "ghost-edit" does not resolve/,
    );
  });

  test("createScreen naming a screen of the same feature passes boot", () => {
    expect(() => validateBoot([featureWithCreateScreen("item-edit")])).not.toThrow();
  });
});

describe("validateBoot — entityList clientAction rowActions", () => {
  test("a malformed clientAction name fails boot", () => {
    const feature = defineFeature("demo", (r) => {
      r.entity(
        createEntity({
          name: "item",
          table: "Items",
          fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
        }),
      );
      r.screen({
        id: "item-list",
        type: "entityList",
        entity: "item",
        columns: ["name"],
        rowActions: [
          { kind: "clientAction", id: "send", label: "actions.send", action: "Not Valid" },
        ],
      });
    });
    expect(() => validateBoot([feature])).toThrow(
      /\(entityList\) rowAction "send" action "Not Valid" is not a client action name/,
    );
  });
});

describe("validateBoot — entityList card roles and action intent", () => {
  function bootError(options: {
    readonly columns: readonly ListColumnSpec[];
    readonly rowActions?: readonly ListRowAction[];
    readonly toolbarActions?: readonly ToolbarAction[];
  }): string {
    const feature = defineFeature("demo", (r) => {
      r.entity(
        createEntity({
          name: "item",
          table: "Items",
          fields: {
            name: createTextField({ personal: false, reason: "test_fixture" }),
            note: createTextField({ personal: false, reason: "test_fixture" }),
          },
        }),
      );
      r.screen({
        id: "item-list",
        type: "entityList",
        entity: "item",
        ...options,
      });
    });
    try {
      validateBoot([feature]);
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
    return "";
  }

  test("list/card-title-multiple", () => {
    expect(
      bootError({
        columns: [
          { field: "name", cardTitle: true },
          { field: "note", cardTitle: true },
        ],
      }),
    ).toMatch(/marks 2 columns cardTitle/);
  });

  test("list/card-time-multiple", () => {
    expect(
      bootError({
        columns: [
          { field: "name", cardTime: true },
          { field: "note", cardTime: true },
        ],
      }),
    ).toMatch(/marks 2 columns cardTime/);
  });

  test("list/card-time-on-other-role", () => {
    const clash = /sets cardTime together with cardTitle, cardBadge, hint or emphasis/;
    expect(bootError({ columns: [{ field: "name", cardTime: true, cardTitle: true }] })).toMatch(
      clash,
    );
    expect(bootError({ columns: [{ field: "name", cardTime: true, cardBadge: true }] })).toMatch(
      clash,
    );
    expect(bootError({ columns: [{ field: "name", cardTime: true, emphasis: true }] })).toMatch(
      clash,
    );
  });

  test("list/card-title-hidden-on-narrow", () => {
    expect(
      bootError({ columns: [{ field: "name", cardTitle: true, hideOnNarrow: true }] }),
    ).toMatch(/sets cardTitle together with hideOnNarrow/);
  });

  test("list/card-time-hidden-on-narrow", () => {
    expect(bootError({ columns: [{ field: "name", cardTime: true, hideOnNarrow: true }] })).toMatch(
      /sets cardTime together with hideOnNarrow/,
    );
  });

  test("one title and one time column on different columns raise no card rule", () => {
    expect(
      bootError({
        columns: [
          { field: "name", cardTitle: true },
          { field: "note", cardTime: true },
        ],
      }),
    ).not.toMatch(/cardTitle|cardTime/);
  });

  test("screen/action-intent-invalid on a row and a toolbar action", () => {
    const action = {
      kind: "clientAction" as const,
      id: "send",
      label: "a.send",
      action: "send",
      intent: "boom" as never,
    };
    expect(bootError({ columns: ["name"], rowActions: [action] })).toMatch(
      /action "send" has intent "boom"/,
    );
    const toolbarAction = {
      kind: "navigate" as const,
      id: "send",
      label: "a.send",
      screen: "item-list",
      intent: "boom" as never,
    };
    expect(bootError({ columns: ["name"], toolbarActions: [toolbarAction] })).toMatch(
      /action "send" has intent "boom"/,
    );
  });
});

describe("validateBoot — entityEdit recordTitleField", () => {
  function featureWithRecordTitleField(recordTitleField: string) {
    return defineFeature("demo", (r) => {
      r.entity(
        createEntity({
          name: "item",
          table: "Items",
          fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
        }),
      );
      r.screen({
        id: "item-edit",
        type: "entityEdit",
        entity: "item",
        recordTitleField,
        layout: { sections: [{ fields: ["name"] }] },
      });
      r.translations({
        keys: {
          "screen:item-edit.title": { de: "Edit", en: "Edit" },
          "demo:entity:item:field:name": { de: "Name", en: "Name" },
        },
      });
    });
  }

  test("a field that is not on the entity fails boot", () => {
    expect(() => validateBoot([featureWithRecordTitleField("title")])).toThrow(
      /recordTitleField "title" is not a field of entity "item"/,
    );
  });

  test("an entity field passes boot", () => {
    expect(() => validateBoot([featureWithRecordTitleField("name")])).not.toThrow();
  });
});

describe("validateBoot — entityEdit cards options", () => {
  function featureWithLayout(layout: Record<string, unknown>) {
    return defineFeature("demo", (r) => {
      r.entity(
        createEntity({
          name: "item",
          table: "Items",
          fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
        }),
      );
      r.screen({
        id: "item-edit",
        type: "entityEdit",
        entity: "item",
        layout,
      } as never);
      r.translations({
        keys: {
          "screen:item-edit.title": { de: "Edit", en: "Edit" },
          "demo:entity:item:field:name": { de: "Name", en: "Name" },
        },
      });
    });
  }

  test("layout.sectionStyle fails boot", () => {
    expect(() =>
      validateBoot([
        featureWithLayout({ sectionStyle: "cards", sections: [{ fields: ["name"] }] }),
      ]),
    ).toThrow(/sets layout\.sectionStyle/);
  });

  test("a section width fails boot", () => {
    expect(() =>
      validateBoot([featureWithLayout({ sections: [{ fields: ["name"], width: "half" }] })]),
    ).toThrow(/sets width/);
  });
});
