import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import * as z from "zod";
import { createTenantConfig } from "../config-helpers.ts";
import { defineFeature } from "../define-feature.ts";
import { defineEntityListHandler } from "../entity-handlers.ts";
import { createEntity, createFileField } from "../factories.ts";
import type {
  EditRelatedListSection,
  EditSectionSpec,
  EditWriteFormInlineSection,
  ProjectionDetailScreenDefinition,
  ScreenDefinition,
} from "../types/screen.ts";
import { ANY_USER } from "./_schema-fixtures.ts";
import {
  booting,
  projectionDetail,
  projectionList,
  rawBooting,
  stubQuery,
  stubWrite,
  textEntity,
  validateBoot,
} from "./boot-fixtures.ts";
import { plaintextText } from "./plaintext-fields.ts";

type Detail = Partial<ProjectionDetailScreenDefinition>;

const stub = { react: { __component: "stub" } };
const order = textEntity("order", ["name", "orderId"], "orders");
const upload = createEntity({
  name: "upload",
  fields: { title: plaintextText, attachment: createFileField() },
});
const detailScreen = (screen: Detail) =>
  projectionDetail("x", "app:query:foo:detail", ["name"], screen);

function app(r: FeatureRegistrar) {
  const parameters = z.object({
    search: z.string().optional(),
    filters: z.array(z.object({})).optional(),
    filter: z.unknown().optional(),
  });
  r.entity(order);
  r.entity(textEntity("dossier", ["title"], "dossiers"));
  r.queryHandler(stubQuery("foo:detail", { result: {} }));
  r.queryHandler(stubQuery("foo:list", { schema: parameters }));
  r.queryHandler(stubQuery("foo:bare-list"));
  r.queryHandler(defineEntityListHandler("order", order, { access: ANY_USER }));
  r.writeHandler(stubWrite("save"));
  r.config({ keys: { "site-name": createTenantConfig("text", { default: "" }) } });
  r.screen({ id: "dossier-detail", type: "custom", renderer: stub, detailFor: "dossier" });
}
const bootingScreen = (screen: ScreenDefinition) =>
  booting("app", (r) => {
    app(r);
    r.screen(screen);
  });

const sections = (...list: EditSectionSpec[]): Detail => ({ layout: { sections: list } });
const related = (extra: Partial<EditRelatedListSection> = {}): EditRelatedListSection => ({
  kind: "relatedList",
  title: "s",
  query: "app:query:foo:list",
  columns: ["name"],
  ...extra,
});
const bare = { query: "app:query:foo:bare-list" };
const writeForm = (
  extra: Partial<EditWriteFormInlineSection> = {},
): EditWriteFormInlineSection => ({
  kind: "writeForm",
  title: "s",
  fieldDefs: { name: plaintextText },
  fields: ["name"],
  handler: "app:write:save",
  ...extra,
});
const extension = (extra: object): EditSectionSpec => ({
  kind: "extension",
  title: "s",
  component: stub,
  ...extra,
});
const statusFacet = {
  field: "status",
  type: "select",
  label: "Status",
  options: [{ value: "active", label: "Active" }],
} as const;
const sync = (handler: string) => ({
  id: "sync",
  label: "actions.sync",
  handler,
  payload: { pick: ["name"] },
});
const tone = (value: string): Detail => ({
  header: { title: "name", status: "state", statusTones: { open: value as never } },
});

test.each([
  ["empty columns", projectionList("x", "app:query:foo:list", []), /empty columns list/i],
  ["an empty query", projectionList("x", "", ["name"]), /empty or non-string query/i],
])("a projectionList with %s fails the boot", (_case, screen, message) => {
  expect(bootingScreen(screen)).toThrow(message);
});

