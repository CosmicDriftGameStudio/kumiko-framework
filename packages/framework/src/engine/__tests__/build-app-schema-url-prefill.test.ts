import { describe, expect, test } from "bun:test";
import { buildAppSchema } from "../build-app-schema.ts";
import { defineFeature } from "../define-feature.ts";
import { createRegistry } from "../registry.ts";
import type { EntityDefinition } from "../types/fields.ts";
import type { ScreenDefinition } from "../types/screen.ts";
import { listScreen } from "./boot-fixtures.ts";

const TEXT = { type: "text" } as const;

function entity(name: string, ...fields: string[]): EntityDefinition {
  return {
    name,
    fields: Object.fromEntries(fields.map((field) => [field, TEXT])),
  } as unknown as EntityDefinition;
}

const navigate = <const TExtra extends object>(id: string, screen: string, extra: TExtra) =>
  ({ kind: "navigate", id, label: id, screen, ...extra }) as const;

const relatedItems = <const TExtra extends object>(extra: TExtra) =>
  ({
    kind: "relatedList",
    title: "Items",
    query: "leases:query:lease:items",
    columns: ["name"],
    ...extra,
  }) as const;

const leasesFeature = defineFeature("leases", (r) => {
  r.entity(entity("lease", "name", "iban"));
  r.entity(entity("item", "leaseId", "note"));
  r.screen(
    listScreen("lease-list", "lease", ["name"], {
      rowActions: [
        navigate("add-item", "item-create", { params: { map: { leaseId: "id" } } }),
        navigate("pay", "record-payment", { params: { pick: ["name"] } }),
        navigate("edit", "lease-edit", { params: { pick: ["iban"] } }),
        {
          kind: "drawer",
          id: "note",
          label: "note",
          screen: "drawer-only-form",
          params: { pick: ["note"] },
        },
      ],
    }),
  );
  r.screen({
    id: "lease-edit",
    type: "entityEdit",
    entity: "lease",
    layout: { sections: [{ title: "x", fields: ["name", "iban"] }] },
    actions: [
      navigate("item-from-lease", "item-from-lease", { params: { pick: ["name"] } }),
      navigate("pay-party", "record-payment", { params: { map: { partyId: "id" } } }),
    ],
  });
  r.screen({
    id: "lease-detail",
    type: "projectionDetail",
    query: "leases:query:lease:detail",
    layout: {
      sections: [
        relatedItems({
          toolbarActions: [
            navigate("quick-note", "item-toolbar-note", { params: { map: { leaseId: "id" } } }),
            navigate("silent-add", "item-toolbar-silent", {}),
          ],
        }),
        relatedItems({
          parentParam: "customParentId",
          toolbarActions: [navigate("silent-add-custom", "item-toolbar-custom-parent", {})],
        }),
        relatedItems({
          parentParam: "ignoredParentParam",
          parentFilter: { field: "leaseRef" },
          toolbarActions: [navigate("silent-add-filter-field", "item-toolbar-filter-field", {})],
        }),
      ],
    },
    steps: {
      field: "nextSteps",
      actions: [navigate("step-note", "item-from-step", { params: { map: { stepRef: "id" } } })],
    },
    banner: {
      field: "notice",
      actions: [
        navigate("banner-note", "item-from-banner", { params: { map: { bannerRef: "id" } } }),
      ],
    },
    metrics: [
      {
        field: "openItems",
        label: "items",
        navigate: { screen: "item-create", params: { map: { note: "summary" } } },
      },
    ],
  });
  for (const id of [
    "item-create",
    "item-from-lease",
    "item-toolbar-note",
    "item-toolbar-silent",
    "item-toolbar-custom-parent",
    "item-toolbar-filter-field",
    "item-from-step",
    "item-from-banner",
  ]) {
    r.screen({
      id,
      type: "entityEdit",
      entity: "item",
      layout: { sections: [{ title: "x", fields: ["leaseId", "note"] }] },
    });
  }
  r.screen({
    id: "record-payment",
    type: "actionForm",
    handler: "leases:write:payment:record",
    fields: { name: TEXT, partyId: TEXT, iban: TEXT },
    layout: { sections: [{ title: "x", fields: ["name", "partyId", "iban"] }] },
    urlPrefillFields: ["iban"],
  } as ScreenDefinition);
  r.screen({
    id: "drawer-only-form",
    type: "actionForm",
    handler: "leases:write:item:note",
    fields: { note: TEXT },
    layout: { sections: [{ title: "x", fields: ["note"] }] },
  });
});

