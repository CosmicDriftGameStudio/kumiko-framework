import { describe, expect, test } from "bun:test";
import * as z from "zod";
import {
  editScreen,
  listScreen,
  projectionList,
  stubQuery,
  stubWrite,
  textEntity,
  validateBoot,
} from "../../__tests__/boot-fixtures.ts";
import { defineFeature } from "../../define-feature.ts";
import { createTextField } from "../../factories.ts";
import type { RowFieldExtractor } from "../../types/screen.ts";

type Setup = Parameters<typeof defineFeature>[1];

const booting = (setup: Setup, featureName = "shop") => {
  return () => validateBoot([defineFeature(featureName, setup)]);
};

const rotateWrite = stubWrite("rotate", {
  schema: z.object({ id: z.string() }),
  access: { roles: ["Admin"] },
  data: null,
});

const revealToken = { fields: [{ field: "token", label: "shop:screen:rotate-form.field:token" }] };
const requiredId = { type: "text", required: true };
const hiddenId = { field: "id", visible: false };

describe("submitPrefilled on navigate targets", () => {
  function prefilled(
    opts: {
      readonly withoutSubmitPrefilled?: true;
      readonly targetType?: "secretMint" | "actionForm";
      readonly params?: RowFieldExtractor | null;
      readonly targetFields?: Record<string, unknown>;
      readonly layoutFields?: readonly unknown[];
      readonly targetScreen?: string;
      readonly actionKind?: "navigate" | "drawer";
    } = {},
  ) {
    const { targetType = "secretMint", params = { pick: ["id"] } } = opts;
    return booting((r) => {
      r.queryHandler(stubQuery("products"));
      r.writeHandler(rotateWrite);
      r.screen(
        projectionList("product-projection", "shop:query:products", ["name"], {
          rowActions: [
            {
              kind: opts.actionKind ?? "navigate",
              id: "rotate",
              label: "actions.rotate",
              screen: opts.targetScreen ?? "rotate-form",
              ...(params !== null && { params }),
            },
          ],
        }),
      );
      const common = {
        id: "rotate-form",
        handler: "shop:write:rotate",
        fields: (opts.targetFields ?? { id: requiredId }) as never,
        layout: { sections: [{ fields: [...(opts.layoutFields ?? [hiddenId])] }] } as never,
        ...(!opts.withoutSubmitPrefilled && { submitPrefilled: true }),
      };
      if (targetType === "secretMint") {
        r.screen({ ...common, type: "secretMint", reveal: revealToken });
      } else {
        r.screen({ ...common, type: "actionForm" });
      }
    });
  }

  test.each<[string, Parameters<typeof prefilled>[0]]>([
    ["secretMint: params cover the hidden required field", { targetType: "secretMint" }],
    ["actionForm: params cover the hidden required field", { targetType: "actionForm" }],
    [
      "a drawer rowAction's params.map seeds the hidden required field",
      { targetType: "actionForm", actionKind: "drawer", params: { map: { id: "id" } } },
    ],
    [
      "a navigate target given as a QN seeds the hidden required field",
      { targetType: "actionForm", targetScreen: "shop:screen:rotate-form" },
    ],
    [
      "a hidden optional field needs no navigate source",
      { params: null, targetFields: { id: { type: "text" } } },
    ],
  ])("boots: %s", (_name, opts) => {
    expect(prefilled(opts)).not.toThrow();
  });

  test.each<[string, Parameters<typeof prefilled>[0], RegExp]>([
    [
      "a drawer rowAction without the hidden required field in params",
      { targetType: "actionForm", actionKind: "drawer", params: null },
      /hides required field "id"/,
    ],
    [
      "a params key the target does not declare",
      { params: { pick: ["nope", "id"] } },
      /rowAction "rotate" params prefills "nope", which navigate-target "rotate-form" does not declare as a field/,
    ],
    [
      "a params key the target layout does not render",
      {
        params: { pick: ["id", "extra"] },
        targetFields: { id: requiredId, extra: { type: "text" } },
      },
      /params prefills "extra", which navigate-target "rotate-form" does not render in its layout/,
    ],
    [
      "a params key the target marks sensitive",
      {
        params: { pick: ["id", "secret"] },
        targetFields: { id: requiredId, secret: { type: "text", sensitive: true } },
        layoutFields: [hiddenId, "secret"],
      },
      /params prefills "secret", which navigate-target "rotate-form" marks as sensitive/,
    ],
    [
      "a hidden required field no navigate action passes",
      {
        params: { pick: ["other"] },
        targetFields: { id: requiredId, other: { type: "text" } },
        layoutFields: [hiddenId, "other"],
      },
      /Screen "rotate-form" \(secretMint\) sets submitPrefilled but hides required field "id"/,
    ],
    [
      "a hidden required field with no navigate source at all",
      { params: null },
      /hides required field "id"/,
    ],
  ])("throws: %s", (_name, opts, message) => {
    expect(prefilled(opts)).toThrow(message);
  });

  test("submitPrefilled absent → none of the new checks fire", () => {
    expect(prefilled({ withoutSubmitPrefilled: true, params: { pick: ["nope"] } })).not.toThrow();
    expect(prefilled({ withoutSubmitPrefilled: true, params: null })).not.toThrow();
  });

  describe("sources that do not run validateRowActionNavigateParams", () => {
    function fromDetail(
      source: "metric" | "relatedListToolbar",
      params: RowFieldExtractor | undefined,
    ) {
      const action = { screen: "rotate-form", ...(params && { params }) };
      const metric = { field: "total", label: "shop:screen:order-detail.metric:total" };
      const relatedList = {
        kind: "relatedList" as const,
        title: "Items",
        query: "shop:query:order:items",
        columns: ["name"],
        parentParam: "orderId",
        toolbarActions: [
          { ...action, kind: "navigate" as const, id: "rotate", label: "actions.rotate" },
        ],
      };
      const admin = { roles: ["Admin"] };
      return booting((r) => {
        r.queryHandler(stubQuery("order:detail", { access: admin, result: { total: 1 } }));
        r.queryHandler(stubQuery("order:items", { access: admin, result: { rows: [] } }));
        r.writeHandler(rotateWrite);
        r.screen({
          id: "order-detail",
          type: "projectionDetail",
          query: "shop:query:order:detail",
          ...(source === "metric" && { metrics: [{ ...metric, navigate: action }] }),
          layout: {
            sections: source === "metric" ? [{ title: "s", fields: ["total"] }] : [relatedList],
          },
        });
        r.screen({
          id: "rotate-form",
          type: "secretMint",
          handler: "shop:write:rotate",
          submitPrefilled: true,
          fields: { id: requiredId, secret: { type: "text", sensitive: true } } as never,
          layout: { sections: [{ fields: [hiddenId, "secret"] }] } as never,
          reveal: revealToken,
        });
      });
    }

    test("a metric navigate with a sensitive param key → throw", () => {
      expect(fromDetail("metric", { pick: ["id", "secret"] })).toThrow(
        /params prefills "secret", which navigate-target "rotate-form" marks as sensitive/,
      );
    });

    test("a metric navigate with a covering param boots", () => {
      expect(fromDetail("metric", { pick: ["id"] })).not.toThrow();
    });

    test("a relatedList toolbarAction prefills its implicit parent param → throw when undeclared", () => {
      expect(fromDetail("relatedListToolbar", undefined)).toThrow(
        /params prefills "orderId", which navigate-target "rotate-form" does not declare as a field/,
      );
    });
  });

  test("submitPrefilled on an entityEdit screen (untyped schema) → throw", () => {
    const boot = booting((r) => {
      r.entity(textEntity("product", ["name"]));
      r.screen({
        ...editScreen("product-edit", "product", ["name"]),
        submitPrefilled: true,
      } as never);
    });
    expect(boot).toThrow(/Screen "product-edit" \(entityEdit\) sets submitPrefilled/);
  });
});

