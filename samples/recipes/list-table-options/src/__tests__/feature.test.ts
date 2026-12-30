import { describe, expect, test } from "bun:test";
import {
  createRegistry,
  defineFeature,
  validateBoot as validateBootRaw,
} from "@cosmicdrift/kumiko-framework/engine";
import { type ListTableOptions, normalizeListColumn } from "@cosmicdrift/kumiko-framework/ui-types";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { openAccess } from "../access";
import { createTaskBoardFeature, taskEntity } from "../feature";
import { projectsFeature } from "../minimal-list";

// The boot validator is the net for blocks the type system never sees (JS, generated features).
function featureWithBlock(block: object) {
  return createTaskBoardFeature(block as ListTableOptions);
}

function validateBoot(features: Parameters<typeof validateBootRaw>[0]): void {
  validateBootRaw(withBootValidatorFixture(features));
}

describe("list-table-options recipe", () => {
  test("the full table block boots and reaches the registered screen", () => {
    const feature = createTaskBoardFeature();
    expect(() => validateBoot([feature])).not.toThrow();
    const screen = createRegistry([feature]).getScreen("task-board:screen:task-list");
    expect(screen?.type === "entityList" ? screen.table : undefined).toEqual({
      rememberState: true,
      columnPicker: true,
      density: { default: "comfortable", userChoice: true },
      pinning: true,
      resizing: true,
      export: { xlsx: true, maxRows: 5000 },
      grouping: { field: "status", collapsedWhen: "done", userChoice: true, fields: ["priority"] },
      totals: [{ field: "estimateHours", kind: "sum" }],
    });
  });

  // Raw validator with the options of a scaffolded app: the fixture would fill in what a reader of the guide misses.
  test("the minimal list shown in the guide boots in a scaffolded app", () => {
    expect(() =>
      validateBootRaw([projectsFeature], { requireFieldValueTranslations: true }),
    ).not.toThrow();
  });

  test("the bulk actions resolve to the delete row action and the status form", () => {
    const screen = createRegistry([createTaskBoardFeature()]).getScreen(
      "task-board:screen:task-list",
    );
    expect(screen?.type === "entityList" ? screen.bulkActions : undefined).toEqual([
      {
        id: "delete",
        rowAction: "delete",
        confirm: "task-board:bulk.delete.confirm",
        typeToConfirm: { value: "DELETE" },
      },
      {
        id: "set-status",
        label: "Set status",
        icon: "pencil",
        intent: "neutral",
        screen: "task-set-status",
        idsField: "taskIds",
      },
    ]);
  });

  test("native-shell hints stay on the registered schema: optionIcons, cardTitle, cardTime, intent", () => {
    const feature = createTaskBoardFeature();
    expect(() => validateBoot([feature])).not.toThrow();
    const screen = createRegistry([feature]).getScreen("task-board:screen:task-list");
    if (screen?.type !== "entityList") throw new Error("expected entityList");
    expect(taskEntity.fields["status"]).toMatchObject({
      optionIcons: {
        open: "circle",
        inProgress: "loader",
        blocked: "alert-triangle",
        done: "check",
      },
    });
    const columns = screen.columns.map(normalizeListColumn);
    expect(columns.find((col) => col.field === "title")?.cardTitle).toBe(true);
    expect(columns.find((col) => col.field === "lastUpdate")?.cardTime).toBe(true);
    const deleteAction = screen.rowActions?.find((action) => action.id === "delete");
    expect(deleteAction?.intent).toBe("destructive");
  });

  test("the form bulk action boots and a missing count field is rejected", () => {
    expect(() => validateBoot([createTaskBoardFeature()])).not.toThrow();
    const feature = defineFeature("bulk-form-bad", (r) => {
      r.crud(taskEntity, { write: openAccess, read: openAccess });
      r.screen({
        id: "task-list",
        type: "entityList",
        entity: "task",
        columns: ["title"],
        bulkActions: [{ id: "set", label: "Set", screen: "set-form", idsField: "taskIds" }],
        access: openAccess.access,
      });
      r.screen({
        id: "set-form",
        type: "actionForm",
        dormant: true,
        handler: "bulk-form-bad:write:task:create",
        fields: { taskIds: { type: "text" } },
        layout: { sections: [{ fields: ["taskIds"] }] },
      });
    });
    expect(() => validateBoot([feature])).toThrow(/idsField "taskIds", which is not a list field/);
  });

  test("a preview over an unknown query or an undeclared field is rejected", () => {
    const withPreview = (preview: object) =>
      defineFeature("preview-bad", (r) => {
        r.queryHandler({
          name: "task:p",
          schema: z.object({ status: z.string().optional() }),
          handler: async () => ({ count: 0 }),
          access: openAccess.access,
        });
        r.writeHandler({
          name: "task:noop",
          schema: z.object({ status: z.string() }),
          handler: async () => ({ isSuccess: true as const, data: {} }),
          access: openAccess.access,
        });
        r.screen({
          id: "noop-form",
          type: "actionForm",
          dormant: true,
          handler: "preview-bad:write:task:noop",
          fields: { status: { type: "text" } },
          layout: { sections: [{ fields: ["status"] }] },
          preview: { facts: [{ field: "count", label: "Count" }], ...preview },
        } as never);
      });
    expect(() => validateBoot([withPreview({ query: "preview-bad:query:task:missing" })])).toThrow(
      /Screen "noop-form" \(actionForm\) preview/,
    );
    expect(() =>
      validateBoot([withPreview({ query: "preview-bad:query:task:p", fields: ["owner"] })]),
    ).toThrow(/sends field "owner"/);
  });

  test("the set-status form words its empty status choice and shows the statuses as select columns", () => {
    const feature = createTaskBoardFeature();
    const screen = createRegistry([feature]).getScreen("task-board:screen:task-set-status");
    if (screen?.type !== "actionForm") throw new Error("expected actionForm");
    const section = screen.layout.sections[0];
    const statusSpec =
      section && "fields" in section
        ? section.fields.find((spec) => typeof spec !== "string" && spec.field === "status")
        : undefined;
    expect(statusSpec).toEqual({
      field: "status",
      emptyLabel: "task-board:set-status.status-empty",
    });
    const columns = screen.preview?.list?.columns ?? [];
    for (const field of ["before", "after"]) {
      const column = columns.find((candidate) => candidate.field === field);
      expect(column?.type).toBe("select");
      expect(column?.options?.map((option) => option.value)).toEqual([
        "open",
        "inProgress",
        "blocked",
        "done",
      ]);
    }
  });

  test("the status link form keeps its link prefill and i18n-key fact on the registered screen", () => {
    const feature = createTaskBoardFeature();
    expect(() => validateBoot([feature])).not.toThrow();
    const screen = createRegistry([feature]).getScreen("task-board:screen:task-status-link");
    expect(screen?.type === "actionForm" ? screen.linkPrefillFields : undefined).toEqual([
      "status",
    ]);
    expect(screen?.type === "actionForm" ? screen.successFacts : undefined).toEqual([
      { field: "count", label: "Tasks changed" },
      { field: "statusKey", label: "New status", valueIsI18nKey: true },
    ]);
  });

  test("linkPrefillFields naming an unknown field is rejected", () => {
    const feature = defineFeature("link-prefill-bad", (r) => {
      r.writeHandler({
        name: "task:noop",
        schema: z.object({ status: z.string() }),
        access: openAccess.access,
        handler: async () => ({ isSuccess: true as const, data: {} }),
      });
      r.screen({
        id: "noop-form",
        type: "actionForm",
        dormant: true,
        handler: "link-prefill-bad:write:task:noop",
        linkPrefillFields: ["owner"],
        fields: { status: { type: "text" } },
        layout: { sections: [{ fields: ["status"] }] },
      });
    });
    expect(() => validateBoot([feature])).toThrow(/form\/link-prefill-unknown-field/);
  });

  test("a bulk action that points at a navigate row action is rejected", () => {
    const feature = defineFeature("bulk-on-navigate", (r) => {
      r.crud(taskEntity, { write: openAccess, read: openAccess });
      r.screen({
        id: "task-list",
        type: "entityList",
        entity: "task",
        columns: ["title"],
        rowActions: [{ kind: "navigate", id: "open", label: "Open", screen: "task-list" }],
        bulkActions: [{ id: "open", rowAction: "open" }],
        access: openAccess.access,
      });
    });
    expect(() => validateBoot([feature])).toThrow(
      /bulk action "open" points at rowAction "open" of kind "navigate"/,
    );
  });

  test("a pinned column needs table.pinning", () => {
    expect(() => validateBoot([featureWithBlock({ columnPicker: true, resizing: true })])).toThrow(
      /column "title" is pinned but table\.pinning is not enabled/,
    );
  });

  test("width and minWidth need table.resizing", () => {
    expect(() => validateBoot([featureWithBlock({ columnPicker: true, pinning: true })])).toThrow(
      /column "title" sets width but table\.resizing is not enabled/,
    );
  });

  test("a misspelled table key is rejected with the allowed keys", () => {
    expect(() => validateBoot([featureWithBlock({ rememberStatee: true })])).toThrow(
      /unknown key\(s\) "rememberStatee"\. Allowed keys: rememberState, columnPicker, density, pinning, resizing, export/,
    );
  });

  // A hidden column that backs a facet needs no picker (the facet is its UI), so the recipe's
  // own hidden estimateHours column does not trip the rule; a plain hidden column does.
  test("a hidden column without a facet needs the column picker", () => {
    const feature = defineFeature("task-board", (r) => {
      r.crud(taskEntity, { write: openAccess, read: openAccess });
      r.screen({
        id: "task-list",
        type: "entityList",
        entity: "task",
        columns: ["title", { field: "assignee", hidden: true }],
        table: { rememberState: true },
      });
    });
    expect(() => validateBoot([feature])).toThrow(
      /column "assignee" is hidden but table\.columnPicker is not enabled/,
    );
  });

  test("a density outside the union is rejected", () => {
    expect(() =>
      validateBoot([featureWithBlock({ columnPicker: true, density: { default: "tight" } })]),
    ).toThrow(/table\.density\.default is "tight"/);
  });

  test("an export row limit above the hard cap is rejected", () => {
    expect(() =>
      validateBoot([
        featureWithBlock({ columnPicker: true, export: { xlsx: true, maxRows: 100001 } }),
      ]),
    ).toThrow(/table\.export\.maxRows is 100001 .* at most 100000/);
  });
});