const billingFeature = defineFeature("billing", (r) => {
  r.entity(entity("invoice", "payee"));
  r.screen(
    listScreen("invoice-list", "invoice", ["payee"], {
      rowActions: [
        navigate("pay", "record-payment", { params: { map: { name: "payee" } } }),
        navigate("pay-by-qn", "leases:screen:record-payment", {
          params: { map: { invoiceId: "id" } },
        }),
      ],
    }),
  );
});

const leaseReportFeature = defineFeature("lease-reports", (r) => {
  r.screen(
    listScreen("lease-report", "lease", ["name"], {
      rowActions: [navigate("open-lease", "lease-edit", { params: { pick: ["iban"] } })],
    }),
  );
});

const twoStepFeature = defineFeature("two-step", (r) => {
  const form = (id: string, redirect?: { screen: string; handOff?: true }) =>
    r.screen({
      id,
      type: "actionForm",
      handler: "two-step:write:check",
      fields: { code: TEXT },
      layout: { sections: [{ fields: ["code"] }] },
      ...(redirect && { redirect: { ...redirect, searchParams: { code: "code" } } }),
    });
  form("step-one", { screen: "step-two", handOff: true });
  form("plain-one", { screen: "plain-two" });
  form("plain-two");
  // "name" stays out of the prefill: the redirect does not write it.
  r.screen({
    id: "step-two",
    type: "actionForm",
    handler: "two-step:write:check",
    fields: { code: TEXT, name: TEXT },
    layout: { sections: [{ fields: ["code", "name"] }] },
  });
});

const linkFeature = defineFeature("link-form", (r) => {
  r.screen({
    id: "pair",
    type: "actionForm",
    handler: "link-form:write:check",
    fields: { userCode: TEXT, name: TEXT },
    layout: { sections: [{ fields: ["userCode", "name"] }] },
    linkPrefillFields: ["userCode"],
  });
});

function urlPrefillFieldsOf(
  features: Parameters<typeof createRegistry>[0],
  featureName: string,
  screenId: string,
): unknown {
  const app = buildAppSchema(createRegistry(features));
  const screen = app.features
    .find((f) => f.featureName === featureName)
    ?.screens.find((s) => s.id.endsWith(`:${screenId}`) || s.id === screenId);
  if (screen === undefined) throw new Error(`screen ${featureName}/${screenId} not projected`);
  return "urlPrefillFields" in screen ? screen.urlPrefillFields : undefined;
}

const leaseApp = [leasesFeature, billingFeature, leaseReportFeature];

describe("buildAppSchema — urlPrefillFields derived from navigate params", () => {
  test.each<[string, string, string[] | undefined]>([
    [
      "a cross-entity entityEdit-create target gets exactly the declared params keys",
      "item-create",
      ["leaseId", "note"],
    ],
    // The authored ["iban"] is overwritten.
    [
      "keys from several sources and features are unioned, a cross-feature QN target included",
      "record-payment",
      ["invoiceId", "name", "partyId"],
    ],
    ["a form only drawer params target gets an empty list", "drawer-only-form", []],
    ["a same-entity entityEdit target opens in update mode without prefill", "lease-edit", []],
    ["non-form screens carry no urlPrefillFields", "lease-list", undefined],
    ["a relatedList toolbarAction's params.map target", "item-toolbar-note", ["leaseId"]],
    ["a toolbarAction without params adds the implicit parent id", "item-toolbar-silent", ["id"]],
    [
      "a toolbarAction without params uses the section's parentParam",
      "item-toolbar-custom-parent",
      ["customParentId"],
    ],
    [
      "a toolbarAction without params prefers parentFilter.field over parentParam",
      "item-toolbar-filter-field",
      ["leaseRef"],
    ],
    ["a same-entity rowAction from another feature still means update mode", "lease-edit", []],
    ["an entityEdit action into another entity opens create", "item-from-lease", ["name"]],
    ["a steps action's params.map target", "item-from-step", ["stepRef"]],
    ["a banner action's params.map target", "item-from-banner", ["bannerRef"]],
  ])("%s", (_name, screenId, expected) => {
    expect(urlPrefillFieldsOf(leaseApp, "leases", screenId)).toEqual(expected);
  });
});

describe("buildAppSchema — urlPrefillFields from actionForm redirect and linkPrefillFields", () => {
  test.each<[string, string[]]>([
    ["step-two", ["code"]],
    ["step-one", []],
    ["plain-two", []],
  ])("only a handOff redirect target may prefill what the redirect writes: %s", (id, expected) => {
    expect(urlPrefillFieldsOf([twoStepFeature], "two-step", id)).toEqual(expected);
  });

  test("only the field named in linkPrefillFields may be filled from a link", () => {
    expect(urlPrefillFieldsOf([linkFeature], "link-form", "pair")).toEqual(["userCode"]);
  });
});
