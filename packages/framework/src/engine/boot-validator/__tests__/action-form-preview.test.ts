import { describe, expect, test } from "bun:test";
import { withBootValidatorFixture } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { validateBoot as validateBootRaw } from "../../boot-validator.ts";
import { defineFeature } from "../../define-feature.ts";

function validateBoot(features: Parameters<typeof validateBootRaw>[0]): void {
  validateBootRaw(withBootValidatorFixture(features));
}

const OPEN_TO_ALL = { openToAll: { reason: "test handler callable by any signed-in test user" } };

// `preview` is deliberately untyped: the boot validator is the net for JS and agent-authored features.
function featureWithPreview(preview: unknown) {
  return defineFeature("shop", (r) => {
    r.queryHandler({
      name: "item:preview",
      schema: z.object({ status: z.string().optional() }),
      handler: async () => ({ count: 0, items: [] }),
      outputSchema: z.object({
        count: z.number(),
        items: z.array(z.object({ name: z.string(), qty: z.number(), kind: z.string() })),
      }),
      access: OPEN_TO_ALL,
    });
    r.writeHandler({
      name: "item:set-status",
      schema: z.object({ status: z.string(), note: z.string().optional() }),
      handler: async () => ({ isSuccess: true as const, data: {} }),
      access: OPEN_TO_ALL,
    });
    r.screen({
      id: "set-status",
      type: "actionForm",
      handler: "shop:write:item:set-status",
      fields: { status: { type: "text" }, note: { type: "text" } },
      layout: { sections: [{ title: "Status", fields: ["status", "note"] }] },
      preview,
    } as never);
  });
}

const FULL_PREVIEW = {
  query: "shop:query:item:preview",
  fields: ["status"],
  title: "shop:preview.title",
  facts: [{ field: "count", label: "shop:preview.count" }],
  list: { field: "items", columns: [{ field: "name", label: "shop:preview.name" }] },
};

describe("actionForm preview", () => {
  test("a complete preview passes", () => {
    expect(() => validateBoot([featureWithPreview(FULL_PREVIEW)])).not.toThrow();
  });

  test("an unknown query is rejected", () => {
    expect(() =>
      validateBoot([featureWithPreview({ ...FULL_PREVIEW, query: "shop:query:item:nope" })]),
    ).toThrow(/Screen "set-status" \(actionForm\) preview/);
  });

  test("a sent field the form does not declare is rejected with the form fields", () => {
    expect(() =>
      validateBoot([featureWithPreview({ ...FULL_PREVIEW, fields: ["status", "owner"] })]),
    ).toThrow(/sends field "owner".*Form fields: note, status/);
  });

  test("a fact without a label is rejected", () => {
    expect(() =>
      validateBoot([featureWithPreview({ ...FULL_PREVIEW, facts: [{ field: "count" }] })]),
    ).toThrow(/fact "count" needs label/);
  });

  test("a list column without a label is rejected", () => {
    expect(() =>
      validateBoot([
        featureWithPreview({
          ...FULL_PREVIEW,
          list: { field: "items", columns: [{ field: "name" }] },
        }),
      ]),
    ).toThrow(/list column "name" needs label/);
  });

  test("a list without columns is rejected", () => {
    expect(() =>
      validateBoot([
        featureWithPreview({ ...FULL_PREVIEW, list: { field: "items", columns: [] } }),
      ]),
    ).toThrow(/list needs field .* and at least one column/);
  });

  test("a fact, list field or column missing from the query outputSchema is rejected", () => {
    expect(() =>
      validateBoot([
        featureWithPreview({
          ...FULL_PREVIEW,
          facts: [{ field: "total", label: "shop:preview.count" }],
        }),
      ]),
    ).toThrow(
      /preview fact "total" is not present in query "shop:query:item:preview"'s outputSchema/,
    );
    expect(() =>
      validateBoot([
        featureWithPreview({ ...FULL_PREVIEW, list: { ...FULL_PREVIEW.list, field: "rows" } }),
      ]),
    ).toThrow(/preview list field "rows" is not present/);
    expect(() =>
      validateBoot([
        featureWithPreview({
          ...FULL_PREVIEW,
          list: { field: "items", columns: [{ field: "title", label: "shop:preview.name" }] },
        }),
      ]),
    ).toThrow(/preview list column "title" is not present/);
  });

  test("a preview that shows nothing is rejected", () => {
    expect(() => validateBoot([featureWithPreview({ query: "shop:query:item:preview" })])).toThrow(
      /neither facts nor list/,
    );
  });

  test("a footer cell for a column the list lacks is rejected, a known one passes", () => {
    const list = (cells: Record<string, string>) => ({
      ...FULL_PREVIEW,
      list: {
        field: "items",
        columns: [
          { field: "name", label: "shop:preview.name" },
          { field: "qty", label: "shop:preview.qty" },
        ],
        footer: [{ label: "shop:preview.sum", cells }],
      },
    });
    expect(() => validateBoot([featureWithPreview(list({ qty: "count" }))])).not.toThrow();
    expect(() => validateBoot([featureWithPreview(list({ nope: "count" }))])).toThrow(
      /footer row "shop:preview.sum" has a cell for "nope"/,
    );
  });

  test("a footer cell for the first column is rejected, the renderer shows the label there", () => {
    const preview = {
      ...FULL_PREVIEW,
      list: {
        field: "items",
        columns: [
          { field: "name", label: "shop:preview.name" },
          { field: "qty", label: "shop:preview.qty" },
        ],
        footer: [{ label: "shop:preview.sum", cells: { name: "count" } }],
      },
    };
    expect(() => validateBoot([featureWithPreview(preview)])).toThrow(
      /cell for "name", the first column, which holds the footer label/,
    );
  });
});

