import { describe, expect, test } from "bun:test";
import type { RelatedListToolbarAction } from "@cosmicdrift/kumiko-types/screen";
import * as z from "zod";
import { defineFeature } from "../define-feature.ts";
import type { ActionFormScreenDefinition, ScreenDefinition } from "../types/screen.ts";
import { appSchemaOf, featureOf } from "./_schema-fixtures.ts";
import { editScreen, listScreen, projectionDetail, textEntity } from "./boot-fixtures.ts";

const navigateTo = <const TExtra extends object>(screen: string, extra: TExtra) =>
  ({ kind: "navigate", id: `to-${screen}`, label: "Open", screen, ...extra }) as const;
const map = (keys: Record<string, string>) => ({ params: { map: keys } });
const pick = (...keys: string[]) => ({ params: { pick: keys } });

function actionForm(
  id: string,
  fields: readonly string[],
  rest: Partial<ActionFormScreenDefinition> = {},
): ActionFormScreenDefinition {
  return {
    id,
    type: "actionForm",
    handler: "leases:write:check",
    fields: Object.fromEntries(fields.map((field) => [field, { type: "text" }])),
    layout: { sections: [{ fields }] },
    ...rest,
  };
}

const itemCreate = editScreen("target", "item", ["leaseId", "note"]);
const leaseEdit = (id: string, ...actions: ReturnType<typeof navigateTo>[]) =>
  editScreen(id, "lease", ["name", "iban"], { actions });
const leaseList = (...rowActions: ReturnType<typeof navigateTo>[]) =>
  listScreen("lease-list", "lease", ["name"], { rowActions });
const leaseDetail = (rest: Parameters<typeof projectionDetail>[3]) =>
  projectionDetail("lease-detail", "leases:query:lease:detail", ["name"], rest);
const itemsWith = (action: object, rest: object = {}) =>
  leaseDetail({
    layout: {
      sections: [
        {
          kind: "relatedList",
          title: "Items",
          query: "leases:query:lease:items",
          columns: ["name"],
          toolbarActions: [navigateTo("target", action) as RelatedListToolbarAction],
          ...rest,
        },
      ],
    },
  });

/** What the screen "target" of feature "leases" may take from the URL, given who navigates to it. */
function prefillOf(target: ScreenDefinition, own: ScreenDefinition[], other?: ScreenDefinition) {
  const leases = defineFeature("leases", (r) => {
    r.entity(textEntity("lease", ["name", "iban"]));
    r.entity(textEntity("item", ["leaseId", "note"]));
    for (const screen of [...own, target]) r.screen(screen);
  });
  const billing = defineFeature("billing", (r) => {
    r.entity(textEntity("invoice", ["payee"]));
    if (other) r.screen(other);
  });
  const { screens } = featureOf(appSchemaOf([leases, billing]), "leases");
  return screens.find((screen) => screen.id === "target");
}

