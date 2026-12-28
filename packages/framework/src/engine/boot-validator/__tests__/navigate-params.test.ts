import { describe, expect, test } from "bun:test";
import type { FeatureRegistrar } from "@cosmicdrift/kumiko-types/feature-registrar";
import {
  booting,
  editScreen,
  listScreen,
  textEntity,
  validateBoot,
} from "../../__tests__/boot-fixtures.ts";
import { defineFeature } from "../../define-feature.ts";
import type { FeatureDefinition } from "../../types/index.ts";
import {
  customScreen,
  type Loose,
  registerQueries,
  registerWrites,
  screenFrom,
} from "./_screen-fixtures.ts";

type Setup = (r: FeatureRegistrar) => void;

const navigate = (rest: Loose) => ({
  kind: "navigate",
  id: "open",
  label: "actions.open",
  ...rest,
});
const list = (action: Loose) => ({
  id: "source-list",
  type: "entityList",
  entity: "product",
  columns: ["name"],
  rowActions: [action],
});
const projection = (action: Loose) => ({
  id: "source-list",
  type: "projectionList",
  query: "shop:query:products",
  columns: ["name"],
  rowActions: [action],
});

describe("navigate targets", () => {
  const screen =
    (definition: Loose): Setup =>
    (r) =>
      r.screen(screenFrom(definition));
  const productDetail = screen({ ...customScreen("product-detail"), detailFor: "product" });
  const productEdit = screen({ ...editScreen("product-edit", "product", ["name"]) });
  const supplierEdit: Setup = (r) => {
    r.entity(textEntity("supplier", ["name"]));
    screen({ ...editScreen("supplier-edit", "supplier", ["name"]) })(r);
  };
  const app = (id: string, rest: Loose = {}) =>
    defineFeature("app", screen({ ...customScreen(id), ...rest }));
  const billing = (rest: Loose = {}) =>
    defineFeature("billing", (r) => {
      r.entity(textEntity("invoice", ["name"]));
      screen({ ...editScreen("invoice-edit", "invoice", ["name"]), ...rest })(r);
    });

  const from = (source: Loose, setup?: Setup, ...others: FeatureDefinition[]) => {
    const shop = defineFeature("shop", (r) => {
      r.entity(textEntity("product", ["name", "invoiceId"]));
      registerQueries(r, "products", "order-detail");
      r.screen(screenFrom(source));
      setup?.(r);
    });
    return () => validateBoot([shop, ...others]);
  };
  const row = (target: Loose, setup?: Setup, ...others: FeatureDefinition[]) =>
    from(list(navigate(target)), setup, ...others);
  const orderDetail = {
    id: "order-detail",
    type: "projectionDetail",
    query: "shop:query:order-detail",
    layout: { sections: [{ fields: ["total"] }] },
  };
  const detailAction = (target: Loose) => ({ ...orderDetail, actions: [navigate(target)] });
  const toProduct = { entity: "product" };
  const toInvoice = { screen: "invoice-edit" };

  test.each<[string, () => void]>([
    ["a registered screen", row({ screen: "product-detail" }, productDetail)],
    // The runtime resolves bare ids application-wide, e.g. a consumer app's custom editor.
    ["a screen in ANOTHER feature", row({ screen: "editor" }, undefined, app("editor"))],
    [
      "a cross-feature entityEdit screen with entityId",
      row({ ...toInvoice, entityId: "invoiceId" }, undefined, billing()),
    ],
    [
      'a same-feature entityEdit screen without entityId (row["id"] fallback applies)',
      row({ screen: "product-edit" }, productEdit),
    ],
    ["the detailFor screen of an entity", row(toProduct, productDetail)],
    [
      "a cross-feature non-entityEdit detailFor screen",
      row(toProduct, undefined, app("product-detail", { detailFor: "product" })),
    ],
    // Entity-targets always get an id (entityId, else row["id"]), so the cross-feature
    // entityEdit rule of screen-targets must not fire here.
    [
      "a cross-feature entityEdit detailFor screen without entityId",
      row({ entity: "invoice" }, undefined, billing({ detailFor: "invoice" })),
    ],
    [
      "a projectionList entity-target with explicit entityId",
      from(projection(navigate({ ...toProduct, entityId: "productId" })), productDetail),
    ],
    [
      "a projectionList opening an entityEdit form with entityId",
      from(projection(navigate({ screen: "product-edit", entityId: "id" })), productEdit),
    ],
    [
      "a projectionList opening an entityEdit form as create, prefilled from the row",
      from(
        projection(navigate({ screen: "product-edit", params: { pick: ["name"] } })),
        productEdit,
      ),
    ],
    [
      "a list opening a singleton projectionDetail",
      row({ screen: "order-detail" }, screen({ ...orderDetail, singleton: true })),
    ],
  ])("accept %s", (_name, boot) => {
    expect(boot).not.toThrow();
  });

  test.each<[RegExp, () => void]>([
    [
      /rowAction "open" navigate-target "ghost-screen" does not resolve/,
      row({ screen: "ghost-screen" }),
    ],
    // The same-feature row["id"] fallback never fires across features, so the edit screen
    // would silently open without an entity.
    [
      /rowAction "open".*cross-feature to entityEdit screen "invoice-edit".*without an explicit entityId/,
      row(toInvoice, undefined, billing()),
    ],
    [
      /rowAction "open" navigate-target entity "product" has no screen declaring detailFor: "product"/,
      row(toProduct),
    ],
    [
      /rowAction "open" sets both "screen" and "entity"/,
      row({ ...toProduct, screen: "product-detail" }, productDetail),
    ],
    [/rowAction "open" sets neither "screen" nor "entity"/, row({})],
    // Projection rows have no guaranteed "id", so the field to read must be named.
    [
      /rowAction "open" navigate-target entity "product" needs an explicit "entityId"/,
      from(projection(navigate(toProduct)), productDetail),
    ],
    // Without the id the form opens as "create" and the detail page without its record.
    [
      /rowAction "open" opens "product-edit" \(entityEdit\) without saying for which record/,
      from(projection(navigate({ screen: "product-edit" })), productEdit),
    ],
    [
      /rowAction "open" opens "supplier-edit" \(entityEdit\) without saying for which record/,
      row({ screen: "supplier-edit" }, supplierEdit),
    ],
    [
      /rowAction "open" opens "order-detail" \(projectionDetail\) without saying for which record/,
      row({ screen: "order-detail" }, screen(orderDetail)),
    ],
    [
      / action "open" navigate-target entity "product" needs an explicit "entityId"/,
      from(detailAction(toProduct), productDetail),
    ],
  ])("reject %p", (message, boot) => {
    expect(boot).toThrow(message);
  });
});