const navigate = (screen: string, params: RowFieldExtractor, entityId?: string) => ({
  kind: "navigate" as const,
  id: "open",
  label: "actions.open",
  screen,
  params,
  ...(entityId !== undefined && { entityId }),
});

/** `source-list` over entity `source` navigates via `action`; `targets` registers the rest. */
function listNavigating(
  source: { entity: string; column: string },
  action: ReturnType<typeof navigate>,
  targets: Setup,
) {
  return booting((r) => {
    r.entity(textEntity(source.entity, [source.column]));
    r.screen(listScreen("source-list", source.entity, [source.column], { rowActions: [action] }));
    targets(r);
  });
}

const product = { entity: "product", column: "name" };
const unit = { entity: "unit", column: "name" };

const contractEdit: Setup = (r) => {
  r.entity(textEntity("contract", ["unitId"]));
  r.screen(editScreen("contract-edit", "contract", ["unitId"]));
};
const productEdit: Setup = (r) => {
  r.screen(editScreen("product-edit", "product", ["name"]));
};

describe("navigate params targeting a dashboard", () => {
  const categoryFilter = {
    filter: {
      id: "category",
      label: "Category",
      kind: "select" as const,
      options: [{ value: "a", label: "A" }],
    },
  };
  const productRecord = { record: { param: "productId" } };

  const toDashboard = (params: RowFieldExtractor, extra: object) =>
    listNavigating(product, navigate("product-dashboard", params), (r) => {
      r.queryHandler(stubQuery("count", { result: { total: 0 } }));
      r.screen({
        id: "product-dashboard",
        type: "dashboard",
        ...extra,
        panels: [
          {
            kind: "stat",
            id: "count",
            label: "Products",
            query: "shop:query:count",
            valueField: "total",
          },
        ],
      });
    });

  test.each<[string, RowFieldExtractor, object]>([
    ["a matching filter (useFilterParams reads it)", { map: { category: "name" } }, categoryFilter],
    [
      "record-bound without filter (record.param is read from the URL)",
      { map: { productId: "name" } },
      productRecord,
    ],
  ])("boots: %s", (_name, params, extra) => {
    expect(toDashboard(params, extra)).not.toThrow();
  });

  test.each<[string, RowFieldExtractor, object, RegExp]>([
    [
      "no filter (params would be a no-op)",
      { pick: ["name"] },
      {},
      /sets params on navigate-target "product-dashboard" \(dashboard\).*declares no filter.*no-op/,
    ],
    [
      "record.param not extracted",
      { map: { other: "name" } },
      productRecord,
      /URL params are \[productId\].*none of the extracted keys match/,
    ],
    [
      "filter id matching no extracted key",
      { map: { productName: "name" } },
      categoryFilter,
      /sets params \[productName\] on navigate-target "product-dashboard" \(dashboard\) whose filter id is "category".*none of the extracted keys match/,
    ],
  ])("throws: %s", (_name, params, extra, message) => {
    expect(toDashboard(params, extra)).toThrow(message);
  });
});