describe("buildAppSchema — urlPrefillFields", () => {
  const payment = actionForm("target", ["name", "partyId", "iban"], { urlPrefillFields: ["iban"] });
  const invoiceList = (screen: string) =>
    listScreen("invoice-list", "invoice", ["payee"], {
      rowActions: [navigateTo(screen, map({ invoiceId: "id" }))],
    });
  const codeForm = actionForm("target", ["code", "name"]);
  const redirect = { screen: "target", searchParams: { code: "code" } };

  test.each<[string, ScreenDefinition, ScreenDefinition[], string[]]>([
    [
      "a create form gets exactly the declared params keys of row actions and metrics",
      itemCreate,
      [
        leaseList(navigateTo("target", map({ leaseId: "id" }))),
        leaseDetail({
          metrics: [
            {
              field: "openItems",
              label: "items",
              navigate: { screen: "target", params: { map: { note: "summary" } } },
            },
          ],
        }),
      ],
      ["leaseId", "note"],
    ],
    [
      "a form only drawer params target gets an empty list",
      actionForm("target", ["note"]),
      [
        listScreen("lease-list", "lease", ["name"], {
          rowActions: [
            { kind: "drawer", id: "note", label: "note", screen: "target", ...pick("note") },
          ],
        }),
      ],
      [],
    ],
    [
      "an entityEdit action into another entity opens create",
      itemCreate,
      [leaseEdit("lease-edit", navigateTo("target", pick("name")))],
      ["name"],
    ],
    [
      "a relatedList toolbarAction's params.map",
      itemCreate,
      [itemsWith(map({ leaseId: "id" }))],
      ["leaseId"],
    ],
    ["a toolbarAction without params adds the parent id", itemCreate, [itemsWith({})], ["id"]],
    [
      "a toolbarAction without params uses the section's parentParam",
      itemCreate,
      [itemsWith({}, { parentParam: "customParentId" })],
      ["customParentId"],
    ],
    [
      "a toolbarAction without params prefers parentFilter.field over parentParam",
      itemCreate,
      [itemsWith({}, { parentParam: "ignored", parentFilter: { field: "leaseRef" } })],
      ["leaseRef"],
    ],
    [
      "a steps action's params.map",
      itemCreate,
      [
        leaseDetail({
          steps: { field: "next", actions: [navigateTo("target", map({ stepRef: "id" }))] },
        }),
      ],
      ["stepRef"],
    ],
    [
      "a banner action's params.map",
      itemCreate,
      [
        leaseDetail({
          banner: { field: "notice", actions: [navigateTo("target", map({ bannerRef: "id" }))] },
        }),
      ],
      ["bannerRef"],
    ],
    [
      "a handOff redirect prefills only what it writes",
      codeForm,
      [actionForm("step-one", ["code"], { redirect: { ...redirect, handOff: true } })],
      ["code"],
    ],
    [
      "a redirect without handOff prefills nothing",
      codeForm,
      [actionForm("step-one", ["code"], { redirect })],
      [],
    ],
    [
      "the redirecting form itself gets nothing",
      actionForm("target", ["code"], {
        redirect: { screen: "step-two", handOff: true, searchParams: { code: "code" } },
      }),
      [actionForm("step-two", ["code"])],
      [],
    ],
    [
      "only the field named in linkPrefillFields may be filled from a link",
      actionForm("target", ["userCode", "name"], { linkPrefillFields: ["userCode"] }),
      [],
      ["userCode"],
    ],
  ])("%s", (_name, target, own, expected) => {
    expect(prefillOf(target, own)).toHaveProperty("urlPrefillFields", expected);
  });

  test.each<[string, ScreenDefinition, ScreenDefinition[], string[], ScreenDefinition]>([
    [
      "a form unions several sources, a cross-feature QN included; the authored list is overwritten",
      payment,
      [
        leaseList(navigateTo("target", pick("name"))),
        leaseEdit("lease-edit", navigateTo("target", map({ partyId: "id" }))),
      ],
      ["invoiceId", "name", "partyId"],
      invoiceList("leases:screen:target"),
    ],
    [
      "a same-entity target, also from another feature, opens in update mode without prefill",
      leaseEdit("target"),
      [leaseList(navigateTo("target", pick("iban")))],
      [],
      listScreen("lease-report", "lease", ["name"], {
        rowActions: [navigateTo("leases:screen:target", pick("iban"))],
      }),
    ],
  ])("with a second feature: %s", (_name, target, own, expected, other) => {
    expect(prefillOf(target, own, other)).toHaveProperty("urlPrefillFields", expected);
  });

  test("non-form screens carry no urlPrefillFields", () => {
    expect(prefillOf(listScreen("target", "lease", ["name"]), [])).not.toHaveProperty(
      "urlPrefillFields",
    );
  });
});

describe("the app schema tells a screen that its handler returns a secret", () => {
  test.each<["actionForm" | "secretMint", true | undefined]>([
    ["actionForm", true],
    ["actionForm", undefined],
    ["secretMint", true],
  ])("%s with returnsSecret %s", (type, returnsSecret) => {
    const feature = defineFeature("leases", (r) => {
      r.writeHandler({
        name: "check",
        schema: z.object({}),
        access: { roles: ["Admin"] },
        ...(returnsSecret && { returnsSecret }),
        handler: async () => ({ isSuccess: true, data: {} }),
      });
      const { id, handler, fields, layout } = actionForm("mint", ["name"]);
      const reveal = { fields: [{ field: "token", label: "Token" }] };
      const base = { id, handler, fields, layout };
      r.screen(type === "actionForm" ? { ...base, type } : { ...base, type, reveal });
    });
    const screen = appSchemaOf([feature]).features[0]?.screens[0];
    expect(screen && "returnsSecret" in screen).toBe(returnsSecret === true);
  });
});