describe("actionForm preview card options", () => {
  const listWith = (second: Record<string, unknown>) => ({
    ...FULL_PREVIEW,
    list: {
      field: "items",
      columns: [
        { field: "name", label: "shop:preview.name" },
        { field: "qty", label: "shop:preview.qty", ...second },
      ],
    },
  });

  test("hideZeroOnCard and emphasize on a later number column pass", () => {
    expect(() =>
      validateBoot([
        featureWithPreview(listWith({ type: "number", hideZeroOnCard: true, emphasize: true })),
      ]),
    ).not.toThrow();
  });

  test("hideZeroOnCard on a text column is rejected", () => {
    expect(() => validateBoot([featureWithPreview(listWith({ hideZeroOnCard: true }))])).toThrow(
      /action-form-preview\/hide-zero-on-card-type|only a zero number or money amount/,
    );
  });

  test("emphasize on the card title column is rejected", () => {
    const preview = {
      ...FULL_PREVIEW,
      list: {
        field: "items",
        columns: [{ field: "name", label: "shop:preview.name", emphasize: true }],
      },
    };
    expect(() => validateBoot([featureWithPreview(preview)])).toThrow(
      /becomes the phone card title/,
    );
  });

  test("hideZeroOnCard on a number title column is rejected", () => {
    const preview = {
      ...FULL_PREVIEW,
      list: {
        field: "items",
        columns: [
          { field: "qty", label: "shop:preview.qty", type: "number", hideZeroOnCard: true },
        ],
      },
    };
    expect(() => validateBoot([featureWithPreview(preview)])).toThrow(
      /becomes the phone card title/,
    );
  });
});

