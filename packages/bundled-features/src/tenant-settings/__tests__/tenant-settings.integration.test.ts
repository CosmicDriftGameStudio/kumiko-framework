// Package-level cases the recipe does NOT cover: unknown field at define time, a missing
// tenant-settings mount fails loud when currency is omitted, and who may read the currency.

import { describe, expect, test } from "bun:test";
import {
  createConfigAccessorFactory,
  createConfigFeature,
  createConfigResolver,
} from "@cosmicdrift/kumiko-bundled-features/config";
import { buildEntityTable, selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createMoneyField,
  createSelectField,
  createTextField,
  defineFeature,
  type FeatureDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { TenantSettingsConfig } from "../constants.ts";
import { createTenantSettingsFeature } from "../feature.ts";
import { defineCreateWithTenantDefaults } from "../tenant-defaults.ts";

const { admin, user } = TestUsers;
const access = { roles: ["Admin"] };
const title = createTextField({ required: true, personal: false, reason: "is_business_data" });

const invoiceEntity = createEntity({
  name: "invoice",
  table: "read_invoices",
  fields: {
    title,
    amount: createMoneyField({ required: true }),
    language: createSelectField({ options: ["en", "de"] as const }),
  },
});
const noteEntity = createEntity({
  name: "note",
  table: "read_tenant_default_notes",
  fields: { title },
});

const documentsFeature = defineFeature("documents", (r) => {
  r.entity(invoiceEntity);
  r.entity(noteEntity);
  r.writeHandler(
    defineCreateWithTenantDefaults("invoice", invoiceEntity, {
      access,
      currencyFields: ["amount"],
      localeField: "language",
    }),
  );
  r.writeHandler(defineCreateWithTenantDefaults("note", noteEntity, { access }));
});

const stackWithConfigAnd = (feature: FeatureDefinition) =>
  setupTestStackForSuite(() => {
    const configResolver = createConfigResolver();
    return {
      features: [createConfigFeature(), feature],
      extraContext: ({ registry }) => ({
        configResolver,
        configAccessorFactory: createConfigAccessorFactory(registry, configResolver),
      }),
    };
  });

test.each([
  { kind: "currency", options: { currencyFields: ["notARealField"] }, unknown: "notARealField" },
  { kind: "locale", options: { localeField: "languge" }, unknown: "languge" },
])("defineCreateWithTenantDefaults throws on an unknown $kind field", ({ options, unknown }) => {
  expect(() =>
    defineCreateWithTenantDefaults("invoice", invoiceEntity, { access, ...options }),
  ).toThrow(`unknown field "${unknown}"`);
});

describe("without tenant-settings mount", () => {
  const stack = stackWithConfigAnd(documentsFeature);

  test("omitting money.currency fails loud (no silent feature-default fill)", async () => {
    const invoice = { title: "Invoice", amount: { amount: 1000 } };
    const error = await stack.http.writeErr("documents:write:invoice:create", invoice, admin);
    expect(error.httpStatus).toBeGreaterThanOrEqual(400);
  });

  test("an ordinary user's id is ignored, the row gets a generated id", async () => {
    const id = "5f0c7a4e-8a1b-4c55-9d3e-1a2b3c4d5e6f";
    await stack.http.writeOk("documents:write:note:create", { id, title: "hello" }, admin);
    const rows = await selectMany(stack.db, buildEntityTable(noteEntity));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.["id"]).not.toBe(id);
  });
});

describe("with tenant-settings", () => {
  const stack = stackWithConfigAnd(createTenantSettingsFeature({ defaultCurrency: "GBP" }));

  // The renderer resolves `currency: { kind: "tenant" }` of a money field through this query.
  test("a user who is no admin can read the currency via config:query:values", async () => {
    const values = await stack.http.queryOk<Record<string, { value: unknown }>>(
      "config:query:values",
      {},
      user,
    );
    expect(values[TenantSettingsConfig.currency]?.value).toBe("GBP");
  });
});