describe("submitPrefilled on navigate targets", () => {
  const requiredId = { type: "text", required: true };
  const hiddenId = { field: "id", visible: false };
  const TEXT = { type: "text" };
  const SECRET = { type: "text", sensitive: true };
  const form = {
    id: "rotate-form",
    type: "actionForm",
    handler: "shop:write:rotate",
    submitPrefilled: true,
    fields: { id: requiredId },
    layout: { sections: [{ fields: [hiddenId] }] },
  };
  const reveal = { fields: [{ field: "token", label: "shop:screen:rotate-form.field:token" }] };
  const mint = { ...form, type: "secretMint", reveal };
  /** The secretMint form with a second field, which its layout shows on request. */
  const mintWith = (name: string, field: Loose, shown = true) => ({
    ...mint,
    fields: { id: requiredId, [name]: field },
    layout: { sections: [{ fields: shown ? [hiddenId, name] : [hiddenId] }] },
  });
  // Without submitPrefilled a mint needs an editable field to have a submit button.
  const { submitPrefilled: _submitPrefilled, ...ordinaryMint } = mintWith("note", TEXT);

  const opening = (source: Loose, target: Loose) =>
    booting("shop", (r) => {
      registerQueries(r, "products", "order:detail", "order:items");
      registerWrites(r, "rotate");
      r.screen(screenFrom(source));
      r.screen(screenFrom(target));
    });
  const rotate = { screen: "rotate-form", params: { pick: ["id"] } };
  const row = (action: Loose, target: Loose) =>
    opening(projection(navigate({ ...rotate, ...action })), target);
  const pick = (...fields: string[]) => ({ params: { pick: fields } });
  const { params: _params, ...rotateWithoutParams } = rotate;
  const rowWithoutParams = (target: Loose, rest: Loose = {}) =>
    opening(projection(navigate({ ...rotateWithoutParams, ...rest })), target);

  // A metric and a relatedList toolbar do not run the check of the row actions.
  const orderDetail = (rest: Loose) => ({
    id: "order-detail",
    type: "projectionDetail",
    query: "shop:query:order:detail",
    layout: { sections: [{ title: "s", fields: ["total"] }] },
    ...rest,
  });
  const metric = (params: Loose) =>
    opening(
      orderDetail({
        metrics: [{ field: "total", label: "shop:total", navigate: { ...rotate, ...params } }],
      }),
      mintWith("secret", SECRET),
    );
  const itemsWithToolbar = {
    kind: "relatedList",
    title: "Items",
    query: "shop:query:order:items",
    columns: ["name"],
    parentParam: "orderId",
    toolbarActions: [navigate(rotateWithoutParams)],
  };

  test.each<[string, () => void]>([
    ["secretMint: params cover the hidden required field", row({}, mint)],
    ["actionForm: params cover the hidden required field", row({}, form)],
    [
      "a drawer rowAction's params.map seeds the hidden required field",
      row({ kind: "drawer", params: { map: { id: "id" } } }, form),
    ],
    [
      "a navigate target given as a QN seeds the hidden required field",
      row({ screen: "shop:screen:rotate-form" }, form),
    ],
    [
      "a hidden optional field needs no navigate source",
      rowWithoutParams({ ...mint, fields: { id: TEXT } }),
    ],
    ["without submitPrefilled an undeclared param", row(pick("nope"), ordinaryMint)],
    ["without submitPrefilled a hidden required field", rowWithoutParams(ordinaryMint)],
    ["a metric navigate with a covering param", metric(pick("id"))],
  ])("accept %s", (_name, boot) => {
    expect(boot).not.toThrow();
  });

  test.each<[RegExp, () => void]>([
    [/hides required field "id"/, rowWithoutParams(form, { kind: "drawer" })],
    [/hides required field "id"/, rowWithoutParams(mint)],
    [
      /Screen "rotate-form" \(secretMint\) sets submitPrefilled but hides required field "id"/,
      row(pick("other"), mintWith("other", TEXT)),
    ],
    [
      /rowAction "open" params prefills "nope", which navigate-target "rotate-form" does not declare as a field/,
      row(pick("nope", "id"), mint),
    ],
    [
      /params prefills "extra", which navigate-target "rotate-form" does not render in its layout/,
      row(pick("id", "extra"), mintWith("extra", TEXT, false)),
    ],
    [
      /params prefills "secret", which navigate-target "rotate-form" marks as sensitive/,
      row(pick("id", "secret"), mintWith("secret", SECRET)),
    ],
    [
      /params prefills "secret", which navigate-target "rotate-form" marks as sensitive/,
      metric(pick("id", "secret")),
    ],
    // The implicit parent param of the section.
    [
      /params prefills "orderId", which navigate-target "rotate-form" does not declare as a field/,
      opening(orderDetail({ layout: { sections: [itemsWithToolbar] } }), mint),
    ],
    [
      /Screen "product-edit" \(entityEdit\) sets submitPrefilled/,
      booting("shop", (r) => {
        r.entity(textEntity("product", ["name"]));
        const edit = editScreen("product-edit", "product", ["name"]);
        r.screen(screenFrom({ ...edit, submitPrefilled: true }));
      }),
    ],
  ])("reject %p", (message, boot) => {
    expect(boot).toThrow(message);
  });
});

