import { describe, expect, test } from "bun:test";
import * as z from "zod";
import { defineFeature } from "../define-feature.ts";
import {
  listScreen,
  projectionDetail,
  projectionList,
  textEntity,
  validateBoot,
} from "./boot-fixtures.ts";

const openToAllAccess = {
  access: { openToAll: { reason: "test handler callable by any signed-in test user" } },
};

const stub = (name: string, result: Record<string, unknown>) => ({
  name,
  schema: z.object({}),
  handler: async () => result,
  ...openToAllAccess,
});
const emptyRows = (name: string) => stub(name, { rows: [], nextCursor: null });

type Columns = Parameters<typeof projectionList>[2];

const owners = defineFeature("owners", (r) => {
  r.entity(textEntity("owner", ["name"], "Owners"));
});

function ledgerList(columns: Columns, { withTenant = false } = {}) {
  return defineFeature("ledger", (r) => {
    if (withTenant) r.entity(textEntity("tenant", ["name"], "Tenants"));
    r.queryHandler(emptyRows("schedule:list"));
    r.screen(projectionList("schedule-list", "ledger:query:schedule:list", columns));
  });
}

type DetailSection = Parameters<typeof projectionDetail>[3];

function rentDetail(layout: NonNullable<DetailSection>["layout"]) {
  return defineFeature("app", (r) => {
    r.queryHandler(stub("rent:detail", { description: "x" }));
    r.queryHandler(emptyRows("rent:payments"));
    r.screen(projectionDetail("rent-detail", "app:query:rent:detail", [], { layout }));
  });
}

// A refEntity typo or an unmounted target feature would otherwise only break at render time.
describe("validateBoot refEntity targets", () => {
  test("projectionList column with a typo'd refEntity throws", () => {
    const columns = [{ field: "tenantId", refEntity: "tenat" }];
    expect(() => validateBoot([ledgerList(columns, { withTenant: true })])).toThrow(
      /column "tenantId" \(refEntity\) targets entity "tenat", which does not resolve to a registered entity\. Known entities in feature "ledger": tenant\./,
    );
  });

  test("projectionList column refEntity targeting an unmounted feature names that feature", () => {
    const feature = ledgerList([{ field: "ownerId", refEntity: "owners:owner" }]);
    expect(() => validateBoot([feature])).toThrow(
      /column "ownerId" \(refEntity\) targets entity "owners:owner", but feature "owners" is not mounted.*r\.requires\(\{ features: \["owners"\] \}\)/,
    );
  });

  test("projectionList refEntity typo on a mounted feature lists that feature's entities", () => {
    const feature = ledgerList([{ field: "ownerId", refEntity: "owners:ownr" }]);
    expect(() => validateBoot([feature, owners])).toThrow(
      /targets entity "owners:ownr".*Known entities in feature "owners": owner\./,
    );
  });

  test("projectionDetail relatedList column with an unknown refEntity throws", () => {
    const feature = rentDetail({
      sections: [
        {
          kind: "relatedList",
          title: "Payments",
          query: "app:query:rent:payments",
          columns: [{ field: "payerId", refEntity: "payer" }],
        },
      ],
    });
    expect(() => validateBoot([feature])).toThrow(
      /section "Payments" \(relatedList\) column "payerId" \(refEntity\) targets entity "payer", which does not resolve to a registered entity/,
    );
  });

  test("projectionDetail field-section field with an unknown refEntity throws", () => {
    const fields = [{ field: "ownerId", refEntity: "owner" }];
    const feature = rentDetail({ sections: [{ id: "overview", title: "Overview", fields }] });
    expect(() => validateBoot([feature])).toThrow(
      /field "ownerId" \(refEntity\) targets entity "owner", which does not resolve to a registered entity/,
    );
  });

  test("same-feature shorthand and cross-feature refEntity targets pass boot", () => {
    const columns = [
      { field: "tenantId", refEntity: "tenant" },
      { field: "ownerId", refEntity: "owners:owner" },
    ];
    const feature = ledgerList(columns, { withTenant: true });
    expect(() => validateBoot([feature, owners])).not.toThrow();
  });

  test("entityList column with a typo'd refEntity throws", () => {
    const feature = defineFeature("ledger", (r) => {
      r.entity(textEntity("tenant", ["ownerId"], "Tenants"));
      r.screen(
        listScreen("tenant-list", "tenant", [{ field: "ownerId", refEntity: "owners:ownr" }]),
      );
    });
    expect(() => validateBoot([feature])).toThrow(
      /Screen "tenant-list" \(entityList\) column "ownerId" \(refEntity\) targets entity "owners:ownr"/,
    );
  });

  test("dashboard list-panel column with a typo'd refEntity throws, a valid one boots", () => {
    const build = (refEntity: string) =>
      defineFeature("ledger", (r) => {
        r.entity(textEntity("tenant", ["name"], "Tenants"));
        r.queryHandler({
          name: "schedule:list",
          schema: z.object({}),
          handler: async () => ({ rows: [], nextCursor: null }),
          ...openToAllAccess,
        });
        r.screen({
          id: "overview",
          type: "dashboard",
          panels: [
            {
              kind: "list",
              id: "schedule",
              label: "ledger:dashboard:panel:schedule",
              query: "ledger:query:schedule:list",
              columns: [{ field: "tenantId", refEntity }],
            },
          ],
        });
        r.translations({
          keys: {
            "screen:overview.title": { de: "Übersicht", en: "Overview" },
            "ledger:dashboard:panel:schedule": { de: "Plan", en: "Schedule" },
          },
        });
      });
    expect(() => validateBoot([build("tenat")])).toThrow(
      /list-panel "schedule" column "tenantId" \(refEntity\) targets entity "tenat"/,
    );
    expect(() => validateBoot([build("tenant")])).not.toThrow();
  });
});