describe("actionForm preview display and placement", () => {
  const twoColumns = {
    field: "items",
    columns: [
      { field: "name", label: "shop:preview.name" },
      { field: "qty", label: "shop:preview.qty" },
    ],
  };

  test("display list with a two-column list passes", () => {
    expect(() =>
      validateBoot([featureWithPreview({ ...FULL_PREVIEW, display: "list", list: twoColumns })]),
    ).not.toThrow();
  });

  test("display list with one column is rejected by list-display-columns", () => {
    expect(() => validateBoot([featureWithPreview({ ...FULL_PREVIEW, display: "list" })])).toThrow(
      /action-form-preview\/list-display-columns|exactly two columns/,
    );
  });

  test("display list with a footer is rejected", () => {
    const list = {
      ...twoColumns,
      footer: [{ label: "shop:preview.sum", cells: { qty: "count" } }],
    };
    expect(() =>
      validateBoot([featureWithPreview({ ...FULL_PREVIEW, display: "list", list })]),
    ).toThrow(/two columns \(name, value\) or three .* and no footer/);
  });

  test("display list with a three-column list passes, four columns are rejected", () => {
    const threeColumns = {
      field: "items",
      columns: [
        { field: "kind", label: "shop:preview.kind" },
        { field: "name", label: "shop:preview.name" },
        { field: "qty", label: "shop:preview.qty" },
      ],
    };
    expect(() =>
      validateBoot([featureWithPreview({ ...FULL_PREVIEW, display: "list", list: threeColumns })]),
    ).not.toThrow();
    const fourColumns = {
      ...threeColumns,
      columns: [...threeColumns.columns, { field: "extra", label: "shop:preview.extra" }],
    };
    expect(() =>
      validateBoot([featureWithPreview({ ...FULL_PREVIEW, display: "list", list: fourColumns })]),
    ).toThrow(/it has 4 column\(s\)/);
  });

  test("placement together with section is rejected by placement-with-section", () => {
    expect(() =>
      validateBoot([
        featureWithPreview({ ...FULL_PREVIEW, placement: "beforeFields", section: "main" }),
      ]),
    ).toThrow(/placement "beforeFields" and section "main"/);
  });

  test("placement alone passes", () => {
    expect(() =>
      validateBoot([featureWithPreview({ ...FULL_PREVIEW, placement: "beforeFields" })]),
    ).not.toThrow();
  });
});

describe("actionForm fieldLabels byField", () => {
  function featureWithLabelRef(byField: string) {
    return defineFeature("shop", (r) => {
      r.writeHandler({
        name: "item:set-status",
        schema: z.object({ kind: z.string(), host: z.string() }),
        handler: async () => ({ isSuccess: true as const, data: {} }),
        access: OPEN_TO_ALL,
      });
      r.screen({
        id: "set-host",
        type: "actionForm",
        handler: "shop:write:item:set-status",
        fields: { kind: { type: "text" }, host: { type: "text" } },
        fieldLabels: {
          host: { byField, keys: { domain: "shop:host.domain" }, otherwise: "shop:host" },
        },
        layout: { sections: [{ title: "Host", fields: ["kind", "host"] }] },
      } as never);
    });
  }

  test("a byField naming a form field passes", () => {
    expect(() => validateBoot([featureWithLabelRef("kind")])).not.toThrow();
  });

  test("an unknown byField is rejected", () => {
    expect(() => validateBoot([featureWithLabelRef("nope")])).toThrow(
      /fieldLabels\.host byField names unknown field "nope"/,
    );
  });
});

