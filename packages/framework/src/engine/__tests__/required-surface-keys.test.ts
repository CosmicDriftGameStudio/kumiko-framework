import { describe, expect, test } from "bun:test";
import type {
  ConfigEditScreenDefinition,
  EditLayout,
  EntityEditScreenDefinition,
  EntityListScreenDefinition,
  ProjectionDetailScreenDefinition,
  RowAction,
} from "@cosmicdrift/kumiko-types/screen";
import {
  ACTION_FORM_ENTITY,
  CONFIG_EDIT_ENTITY,
  fieldLabelKey,
  PROJECTION_DETAIL_ENTITY,
  requiredKeysFromFeature,
  requiredKeysFromNav,
  requiredKeysFromScreen,
  requiredKeysFromWorkspace,
  screenTitleKey,
  WRITE_FORM_SECTION_ENTITY,
} from "../../i18n/required-surface-keys.ts";
import { defineFeature } from "../define-feature.ts";
import { i18nKey } from "../i18n-key.ts";

type Screen = Parameters<typeof requiredKeysFromScreen>[1];
type Case = {
  readonly name: string;
  readonly screen: Screen;
  readonly required?: string[];
  readonly notRequired?: string[];
  readonly dotForm?: true;
};

const label = (entity: string, field: string) => fieldLabelKey("publicstatus", entity, field);
const component = (field: string) => label("component", field);
const actionField = (field: string) => label(ACTION_FORM_ENTITY, field);

const list = (extra: Partial<EntityListScreenDefinition> = {}): EntityListScreenDefinition => ({
  id: "component-list",
  type: "entityList",
  entity: "component",
  columns: ["name"],
  ...extra,
});
const edit = (
  sections: EditLayout["sections"],
  extra: Partial<EntityEditScreenDefinition> = {},
): EntityEditScreenDefinition => ({
  id: "component-edit",
  type: "entityEdit",
  entity: "component",
  layout: { sections },
  ...extra,
});
const configEdit = (
  extra: Partial<ConfigEditScreenDefinition> = {},
): ConfigEditScreenDefinition => ({
  id: "settings-retention",
  type: "configEdit",
  scope: "tenant",
  configKeys: { days: "publicstatus:config:retentionDays" },
  fields: { days: { type: "number" } },
  layout: { sections: [{ fields: ["days"] }] },
  ...extra,
});
const actionForm = (
  fields: Record<string, { type: "text" | "date" }>,
  sections: EditLayout["sections"],
  fieldLabels?: Record<string, string>,
): Screen => ({
  id: "incident-form",
  type: "actionForm",
  handler: "publicstatus:write:incident:open",
  fields,
  fieldLabels,
  layout: { sections },
});
const detail = (
  sections: EditLayout["sections"],
  extra: Partial<ProjectionDetailScreenDefinition> = {},
): ProjectionDetailScreenDefinition => ({
  id: "incident-detail",
  type: "projectionDetail",
  query: "publicstatus:query:incident:detail",
  layout: { sections },
  ...extra,
});

function expectKeys(keys: readonly string[], required: string[], notRequired: string[] = []) {
  expect(keys).toEqual(expect.arrayContaining(required));
  expect(keys.filter((key) => notRequired.includes(key))).toEqual([]);
}

const dotConfig: Partial<ConfigEditScreenDefinition> = {
  fieldLabels: { days: "billing.api-key" },
  layout: { sections: [{ title: "billing.settings", fields: ["days"] }] },
};
const groupedDot = configEdit({
  layout: { sections: [{ groups: [{ title: "publicstatus.group.retention", fields: ["days"] }] }] },
});
const openAction = (text: string): RowAction[] => [
  { id: "open", label: text, handler: "fw2313:write:widget:open" },
];

