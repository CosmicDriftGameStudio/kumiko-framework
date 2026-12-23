import { describe, expect, test } from "bun:test";
import type { RowAction, ScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { resolveDetailBreadcrumb } from "../shell-breadcrumb.ts";

const t = (key: string): string => key;

const viewAction = (screen: string, id = "view"): RowAction => ({
  kind: "navigate",
  id,
  label: "kumiko.actions.view",
  screen,
  entityId: "id",
});

function entityList(
  id: string,
  entity: string,
  column: string,
  rowActions: RowAction[] = [],
): ScreenDefinition {
  return { id, type: "entityList", entity, columns: [column], rowActions };
}

function entityEdit(
  id: string,
  entity: string,
  field: string,
  listScreenId?: string,
): ScreenDefinition {
  const layout = { sections: [{ fields: [field] }] };
  return { id, type: "entityEdit", entity, layout, ...(listScreenId && { listScreenId }) };
}

function approveForm(listScreenId?: string): ScreenDefinition {
  return {
    id: "invoice-approve",
    type: "actionForm",
    handler: "billing:write:invoice:approve",
    ...(listScreenId && { listScreenId }),
    fields: { notes: { type: "text" } },
    layout: { sections: [{ fields: ["notes"] }] },
  };
}

function custom(id: string, component: string, listScreenId?: string): ScreenDefinition {
  const renderer = { react: { __component: component } };
  return { id, type: "custom", renderer, ...(listScreenId && { listScreenId }) };
}

function projectionPair(
  list: { id: string; query: string; column: string },
  detail: { id: string; query: string; listScreenId: string },
): ScreenDefinition[] {
  return [
    { id: list.id, type: "projectionList", query: list.query, columns: [list.column] },
    {
      id: detail.id,
      type: "projectionDetail",
      query: detail.query,
      listScreenId: detail.listScreenId,
      layout: { sections: [{ fields: [list.column] }] },
    },
  ];
}

describe("resolveDetailBreadcrumb — create mode", () => {
  const screens = [
    entityList("page-list", "page", "slug"),
    entityEdit("page-edit", "page", "slug"),
  ];
  const translated: Record<string, string> = {
    "screen:page-list.title": "Pages",
    "screen:page-edit.title": "Edit page",
    "screen:page-edit.createTitle": "New page",
  };
  const tWithCreate = (key: string): string => translated[key] ?? key;

  test("creating names the screen by its createTitle", () => {
    expect(resolveDetailBreadcrumb(screens, "page-edit", tWithCreate, { creating: true })).toEqual([
      { label: "Pages", screenId: "page-list" },
      { label: "New page" },
    ]);
  });

  test("without a translated createTitle the screen title stays", () => {
    expect(resolveDetailBreadcrumb(screens, "page-edit", t, { creating: true })).toEqual([
      { label: "screen:page-list.title", screenId: "page-list" },
      { label: "screen:page-edit.title" },
    ]);
  });

  test("an existing record keeps the edit title", () => {
    expect(resolveDetailBreadcrumb(screens, "page-edit", tWithCreate)?.at(-1)).toEqual({
      label: "Edit page",
    });
  });
});

describe("resolveDetailBreadcrumb", () => {
  // projectionDetail has no entity for `listFromEntity` to pair against, so
  // listScreenId is its only back-navigation source (as for `custom`): RenderEdit
  // never wires Cancel for it and there is no entityList rowAction either.
  test.each<[string, ScreenDefinition[], string, string]>([
    [
      "entityEdit pairs with entityList on same entity",
      [entityList("user-list", "user", "email"), entityEdit("user-edit", "user", "email")],
      "user-edit",
      "user-list",
    ],
    [
      "custom detail uses listScreenId",
      [
        custom("sysadmin-users", "SysadminUsersScreen"),
        custom("sysadmin-user-detail", "SysadminUserDetailScreen", "sysadmin-users"),
      ],
      "sysadmin-user-detail",
      "sysadmin-users",
    ],
    [
      "projectionDetail uses listScreenId",
      projectionPair(
        { id: "session-list", query: "sessions:query:user-session:list", column: "userId" },
        {
          id: "session-detail",
          query: "sessions:query:user-session:detail",
          listScreenId: "session-list",
        },
      ),
      "session-detail",
      "session-list",
    ],
    [
      "projectionDetail with a qualified listScreenId of another feature",
      projectionPair(
        { id: "apps:screen:app-list", query: "apps:query:app:list", column: "name" },
        {
          id: "studio:screen:app-detail",
          query: "studio:query:app:detail",
          listScreenId: "apps:screen:app-list",
        },
      ),
      "app-detail",
      "app-list",
    ],
  ])("%s: parent crumb, then the screen", (_name, screens, screenId, parent) => {
    expect(resolveDetailBreadcrumb(screens, screenId, t)).toEqual([
      { label: `screen:${parent}.title`, screenId: parent },
      { label: `screen:${screenId}.title` },
    ]);
  });

  test("unknown screen returns undefined", () => {
    expect(resolveDetailBreadcrumb([], "missing", t)).toBeUndefined();
  });

  // An explicit `listScreenId` must win over the rowAction/entity heuristics, not
  // just supplement them. An actionForm without it (the common case, the field is
  // optional) must keep resolving via the rowAction heuristic.
  test.each<[string, ScreenDefinition[], string, string]>([
    [
      "entityList navigate rowAction links to detail screen",
      [
        entityList("export-job-list", "export-job", "status", [viewAction("export-job-detail")]),
        entityEdit("export-job-detail", "export-job", "status"),
      ],
      "export-job-detail",
      "export-job-list",
    ],
    [
      "explicit listScreenId on entityEdit wins over the rowAction heuristic",
      [
        entityList("user-list", "user", "email", [viewAction("user-edit")]),
        entityList("user-archive", "user", "email"),
        entityEdit("user-edit", "user", "email", "user-archive"),
      ],
      "user-edit",
      "user-archive",
    ],
    [
      "actionForm without listScreenId resolves via the rowAction heuristic",
      [
        entityList("invoice-list", "invoice", "status", [viewAction("invoice-approve", "approve")]),
        approveForm(),
      ],
      "invoice-approve",
      "invoice-list",
    ],
    [
      "explicit listScreenId on actionForm wins over the rowAction heuristic",
      [
        entityList("invoice-list", "invoice", "status", [viewAction("invoice-approve", "approve")]),
        entityList("invoice-archive", "invoice", "status"),
        approveForm("invoice-archive"),
      ],
      "invoice-approve",
      "invoice-archive",
    ],
  ])("%s", (_name, screens, screenId, parent) => {
    expect(resolveDetailBreadcrumb(screens, screenId, t)?.[0]?.screenId).toBe(parent);
  });
});
