import { describe, expect, test } from "bun:test";
// Types from the public barrel, not from ../types: apps that split screens out of feature.ts
// need every member of the ScreenDefinition union there. `bun run typecheck` fails when one
// is missing or no longer carries `nav` and `detailFor`.
import type {
  ActionFormScreenDefinition,
  ConfigEditScreenDefinition,
  EntityEditScreenDefinition,
  EntityListScreenDefinition,
  ProjectionDetailScreenDefinition,
  ProjectionListScreenDefinition,
  UnitKey,
} from "@cosmicdrift/kumiko-framework/engine";
import type {
  CustomScreenDefinition,
  DashboardScreenDefinition,
  DashboardStatPanel,
  EditLayout,
  RowAction,
  RowFieldExtractor,
  ScreenNavSugar,
} from "@cosmicdrift/kumiko-types/screen";
import {
  requiredKeysFromFeature,
  requiredKeysFromNav,
  requiredKeysFromScreen,
  requiredKeysFromWorkspace,
} from "../../i18n/required-surface-keys.ts";
import { defineFeature } from "../define-feature.ts";
import { i18nKey } from "../i18n-key.ts";

type Screen = Parameters<typeof requiredKeysFromScreen>[1];
type Sections = EditLayout["sections"];

const unitKey: UnitKey = "km";
const rowFields = { pick: ["id", "version"] } satisfies RowFieldExtractor;
void unitKey;
void rowFields;

const nav: ScreenNavSugar = { label: "ps:nav.not-a-screen-key", order: 1 };

const list = (rest: Partial<EntityListScreenDefinition> = {}): EntityListScreenDefinition => ({
  id: "list",
  type: "entityList",
  entity: "component",
  columns: ["name"],
  nav,
  detailFor: "component",
  ...rest,
});
const edit = (
  sections: Sections,
  rest: Partial<EntityEditScreenDefinition> = {},
): EntityEditScreenDefinition => ({
  id: "edit",
  type: "entityEdit",
  entity: "component",
  layout: { sections },
  nav,
  detailFor: "component",
  ...rest,
});
const configEdit = (
  sections: Sections,
  fieldLabels?: Record<string, string>,
): ConfigEditScreenDefinition => ({
  id: "settings",
  type: "configEdit",
  scope: "tenant",
  configKeys: { days: "ps:config:retentionDays", mode: "ps:config:mode" },
  fields: { days: { type: "number" }, mode: { type: "text" } },
  fieldLabels,
  layout: { sections },
  nav,
  detailFor: "component",
});
const actionForm = (
  sections: Sections,
  rest: Partial<ActionFormScreenDefinition> = {},
): ActionFormScreenDefinition => ({
  id: "form",
  type: "actionForm",
  handler: "ps:write:incident:open",
  fields: { title: { type: "text" }, note: { type: "text" } },
  layout: { sections },
  nav,
  detailFor: "component",
  ...rest,
});
const detail = (
  sections: Sections,
  rest: Partial<ProjectionDetailScreenDefinition> = {},
): ProjectionDetailScreenDefinition => ({
  id: "detail",
  type: "projectionDetail",
  query: "ps:query:incident:detail",
  layout: { sections },
  nav,
  detailFor: "component",
  ...rest,
});
const projectionList: ProjectionListScreenDefinition = {
  id: "jobs",
  type: "projectionList",
  query: "ps:query:jobs",
  columns: [{ field: "status", label: "ps:column.status" }],
  nav,
  detailFor: "component",
};
const statPanel: DashboardStatPanel = {
  kind: "stat",
  id: "open-incidents",
  label: "ps:panel.open",
  query: "ps:query:open-count",
  valueField: "count",
};
const dashboard: DashboardScreenDefinition = { id: "ops", type: "dashboard", panels: [statPanel] };
const custom: CustomScreenDefinition = {
  id: "custom",
  type: "custom",
  renderer: { react: {} },
  nav,
  detailFor: "component",
};
const secretMint: Screen = {
  id: "mint",
  type: "secretMint",
  handler: "ps:write:token:mint",
  fields: { label: { type: "text" } },
  layout: { sections: [{ groups: [{ title: "ps:group.mint", fields: ["label"] }] }] },
  reveal: { fields: [{ field: "token", label: "ps:reveal.token" }] },
  confirm: {
    handler: "ps:write:token:confirm",
    fields: { ack: { type: "boolean" } },
    layout: { sections: [{ groups: [{ title: "ps:group.confirm", fields: ["ack"] }] }] },
  },
};
const byField = (prefix: string) => ({
  byField: "title",
  keys: { domain: `ps:${prefix}.domain`, egress: `ps:${prefix}.egress` },
  otherwise: `ps:${prefix}.other`,
});
const byFieldKeys = (prefix: string) =>
  ["domain", "egress", "other"].map((branch) => `ps:${prefix}.${branch}`);