const cases: Case[] = [
  {
    name: "entityList: screen title + column field labels",
    screen: list({ columns: ["name", { field: "status" }] }),
    required: [screenTitleKey("component-list"), component("name"), component("status")],
  },
  {
    name: "actionForm uses the ACTION_FORM_ENTITY namespace",
    screen: actionForm({ title: { type: "text" } }, [{ fields: ["title"] }]),
    required: [actionField("title")],
  },
  {
    name: "actionForm honors a fieldLabels override, else ACTION_FORM_ENTITY",
    screen: actionForm(
      { dueAt: { type: "date" }, note: { type: "text" } },
      [{ fields: ["dueAt", "note"] }],
      { dueAt: "publicstatus:override.dueAt" },
    ),
    required: ["publicstatus:override.dueAt", actionField("note")],
    notRequired: [actionField("dueAt")],
  },
  {
    name: "entityEdit: submitLabel, section titles, field labels (override wins)",
    screen: edit([{ title: "publicstatus:section.basics", fields: ["name", "status"] }], {
      submitLabel: "publicstatus:actions.saveComponent",
      fieldLabels: { name: "publicstatus:override.name" },
    }),
    required: [
      "publicstatus:actions.saveComponent",
      "publicstatus:section.basics",
      "publicstatus:override.name",
      component("status"),
    ],
    notRequired: [component("name")],
  },
  {
    name: "configEdit uses the CONFIG_EDIT_ENTITY namespace, honors fieldLabels override",
    screen: configEdit({ fieldLabels: { days: "publicstatus:override.retentionDays" } }),
    required: ["publicstatus:override.retentionDays"],
    notRequired: [label(CONFIG_EDIT_ENTITY, "days")],
  },
  {
    name: "configEdit without override falls back to the CONFIG_EDIT_ENTITY convention",
    screen: configEdit(),
    required: [label(CONFIG_EDIT_ENTITY, "days")],
  },
  {
    name: "entityList rowActions/toolbarActions: label + confirm + confirmLabel",
    screen: list({
      rowActions: [
        {
          id: "delete",
          label: "publicstatus:actions.delete",
          handler: "publicstatus:write:component:delete",
          confirm: "publicstatus:confirm.deleteComponent",
          confirmLabel: "publicstatus:confirm.deleteComponentButton",
          style: "danger",
        },
      ],
      toolbarActions: [
        {
          kind: "writeHandler",
          id: "sync-all",
          label: "publicstatus:actions.syncAll",
          handler: "publicstatus:write:component:syncAll",
          confirm: "publicstatus:confirm.syncAll",
          confirmLabel: "publicstatus:confirm.syncAllButton",
        },
      ],
    }),
    required: [
      "publicstatus:actions.delete",
      "publicstatus:confirm.deleteComponent",
      "publicstatus:confirm.deleteComponentButton",
      "publicstatus:actions.syncAll",
      "publicstatus:confirm.syncAll",
      "publicstatus:confirm.syncAllButton",
    ],
  },
  // isI18nKey is colon-only: dot-form keys like the Settings-Hub's `${feature}.settings`
  // count only with treatDotFormAsKey or an explicit i18nKey() mark.
  {
    name: "dot-form section title + fieldLabels override are dropped by default",
    screen: configEdit(dotConfig),
    notRequired: ["billing.settings", "billing.api-key"],
  },
  {
    name: "treatDotFormAsKey surfaces dot-form section title + fieldLabels override",
    screen: configEdit(dotConfig),
    dotForm: true,
    required: ["billing.settings", "billing.api-key"],
  },
  {
    name: "colon-form keys stay required with treatDotFormAsKey",
    screen: configEdit({
      fieldLabels: { days: "billing:override.apiKey" },
      layout: { sections: [{ title: "billing:section.basics", fields: ["days"] }] },
    }),
    dotForm: true,
    required: ["billing:override.apiKey", "billing:section.basics"],
  },
  {
    name: "unmarked dot-form label is not required (it may be literal display text)",
    screen: list({ rowActions: openAction("actions.open") }),
    notRequired: ["actions.open"],
  },
  {
    name: "i18nKey()-marked dot-form label is required",
    screen: list({ rowActions: openAction(i18nKey("fw2313.optin.col.alpha")) }),
    required: ["fw2313.optin.col.alpha"],
  },
  {
    name: "entityEdit groups: group fields and titles, override honored",
    screen: edit(
      [
        {
          title: "publicstatus:section.basics",
          groups: [
            { title: "publicstatus:group.identity", fields: ["name"] },
            { title: "publicstatus:group.state", fields: [{ field: "status" }] },
          ],
        },
      ],
      { fieldLabels: { name: "publicstatus:override.name" } },
    ),
    required: [
      "publicstatus:section.basics",
      "publicstatus:group.identity",
      "publicstatus:group.state",
      "publicstatus:override.name",
      component("status"),
    ],
    notRequired: [component("name")],
  },
  {
    name: "a section with fields AND groups yields the union of both",
    screen: edit([
      { fields: ["name"], groups: [{ title: "publicstatus:group.state", fields: ["status"] }] },
    ]),
    required: [component("name"), component("status")],
  },
  {
    name: "actionForm groups: group fields and titles",
    screen: actionForm(
      { title: { type: "text" }, note: { type: "text" } },
      [{ groups: [{ title: "publicstatus:group.body", fields: ["title", "note"] }] }],
      { title: "publicstatus:override.title" },
    ),
    required: ["publicstatus:group.body", "publicstatus:override.title", actionField("note")],
  },
  {
    name: "secretMint groups in mint and confirm layout",
    screen: {
      id: "token-mint",
      type: "secretMint",
      handler: "publicstatus:write:token:mint",
      fields: { label: { type: "text" } },
      layout: {
        sections: [{ groups: [{ title: "publicstatus:group.mint", fields: ["label"] }] }],
      },
      reveal: { fields: [{ field: "token", label: "publicstatus:reveal.token" }] },
      confirm: {
        handler: "publicstatus:write:token:confirm",
        fields: { ack: { type: "boolean" } },
        layout: {
          sections: [{ groups: [{ title: "publicstatus:group.confirm", fields: ["ack"] }] }],
        },
      },
    },
    required: [
      "publicstatus:group.mint",
      actionField("label"),
      "publicstatus:group.confirm",
      actionField("ack"),
    ],
  },
  {
    name: "configEdit groups: group fields and titles, override honored",
    screen: configEdit({
      configKeys: { days: "publicstatus:config:retentionDays", mode: "publicstatus:config:mode" },
      fieldLabels: { days: "publicstatus:override.retentionDays" },
      fields: { days: { type: "number" }, mode: { type: "text" } },
      layout: {
        sections: [
          { groups: [{ title: "publicstatus:group.retention", fields: ["days", "mode"] }] },
        ],
      },
    }),
    required: [
      "publicstatus:group.retention",
      "publicstatus:override.retentionDays",
      label(CONFIG_EDIT_ENTITY, "mode"),
    ],
  },
  {
    name: "dot-form group title is dropped by default, like section titles",
    screen: groupedDot,
    notRequired: ["publicstatus.group.retention"],
  },
  {
    name: "treatDotFormAsKey surfaces a dot-form group title",
    screen: groupedDot,
    dotForm: true,
    required: ["publicstatus.group.retention"],
  },
  {
    name: "projectionDetail groups: group fields and titles, override honored",
    screen: detail(
      [{ groups: [{ title: "publicstatus:group.facts", fields: ["severity", "openedAt"] }] }],
      { fieldLabels: { severity: "publicstatus:override.severity" } },
    ),
    required: [
      "publicstatus:group.facts",
      "publicstatus:override.severity",
      label(PROJECTION_DETAIL_ENTITY, "openedAt"),
    ],
  },
  {
    name: "projectionDetail metric labels are required",
    screen: detail([], {
      metrics: [{ field: "openedAt", label: "publicstatus:metric.openedAt" }],
    }),
    required: ["publicstatus:metric.openedAt"],
  },
  {
    name: "projectionDetail writeForm sections keep the WRITE_FORM_SECTION_ENTITY namespace",
    screen: detail([
      {
        kind: "writeForm",
        title: "publicstatus:section.comment",
        handler: "publicstatus:write:incident:comment",
        fieldDefs: { body: { type: "text" } },
        fields: ["body"],
      },
    ]),
    required: [label(WRITE_FORM_SECTION_ENTITY, "body")],
  },
];