describe("boot of a projectionDetail", () => {
  test.each<[string, Detail, RegExp]>([
    ["an empty query", { query: "" }, /empty or non-string query/i],
    ["empty sections", sections(), /empty sections list/i],
    ["a section with zero fields", sections({ title: "s", fields: [] }), /zero fields/i],
    ["an unknown status tone", tone("error"), /header\.statusTones\["open"\] is "error"/],
    ["an unknown status tone, naming the allowed ones", tone("error"), /is "error".*violet/],
    [
      "header.statusFormat without header.status",
      { header: { title: "name", statusFormat: { format: "enumOption", keyPrefix: "app." } } },
      /header\.statusFormat without header\.status/,
    ],
    [
      "header.secondaryStatusFormat without header.secondaryStatus",
      {
        header: {
          title: "name",
          status: "name",
          secondaryStatusFormat: { format: "enumOption", keyPrefix: "app.stage." },
        },
      },
      /header\.secondaryStatusFormat without header\.secondaryStatus/,
    ],
    [
      "header.statusEdit without header.status",
      { header: { title: "name", statusEdit: { entity: "order", handler: "app:write:save" } } },
      /header\.statusEdit without header\.status/,
    ],
    [
      "header.statusEdit on an unknown entity",
      {
        header: {
          title: "name",
          status: "state",
          statusEdit: { entity: "ghost", handler: "app:write:save" },
        },
      },
      /needs "ghost" to be an entity of this feature/,
    ],
    // A singleton query picks its row from the session; both options need a row id in the path.
    [
      "singleton and idParam",
      { singleton: true, idParam: "userId" },
      /Screen "x" \(projectionDetail\) sets both singleton: true and idParam/,
    ],
    [
      "singleton and detailFor",
      { singleton: true, detailFor: "order" },
      /Screen "x" \(projectionDetail\) sets both singleton: true and detailFor/,
    ],
    [
      "an extension section contributing to a form submit",
      sections(extension({ entityName: "lease", contributesToFormSubmit: true })),
      /no form submit to contribute to/i,
    ],
    ["an extension section without entityName", sections(extension({})), /has no entityName/i],
    [
      "an extension section without component",
      sections(extension({ component: {}, entityName: "lease" })),
      /has no component/i,
    ],
    [
      "a relatedList with an empty query",
      sections(related({ query: "" })),
      /Screen "x".*relatedList.*empty or non-string query/,
    ],
    [
      "a relatedList rowClick without a detailFor screen",
      sections(related({ rowClick: { entity: "invoice" } })),
      /Add detailFor: "invoice" to the screen that shows it\./,
    ],
    [
      "a relatedList with two row click targets",
      sections(
        related({
          rowClick: { entity: "dossier" },
          rowActions: [
            {
              kind: "navigate",
              id: "open",
              label: "actions.open",
              entity: "dossier",
              entityId: "id",
              rowClick: true,
            },
          ],
        }),
      ),
      /relatedList\).*has both a rowClick and 1 rowActions marked rowClick:true/,
    ],
    [
      "a relatedList in a wizard",
      { layout: { mode: "wizard", sections: [related()] } },
      /relatedList.*wizard layout/,
    ],
    [
      "searchable on a query without search parameter",
      sections(related({ ...bare, searchable: true })),
      /searchable: true.*"search"/,
    ],
    [
      "facets on a query without filters parameter",
      sections(related({ ...bare, columns: ["name", "status"], facets: [statusFacet] })),
      /declares facets but query.*"filters"/,
    ],
    [
      "a facet that is no declared column",
      sections(related({ facets: [statusFacet] })),
      /section "s" \(relatedList\) facet references field "status" which is not a declared column/,
    ],
    [
      "parentFilter on a query without filter parameter",
      sections(related({ ...bare, parentFilter: { field: "orderId" } })),
      /declares parentFilter but query.*no "filter" parameter/,
    ],
    [
      "parentFilter and parentParam",
      sections(related({ parentParam: "orderId", parentFilter: { field: "orderId" } })),
      /declares both parentFilter and parentParam/,
    ],
    [
      "a parentFilter field the listed entity lacks",
      sections(related({ query: "app:query:order:list", parentFilter: { field: "unknownField" } })),
      /parentFilter\.field "unknownField" is not a declared field/,
    ],
    [
      "a relatedList rowAction with an unregistered handler",
      sections(related({ rowActions: [sync("app:write:missing")] })),
      /relatedList\).*rowAction "sync" handler "app:write:missing".*not a registered write-handler/,
    ],
    [
      "a writeForm with empty fieldDefs",
      sections(writeForm({ fieldDefs: {} })),
      /\(writeForm\) has an empty fieldDefs map/,
    ],
    [
      "a writeForm with zero fields",
      sections(writeForm({ fields: [] })),
      /\(writeForm\) has zero fields/,
    ],
    [
      "a writeForm field without fieldDefs entry",
      sections(writeForm({ fields: ["sku"] })),
      /\(writeForm\) field "sku" has no entry in fieldDefs/,
    ],
    [
      "a writeForm in a wizard",
      { layout: { mode: "wizard", sections: [writeForm()] } },
      /writeForm.*wizard layout/,
    ],
    [
      "a writeForm with an unregistered handler",
      sections(writeForm({ handler: "app:write:missing" })),
      /\(writeForm\) handler "app:write:missing".*not a registered write-handler/,
    ],
  ])("fails with %s", (_case, screen, message) => {
    expect(bootingScreen(detailScreen(screen))).toThrow(message);
  });

  test.each<[string, Detail]>([
    ["singleton alone", { singleton: true }],
    ["the tone violet", tone("violet")],
    ["the tone accent", tone("accent")],
    ["a self-persisting extension section", sections(extension({ entityName: "lease" }))],
    ["a relatedList without rowClick", sections(related())],
    ["searchable on a query with search", sections(related({ searchable: true }))],
    [
      "facets on a query with filters",
      sections(related({ columns: ["name", "status"], facets: [statusFacet] })),
    ],
    [
      "parentFilter on a field of the listed entity",
      sections(related({ query: "app:query:order:list", parentFilter: { field: "orderId" } })),
    ],
    [
      "a relatedList rowAction on a registered handler",
      sections(related({ rowActions: [sync("app:write:save")] })),
    ],
    ["a writeForm", sections(writeForm({ submitLabel: "actions.save" }))],
  ])("passes with %s", (_case, screen) => {
    expect(bootingScreen(detailScreen(screen))).not.toThrow();
  });

  test.each<[string, string, string | undefined, RegExp]>([
    [
      "without uploadEntity",
      "attachment",
      undefined,
      /file field "attachment" but no uploadEntity/,
    ],
    [
      "with an unregistered uploadEntity",
      "attachment",
      "ghost",
      /uploadEntity "ghost", which is not a registered entity/,
    ],
    [
      "that the uploadEntity does not have",
      "title",
      "upload",
      /file field "title", but entity "upload" has no file field/,
    ],
  ])("a writeForm file field %s fails", (_case, field, uploadEntity, message) => {
    const form = writeForm({ fieldDefs: { [field]: createFileField() }, fields: [field] });
    const boot = booting("app", (r) => {
      app(r);
      r.entity(upload);
      r.screen(detailScreen(sections({ ...form, uploadEntity })));
    });
    expect(boot).toThrow(message);
  });

  test("a relatedList rowClick finds the detailFor screen of another feature", () => {
    const billing = defineFeature("billing", (r) => {
      r.entity(textEntity("invoice", ["name"], "invoices"));
      r.screen({ id: "invoice-detail", type: "custom", renderer: stub, detailFor: "invoice" });
    });
    const feature = defineFeature("app", (r) => {
      app(r);
      r.screen(detailScreen(sections(related({ rowClick: { entity: "invoice" } }))));
    });
    expect(() => validateBoot([feature, billing])).not.toThrow();
  });
});