describe("actionForm fieldLabels byField keys and texts", () => {
  function featureWithRef(ref: { keys: Record<string, string>; otherwise: string }) {
    return defineFeature("shop", (r) => {
      r.writeHandler({
        name: "item:set-status",
        schema: z.object({ kind: z.string(), host: z.string() }),
        handler: async () => ({ isSuccess: true as const, data: {} }),
        access: OPEN_TO_ALL,
      });
      r.screen({
        id: "set-host",
        type: "actionForm",
        handler: "shop:write:item:set-status",
        fields: { kind: { type: "select", options: ["mail", "phone"] }, host: { type: "text" } },
        fieldLabels: { host: { byField: "kind", ...ref } },
        layout: { sections: [{ title: "Host", fields: ["kind", "host"] }] },
      } as never);
    });
  }

  test("keys that are options of the select pass", () => {
    expect(() =>
      validateBoot([featureWithRef({ keys: { mail: "shop:host.mail" }, otherwise: "shop:host" })]),
    ).not.toThrow();
  });

  test("a misspelled option key is rejected", () => {
    expect(() =>
      validateBoot([featureWithRef({ keys: { mial: "shop:host.mail" }, otherwise: "shop:host" })]),
    ).toThrow(/keys "mial", which is not an option of select field "kind"/);
  });

  test("an empty otherwise or key text is rejected", () => {
    expect(() =>
      validateBoot([featureWithRef({ keys: { mail: "shop:host.mail" }, otherwise: "" })]),
    ).toThrow(/empty otherwise text/);
    expect(() =>
      validateBoot([featureWithRef({ keys: { mail: "" }, otherwise: "shop:host" })]),
    ).toThrow(/maps value "mail" to an empty text/);
  });
});

describe("actionForm preview extras", () => {
  const nameList = { field: "items", columns: [{ field: "name", label: "shop:preview.name" }] };

  test("list emptyText as text or false passes, an empty string is rejected", () => {
    for (const emptyText of ["shop:preview.none", false]) {
      expect(() =>
        validateBoot([
          featureWithPreview({
            ...FULL_PREVIEW,
            list: { ...nameList, emptyText, showHeader: false },
          }),
        ]),
      ).not.toThrow();
    }
    expect(() =>
      validateBoot([featureWithPreview({ ...FULL_PREVIEW, list: { ...nameList, emptyText: "" } })]),
    ).toThrow(/emptyText is an empty or whitespace-only string/);
    expect(() =>
      validateBoot([
        featureWithPreview({ ...FULL_PREVIEW, list: { ...nameList, emptyText: "  " } }),
      ]),
    ).toThrow(/emptyText is an empty or whitespace-only string/);
  });

  test("a select column needs options, and options need a select column", () => {
    const withColumn = (column: unknown) =>
      featureWithPreview({
        ...FULL_PREVIEW,
        list: { field: "items", columns: [column], showHeader: false },
      });
    const options = [{ value: "open", label: "shop:status.open", tone: "warn" }];
    expect(() =>
      validateBoot([
        withColumn({ field: "kind", label: "shop:preview.kind", type: "select", options }),
      ]),
    ).not.toThrow();
    expect(() =>
      validateBoot([withColumn({ field: "kind", label: "shop:preview.kind", type: "select" })]),
    ).toThrow(/needs at least one/);
    expect(() =>
      validateBoot([withColumn({ field: "kind", label: "shop:preview.kind", options })]),
    ).toThrow(/options belong to a select column/);
  });

  test("lockedWhileIncomplete needs a reason key", () => {
    expect(() =>
      validateBoot([
        featureWithPreview({
          ...FULL_PREVIEW,
          lockedWhileIncomplete: { reasonI18nKey: "shop:preview.locked" },
        }),
      ]),
    ).not.toThrow();
    expect(() =>
      validateBoot([
        featureWithPreview({ ...FULL_PREVIEW, lockedWhileIncomplete: { reasonI18nKey: "" } }),
      ]),
    ).toThrow(/lockedWhileIncomplete needs reasonI18nKey/);
  });

  test("bannerAction without bannerField is rejected", () => {
    expect(() =>
      validateBoot([
        featureWithPreview({
          ...FULL_PREVIEW,
          bannerAction: { screen: "set-status", label: "shop:preview.open" },
        }),
      ]),
    ).toThrow(/bannerAction without bannerField/);
  });

  test("bannerAction must target a registered screen", () => {
    expect(() =>
      validateBoot([
        featureWithPreview({
          ...FULL_PREVIEW,
          bannerField: "banner",
          bannerAction: { screen: "set-status", label: "shop:preview.open" },
        }),
      ]),
    ).not.toThrow();
    expect(() =>
      validateBoot([
        featureWithPreview({
          ...FULL_PREVIEW,
          bannerField: "banner",
          bannerAction: { screen: "nowhere", label: "shop:preview.open" },
        }),
      ]),
    ).toThrow(/preview\.bannerAction/);
  });
});