describe("requiredKeysFromScreen", () => {
  test.each(cases)("$name", ({ screen, required = [], notRequired, dotForm }) => {
    const options = { treatDotFormAsKey: dotForm };
    expectKeys(requiredKeysFromScreen("publicstatus", screen, options), required, notRequired);
  });

  test("entityEdit extension section pushes only the section title (no field labels)", () => {
    const screen = edit([
      { kind: "extension", title: "publicstatus:section.customFields", component: { react: {} } },
    ]);
    expect(requiredKeysFromScreen("publicstatus", screen)).toEqual([
      screenTitleKey("component-edit"),
      "publicstatus:section.customFields",
    ]);
  });

  test("custom screen emits only the screen title — no field surface to validate", () => {
    const screen: Screen = { id: "dashboard", type: "custom", renderer: { react: {} } };
    expect(requiredKeysFromScreen("publicstatus", screen)).toEqual([screenTitleKey("dashboard")]);
  });

  test("actionForm byField fieldLabels/fieldDescriptions require every key plus otherwise", () => {
    const ref = (prefix: string) => ({
      byField: "kind",
      keys: { domain: `shop:${prefix}.domain`, egress: `shop:${prefix}.egress` },
      otherwise: `shop:${prefix}.other`,
    });
    const keys = requiredKeysFromScreen("shop", {
      id: "set-host",
      type: "actionForm",
      handler: "shop:write:set-host",
      fields: { kind: { type: "text" }, host: { type: "text" } },
      fieldLabels: { host: ref("label") },
      fieldDescriptions: { host: ref("hint") },
      layout: { sections: [{ fields: ["kind", "host"] }] },
    });
    expectKeys(keys, [
      "shop:label.domain",
      "shop:label.egress",
      "shop:label.other",
      "shop:hint.domain",
      "shop:hint.egress",
      "shop:hint.other",
    ]);
  });
});