describe("relatedList and writeForm sections exist only on projectionDetail", () => {
  const entityEdit = (section: EditSectionSpec): ScreenDefinition => ({
    id: "order-edit",
    type: "entityEdit",
    entity: "order",
    layout: { sections: [section] },
  });
  const configEdit = (section: EditSectionSpec): ScreenDefinition => ({
    id: "settings",
    type: "configEdit",
    scope: "tenant",
    configKeys: { siteName: "app:config:site-name" },
    fields: { siteName: { type: "text" } },
    layout: { sections: [section] },
  });
  const actionForm = (section: EditSectionSpec): ScreenDefinition => ({
    id: "restock",
    type: "actionForm",
    handler: "app:write:save",
    fields: { qty: { type: "number" } },
    layout: { sections: [section] },
  });

  test.each<[ScreenDefinition, RegExp]>([
    [entityEdit(related()), /\(entityEdit\) relatedList section "s".*projectionDetail-only/],
    [configEdit(related()), /\(configEdit\) relatedList section "s".*projectionDetail-only/],
    [actionForm(related()), /\(actionForm\) relatedList section "s".*projectionDetail-only/],
    [entityEdit(writeForm()), /\(entityEdit\) writeForm section "s".*projectionDetail-only/],
    [configEdit(writeForm()), /\(configEdit\) writeForm section "s".*projectionDetail-only/],
    [actionForm(writeForm()), /\(actionForm\) writeForm section "s".*projectionDetail-only/],
  ])("rejected on $type", (screen, message) => {
    expect(bootingScreen(screen)).toThrow(message);
  });
});

// Unlike `booting`, the raw validator does not fill in missing translations.
test("a writeForm field label needs the key of the write-form pseudo-entity", () => {
  const bootingWith = (...keys: string[]) =>
    rawBooting("app", (r) => {
      r.translations({ keys: Object.fromEntries(keys.map((key) => [key, { en: key }])) });
      r.queryHandler(stubQuery("foo:detail", { result: {} }));
      r.writeHandler(stubWrite("save"));
      r.screen(detailScreen(sections(writeForm())));
    });
  const fieldKey = "app:entity:__write-form-section__:field:name";

  expect(bootingWith("screen:x.title")).toThrow(
    `[i18n] Feature "app": required translation key missing: "${fieldKey}"`,
  );
  expect(bootingWith("screen:x.title", fieldKey)).not.toThrow();
});