test("navigate with params to a cross-entity entityList → no throw (lists prefill from URL)", () => {
  const boot = listNavigating(
    { entity: "unit", column: "id" },
    navigate("contract-list", { map: { "housing:contract-list.f.unitId": "id" } }),
    (r) => {
      r.entity(textEntity("contract", ["unitId"]));
      r.screen(listScreen("contract-list", "contract", ["unitId"]));
    },
  );
  expect(boot).not.toThrow();
});

test("navigate with params to a custom screen → no throw (its component may read searchParams)", () => {
  const boot = listNavigating(product, navigate("product-custom", { pick: ["name"] }), (r) => {
    r.screen({ id: "product-custom", type: "custom", renderer: { react: "stub" } });
  });
  expect(boot).not.toThrow();
});

test("navigate with params to a same-entity entityEdit → Throw (resolves to update mode)", () => {
  // The renderer auto-fills row["id"], and the update body never reads searchParams.
  const boot = listNavigating(product, navigate("product-edit", { pick: ["name"] }), productEdit);
  expect(boot).toThrow(/resolves to UPDATE mode.*same entity "product" auto-fills row\["id"\]/);
});

test("navigate with params + explicit entityId to an entityEdit → Throw (forced update mode)", () => {
  const boot = listNavigating(
    unit,
    navigate("contract-edit", { pick: ["name"] }, "name"),
    contractEdit,
  );
  expect(boot).toThrow(/resolves to UPDATE mode \(explicit entityId "name"\)/);
});

test("navigate with params to a cross-entity entityEdit without entityId → no throw (create)", () => {
  const boot = listNavigating(
    unit,
    navigate("contract-edit", { map: { unitId: "name" } }),
    contractEdit,
  );
  expect(boot).not.toThrow();
});

test("navigate with params to an actionForm → no throw", () => {
  const boot = listNavigating(product, navigate("product-form", { pick: ["name"] }), (r) => {
    r.writeHandler(
      stubWrite("create", { schema: z.object({ name: z.string() }), data: { id: "1" } }),
    );
    r.screen({
      id: "product-form",
      type: "actionForm",
      handler: "shop:write:create",
      fields: { name: createTextField({ personal: false, reason: "test_fixture" }) },
      layout: { sections: [{ columns: 1, fields: ["name"] }] },
    });
  });
  expect(boot).not.toThrow();
});

describe("projectionList rowAction: navigate with params to an entityEdit", () => {
  const fromProjection = (entityId?: string) =>
    booting((r) => {
      r.entity(textEntity("product", ["name"]));
      r.queryHandler(stubQuery("products"));
      r.screen(
        projectionList("product-projection", "shop:query:products", ["name"], {
          rowActions: [navigate("product-edit", { pick: ["name"] }, entityId)],
        }),
      );
      productEdit(r);
    });

  test("explicit entityId → Throw", () => {
    expect(fromProjection("name")).toThrow(
      /\(projectionList\) rowAction "open".*resolves to UPDATE mode \(explicit entityId "name"\)/,
    );
  });

  test("create target (no entityId) → no throw", () => {
    expect(fromProjection()).not.toThrow();
  });
});