describe("requiredKeysFromNav / requiredKeysFromWorkspace", () => {
  test("nav label is a required key", () => {
    expect(requiredKeysFromNav({ id: "catalog", label: "shop:nav.catalog" })).toEqual([
      "shop:nav.catalog",
    ]);
  });

  test("content collection entryLabel is a required key next to its nav label", () => {
    const feature = defineFeature("shop", (r) => {
      r.contentCollection({
        id: "snippets",
        kind: "text-block",
        nav: { label: "shop:nav.snippets", entryLabel: "shop:nav.snippet" },
      });
    });
    expectKeys(requiredKeysFromFeature(feature), ["shop:nav.snippets", "shop:nav.snippet"]);
  });

  test("workspace label is a required key", () => {
    expect(
      requiredKeysFromWorkspace({ id: "disposition", label: "bmc:workspace.disposition" }),
    ).toEqual(["bmc:workspace.disposition"]);
  });

  test("nav label: dot-form is dropped by default, treatDotFormAsKey surfaces it", () => {
    const nav = { id: "billing-tenant", label: "billing.settings" };
    expect(requiredKeysFromNav(nav)).not.toContain("billing.settings");
    expect(requiredKeysFromNav(nav, { treatDotFormAsKey: true })).toContain("billing.settings");
  });

  test("i18nKey()-marked nav label is required", () => {
    const nav = { id: "fw2313-nav", label: i18nKey("fw2313.optin.nav.beta") };
    expect(requiredKeysFromNav(nav)).toContain("fw2313.optin.nav.beta");
  });
});