const openAction = (label: string): RowAction[] => [
  { id: "open", label, handler: "ps:write:open" },
];
const confirmed = (name: string) => ({
  id: `${name}-all`,
  label: `ps:${name}`,
  handler: `ps:write:${name}`,
  confirm: `ps:${name}.confirm`,
  confirmLabel: `ps:${name}.button`,
});
const confirmedKeys = (name: string) => [`ps:${name}`, `ps:${name}.confirm`, `ps:${name}.button`];
const relabelled = { fieldLabels: { name: "ps:override.name" } };

// Field labels follow `<feature>:entity:<entity>:field:<field>`; an override replaces the key.
const NAME = "ps:entity:component:field:name";
const STATUS = "ps:entity:component:field:status";
const DAYS = "ps:entity:__config-edit__:field:days";
const MODE = "ps:entity:__config-edit__:field:mode";
const TITLE = "ps:entity:__action-form__:field:title";
const NOTE = "ps:entity:__action-form__:field:note";

describe("requiredKeysFromScreen", () => {
  // Every screen needs its title first; a row lists the keys after it.
  const titleOf = ({ id }: Screen) => `screen:${id}.title`;

  test.each<[string, Screen, string[]]>([
    ["list columns", list({ columns: ["name", { field: "status" }] }), [NAME, STATUS]],
    [
      "list actions with their confirm texts",
      list({
        rowActions: [{ ...confirmed("delete"), style: "danger" }],
        toolbarActions: [{ ...confirmed("sync"), kind: "writeHandler" }],
      }),
      [NAME, ...confirmedKeys("delete"), ...confirmedKeys("sync")],
    ],
    ["projection list columns", projectionList, ["ps:column.status"]],
    ["dashboard panels", dashboard, ["ps:panel.open"]],
    ["a custom screen, title only", custom, []],
    [
      "edit sections, override and submit label",
      edit([{ title: "ps:section.basics", fields: ["name", "status"] }], {
        ...relabelled,
        submitLabel: "ps:save",
      }),
      ["ps:save", "ps:section.basics", "ps:override.name", STATUS],
    ],
    [
      "edit groups",
      edit(
        [
          {
            title: "ps:section.basics",
            groups: [
              { title: "ps:group.identity", fields: ["name"] },
              { title: "ps:group.state", fields: [{ field: "status" }] },
            ],
          },
        ],
        relabelled,
      ),
      ["ps:section.basics", "ps:group.identity", "ps:group.state", "ps:override.name", STATUS],
    ],
    [
      "a section with fields and groups",
      edit([{ fields: ["name"], groups: [{ title: "ps:group.state", fields: ["status"] }] }]),
      ["ps:group.state", NAME, STATUS],
    ],
    [
      "an extension section, title only",
      edit([{ kind: "extension", title: "ps:section.custom", component: { react: {} } }]),
      ["ps:section.custom"],
    ],
    ["config fields", configEdit([{ fields: ["days"] }]), [DAYS, MODE]],
    [
      "config groups and override",
      configEdit([{ groups: [{ title: "ps:group.retention", fields: ["days", "mode"] }] }], {
        days: "ps:override.days",
      }),
      ["ps:override.days", MODE, "ps:group.retention"],
    ],
    ["action form fields", actionForm([{ fields: ["title"] }]), [TITLE, NOTE]],
    [
      "action form groups and override",
      actionForm([{ groups: [{ title: "ps:group.body", fields: ["title", "note"] }] }], {
        fieldLabels: { title: "ps:override.title" },
      }),
      ["ps:override.title", NOTE, "ps:group.body"],
    ],
    [
      "action form texts by field value, with every branch",
      actionForm([{ fields: ["title", "note"] }], {
        fieldLabels: { note: byField("label") },
        fieldDescriptions: { note: byField("hint") },
      }),
      [...byFieldKeys("hint"), TITLE, ...byFieldKeys("label")],
    ],
    [
      "secretMint groups in the mint and the confirm step",
      secretMint,
      [
        "ps:entity:__action-form__:field:label",
        "ps:group.mint",
        "ps:reveal.token",
        "ps:entity:__action-form__:field:ack",
        "ps:group.confirm",
      ],
    ],
    [
      "detail groups, override and metric",
      detail([{ groups: [{ title: "ps:group.facts", fields: ["severity", "openedAt"] }] }], {
        fieldLabels: { severity: "ps:override.severity" },
        metrics: [{ field: "openedAt", label: "ps:metric.openedAt" }],
      }),
      [
        "ps:metric.openedAt",
        "ps:group.facts",
        "ps:override.severity",
        "ps:entity:__projection-detail__:field:openedAt",
      ],
    ],
    [
      "a detail write form with its own field namespace",
      detail([
        {
          kind: "writeForm",
          title: "ps:section.comment",
          handler: "ps:write:comment",
          fieldDefs: { body: { type: "text" } },
          fields: ["body"],
        },
      ]),
      ["ps:section.comment", "ps:entity:__write-form-section__:field:body"],
    ],
  ])("%s", (_case, screen, keys) => {
    expect(requiredKeysFromScreen("ps", screen)).toEqual([titleOf(screen), ...keys]);
  });

  // Only a colon marks a key by itself. A dotted text may be literal display text, so it counts
  // with treatDotFormAsKey (the settings hub) or an explicit i18nKey() mark.
  test.each<[string, Screen, string[], string[]]>([
    [
      "section title and override",
      configEdit([{ title: "ps.settings", fields: ["days"] }], { days: "ps.api-key" }),
      [MODE],
      ["ps.api-key", MODE, "ps.settings"],
    ],
    [
      "colon keys",
      configEdit([{ title: "ps:settings", fields: ["days"] }], { days: "ps:api-key" }),
      ["ps:api-key", MODE, "ps:settings"],
      ["ps:api-key", MODE, "ps:settings"],
    ],
    [
      "group title",
      configEdit([{ groups: [{ title: "ps.group", fields: ["days"] }] }]),
      [DAYS, MODE],
      [DAYS, MODE, "ps.group"],
    ],
    ["action label", list({ rowActions: openAction("actions.open") }), [NAME], [NAME]],
    [
      "marked action label",
      list({ rowActions: openAction(i18nKey("fw2313.col.alpha")) }),
      [NAME, "fw2313.col.alpha"],
      [NAME, "fw2313.col.alpha"],
    ],
  ])("dotted keys: %s", (_case, screen, byDefault, treatedAsKey) => {
    const title = titleOf(screen);
    expect(requiredKeysFromScreen("ps", screen)).toEqual([title, ...byDefault]);
    const hubKeys = requiredKeysFromScreen("ps", screen, { treatDotFormAsKey: true });
    expect(hubKeys).toEqual([title, ...treatedAsKey]);
  });
});