describe("navigate params", () => {
  const to = (source: Loose, target: Loose) =>
    booting("shop", (r) => {
      r.entity(textEntity("product", ["name"]));
      r.entity(textEntity("contract", ["unitId"]));
      registerQueries(r, "products", "count");
      registerWrites(r, "create");
      r.screen(screenFrom(source));
      r.screen(screenFrom({ ...target, id: "target" }));
    });
  const row = (rest: Loose, target: Loose) =>
    to(list(navigate({ screen: "target", ...rest })), target);
  const named = { params: { pick: ["name"] } };
  const mapped = (key: string) => ({ params: { map: { [key]: "name" } } });

  const count = {
    kind: "stat",
    id: "count",
    label: "Products",
    query: "shop:query:count",
    valueField: "total",
  };
  const dashboard = { type: "dashboard", panels: [count] };
  const options = [{ value: "a", label: "A" }];
  const filter = { id: "category", label: "Category", kind: "select", options };
  const recordDashboard = { ...dashboard, record: { param: "productId" } };
  const productEdit = { ...editScreen("target", "product", ["name"]) };
  const contractEdit = { ...editScreen("target", "contract", ["unitId"]) };
  const fromProjection = (rest: Loose) =>
    to(projection(navigate({ screen: "target", ...named, ...rest })), productEdit);
  const createForm = {
    type: "actionForm",
    handler: "shop:write:create",
    fields: { name: { type: "text" } },
    layout: { sections: [{ fields: ["name"] }] },
  };

  test.each<[string, () => void]>([
    [
      "a dashboard with a matching filter (useFilterParams reads it)",
      row(mapped("category"), { ...dashboard, filter }),
    ],
    [
      "a record-bound dashboard without filter (record.param is read from the URL)",
      row(mapped("productId"), recordDashboard),
    ],
    [
      "a cross-entity entityList (lists prefill from the URL)",
      row(mapped("shop:target.f.unitId"), { ...listScreen("target", "contract", ["unitId"]) }),
    ],
    ["a custom screen (its component may read searchParams)", row(named, customScreen("target"))],
    ["a cross-entity entityEdit without entityId (create)", row(mapped("unitId"), contractEdit)],
    ["an actionForm", row(named, createForm)],
    ["an entityEdit from a projectionList without entityId (create)", fromProjection({})],
  ])("accept %s", (_name, boot) => {
    expect(boot).not.toThrow();
  });

  test.each<[RegExp, () => void]>([
    [
      /sets params on navigate-target "target" \(dashboard\).*declares no filter.*no-op/,
      row(named, dashboard),
    ],
    [
      /URL params are \[productId\].*none of the extracted keys match/,
      row(mapped("other"), recordDashboard),
    ],
    [
      /sets params \[productName\] on navigate-target "target" \(dashboard\) whose filter id is "category".*none of the extracted keys match/,
      row(mapped("productName"), { ...dashboard, filter }),
    ],
    // The renderer auto-fills row["id"], and the update body never reads searchParams.
    [
      /resolves to UPDATE mode.*same entity "product" auto-fills row\["id"\]/,
      row(named, productEdit),
    ],
    [
      /resolves to UPDATE mode \(explicit entityId "name"\)/,
      row({ ...named, entityId: "name" }, contractEdit),
    ],
    [
      /\(projectionList\) rowAction "open".*resolves to UPDATE mode \(explicit entityId "name"\)/,
      fromProjection({ entityId: "name" }),
    ],
  ])("reject %p", (message, boot) => {
    expect(boot).toThrow(message);
  });
});