describe("list-table-options disabled reason, type to confirm and trash", () => {
  function deleteAction() {
    const screen = createRegistry([createTaskBoardFeature()]).getScreen(
      "task-board:screen:task-list",
    );
    const actions = screen?.type === "entityList" ? (screen.rowActions ?? []) : [];
    return { screen, action: actions.find((candidate) => candidate.id === "delete") };
  }

  test("the delete action carries its disabled condition, reason and typed confirmation", () => {
    expect(deleteAction().action).toMatchObject({
      disabled: { field: "status", eq: "blocked" },
      disabledReason: "Resolve the blocker before deleting this task",
      typeToConfirm: { field: "title" },
    });
  });

  test("the list shows the new row action and column options", () => {
    const { screen, action } = deleteAction();
    expect(action).toMatchObject({
      confirmTitle: { key: "task-board:action:delete-title", params: { title: "title" } },
    });
    if (screen?.type !== "entityList") throw new Error("expected entityList");
    expect(screen.rowActions?.find((candidate) => candidate.id === "open")).toMatchObject({
      rowClick: true,
      inMenu: false,
    });
    expect(screen.columns).toContainEqual(
      expect.objectContaining({ field: "estimateHours", concealed: true }),
    );
  });

  test("the list declares the trash view on its softDelete entity", () => {
    const { screen } = deleteAction();
    expect(screen?.type === "entityList" ? screen.trash : undefined).toEqual({});
    expect(taskEntity.softDelete).toBe(true);
  });

  test("disabledReason without disabled is rejected", () => {
    const feature = defineFeature("reason-bad", (r) => {
      r.crud(taskEntity, { write: openAccess, read: openAccess });
      r.screen({
        id: "task-list",
        type: "entityList",
        entity: "task",
        columns: ["title"],
        rowActions: [
          {
            kind: "writeHandler",
            id: "delete",
            label: "Delete",
            handler: "reason-bad:write:task:delete",
            disabledReason: "Why",
          },
        ],
        access: openAccess.access,
      });
    });
    expect(() => validateBoot([feature])).toThrow(/disabledReason/);
  });

  test("typeToConfirm without confirm is rejected", () => {
    const feature = defineFeature("confirm-bad", (r) => {
      r.crud(taskEntity, { write: openAccess, read: openAccess });
      r.screen({
        id: "task-list",
        type: "entityList",
        entity: "task",
        columns: ["title"],
        rowActions: [
          {
            kind: "writeHandler",
            id: "delete",
            label: "Delete",
            handler: "confirm-bad:write:task:delete",
            typeToConfirm: { field: "title" },
          },
        ],
        access: openAccess.access,
      });
    });
    expect(() => validateBoot([feature])).toThrow(/typeToConfirm/);
  });
});