describe("keys of navs, workspaces and content collections", () => {
  test.each([
    ["ps:nav.catalog", ["ps:nav.catalog"], ["ps:nav.catalog"]],
    ["billing.settings", [], ["billing.settings"]],
    [i18nKey("fw2313.nav.beta"), ["fw2313.nav.beta"], ["fw2313.nav.beta"]],
  ])("nav label %s", (label, byDefault, treatedAsKey) => {
    const entry = { id: "x", label };
    expect(requiredKeysFromNav(entry)).toEqual(byDefault);
    expect(requiredKeysFromNav(entry, { treatDotFormAsKey: true })).toEqual(treatedAsKey);
  });

  test("workspace label", () => {
    const workspace = { id: "x", label: "ps:workspace.x" };
    expect(requiredKeysFromWorkspace(workspace)).toEqual(["ps:workspace.x"]);
  });

  test("nav label and entry label of a content collection", () => {
    const feature = defineFeature("ps", (r) => {
      const nav = { label: "ps:nav.snippets", entryLabel: "ps:nav.snippet" };
      r.contentCollection({ id: "snippets", kind: "text-block", nav });
    });
    expect(requiredKeysFromFeature(feature)).toEqual(
      expect.arrayContaining(["ps:nav.snippets", "ps:nav.snippet"]),
    );
  });
});