describe("actionForm typeToConfirm", () => {
  function featureWithTypeToConfirm(
    typeToConfirm: unknown,
    layoutFields: readonly unknown[] = ["status", "count", "confirmName"],
  ) {
    return defineFeature("shop", (r) => {
      r.writeHandler({
        name: "item:set-status",
        schema: z.object({ status: z.string() }),
        handler: async () => ({ isSuccess: true as const, data: {} }),
        access: OPEN_TO_ALL,
      });
      r.screen({
        id: "set-status",
        type: "actionForm",
        handler: "shop:write:item:set-status",
        fields: {
          status: { type: "text" },
          count: { type: "number" },
          confirmName: { type: "text" },
        },
        layout: { sections: [{ title: "Status", fields: layoutFields }] },
        typeToConfirm,
      } as never);
    });
  }

  test("a fixed text or an existing field passes", () => {
    expect(() => validateBoot([featureWithTypeToConfirm("DELETE")])).not.toThrow();
    expect(() => validateBoot([featureWithTypeToConfirm({ field: "status" })])).not.toThrow();
  });

  test("an empty text is rejected", () => {
    expect(() => validateBoot([featureWithTypeToConfirm("")])).toThrow(
      /typeToConfirm is an empty or whitespace-only string/,
    );
  });

  test("an unknown field is rejected with the form fields", () => {
    expect(() => validateBoot([featureWithTypeToConfirm({ field: "nope" })])).toThrow(
      /typeToConfirm names field "nope".*Form fields: confirmName, count, status/,
    );
  });

  test("inputField must be an existing text field", () => {
    expect(() =>
      validateBoot([featureWithTypeToConfirm({ field: "status", inputField: "count" })]),
    ).toThrow(/inputField "count" has type "number"/);
    expect(() =>
      validateBoot([featureWithTypeToConfirm({ field: "status", inputField: "nope" })]),
    ).toThrow(/inputField "nope" is not a field of the form/);
    expect(() =>
      validateBoot([featureWithTypeToConfirm({ field: "status", inputField: "confirmName" })]),
    ).not.toThrow();
  });

  test("inputField equal to field is rejected: the value would confirm itself", () => {
    expect(() =>
      validateBoot([featureWithTypeToConfirm({ field: "status", inputField: "status" })]),
    ).toThrow(/uses "status" as field and as inputField/);
  });

  test("inputField must be shown as an editable field in the layout", () => {
    const typeToConfirm = { field: "status", inputField: "confirmName" };
    expect(() =>
      validateBoot([featureWithTypeToConfirm(typeToConfirm, ["status", "count"])]),
    ).toThrow(/inputField "confirmName" is not shown as an editable field/);
    expect(() =>
      validateBoot([
        featureWithTypeToConfirm(typeToConfirm, [
          "status",
          { field: "confirmName", readOnly: true },
        ]),
      ]),
    ).toThrow(/inputField "confirmName" is not shown as an editable field/);
    expect(() =>
      validateBoot([
        featureWithTypeToConfirm(typeToConfirm, [
          "status",
          { field: "confirmName", visible: false },
        ]),
      ]),
    ).toThrow(/inputField "confirmName" is not shown as an editable field/);
  });

  test("a whitespace-only text is rejected", () => {
    expect(() => validateBoot([featureWithTypeToConfirm("   ")])).toThrow(
      /typeToConfirm is an empty or whitespace-only string/,
    );
  });

  test("a field that is not text is rejected", () => {
    expect(() => validateBoot([featureWithTypeToConfirm({ field: "count" })])).toThrow(
      /typeToConfirm names field "count" of type "number"/,
    );
  });
});