describe("list-table-options month column", () => {
  // The renderer derives `{ format: "month" }` for this column from the field format.
  test("the planned month is a month-format text field listed without its own renderer", () => {
    expect(taskEntity.fields.plannedMonth.format).toBe("month");
    const screen = createRegistry([createTaskBoardFeature()]).getScreen(
      "task-board:screen:task-list",
    );
    const columns = screen?.type === "entityList" ? screen.columns : [];
    expect(columns).toContainEqual({ field: "plannedMonth", hidden: true, hideOnNarrow: true });
  });
});

describe("list-table-options strict status form", () => {
  test("the form with type-to-confirm, locked preview and three-column list boots", () => {
    const feature = createTaskBoardFeature();
    expect(() => validateBoot([feature])).not.toThrow();
    const screen = createRegistry([feature]).getScreen("task-board:screen:task-set-status-strict");
    expect(screen?.type === "actionForm" ? screen.typeToConfirm : undefined).toBe("CONFIRM");
    expect(screen?.type === "actionForm" ? screen.preview?.display : undefined).toBe("list");
    expect(screen?.type === "actionForm" ? screen.preview?.list?.columns.length : undefined).toBe(
      3,
    );
  });
});

describe("list notice, link filter and file field", () => {
  test("the workload notice links to the list with the status filter set", () => {
    const feature = createTaskBoardFeature();
    expect(() => validateBoot([feature])).not.toThrow();
    const screen = createRegistry([feature]).getScreen("task-board:screen:task-workload");
    expect(screen?.type === "projectionList" ? screen.notice : undefined).toEqual({
      text: "task-board:workload.notice",
      tone: "warn",
      link: {
        label: "task-board:workload.notice-link",
        screen: "task-list",
        params: { status: "blocked" },
      },
    });
  });

  test("the import form declares the file field and its handler is registered", () => {
    const feature = createTaskBoardFeature();
    const screen = createRegistry([feature]).getScreen("task-board:screen:task-import");
    if (screen?.type !== "actionForm") throw new Error("expected actionForm");
    expect(screen.fields["csv"]).toMatchObject({ fileInput: { accept: ["csv", "text/csv"] } });
    expect(screen.handler).toBe("task-board:write:task:import");
  });
});
