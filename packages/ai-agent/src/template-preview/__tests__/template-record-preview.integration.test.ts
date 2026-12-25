// kumiko-lint-ignore-file test-length existing suite, predates the test-length budget
// A template preview with the values of one real record. Everything runs through
// the real stack (HTTP, the real template-resolver preview and mail renderer); the template comes from the
// notification's own declared text, seeded the way the boot seed does it.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createRendererFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import { createRendererMailHtmlFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-mail-html";
import { createTemplateResolverFeature } from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { seedNotificationTemplates } from "@cosmicdrift/kumiko-bundled-features/template-resolver/seeding";
import { setupAppTestStack } from "@cosmicdrift/kumiko-dev-server/testing";
import {
  createDateField,
  createEntity,
  createMoneyField,
  createNumberField,
  createSelectField,
  createTextField,
  defineFeature,
  templateVariable,
} from "@cosmicdrift/kumiko-framework/engine";
import { createTestUser, testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { type TestStack, unsafeCreateEntityTable } from "@cosmicdrift/kumiko-testing/stack";
import { createTemplateRecordPreviewFeature } from "../index.ts";

const LOCALE = "de";
const INVOICE_SLUG = "invoicing:notify:invoice-issued";
const CUSTOMER_SLUG = "invoicing:notify:customer-welcome";
const PLAIN_SLUG = "invoicing:notify:invoice-reminder";
const OFFER_SLUG = "invoicing:notify:offer-sent";
const RECORDS_QN = "template-record-preview:query:records";
const PREVIEW_RECORD_QN = "template-record-preview:query:preview-record";
const RECORD_VARIABLES_QN = "template-record-preview:query:record-variables";
const INVOICE_CREATE_QN = "invoicing:write:invoice:create";

const invoiceEntity = createEntity({
  name: "invoice",
  table: "template_preview_invoices",
  fields: {
    number: createTextField({
      required: true,
      searchable: true,
      personal: false,
      reason: "test_fixture",
    }),
    amount: createNumberField({ required: true }),
    dueDate: createDateField({ required: true }),
  },
});

const customerEntity = createEntity({
  name: "customer",
  table: "template_preview_customers",
  fields: {
    name: createTextField({ required: true, personal: "self", find: "none" }),
    tier: createSelectField({ options: ["standard", "premium"] as const, required: true }),
  },
});

const productEntity = createEntity({
  name: "product",
  table: "template_preview_products",
  fields: {
    price: createMoneyField({ required: true }),
  },
});

const body = (variables: readonly string[]): string =>
  variables.map((name) => `<p><span data-variable="${name}"></span></p>`).join("");

const invoicingFeature = defineFeature("invoicing", (r) => {
  r.crud(invoiceEntity, {
    write: { access: { roles: ["TenantAdmin"] } },
    read: { access: { roles: ["User", "TenantAdmin"] } },
    verbs: { create: true, update: false, delete: false, restore: false, list: true, detail: true },
  });
  r.notification({
    name: "invoice-issued",
    variables: {
      number: templateVariable.text({ required: true }),
      amount: templateVariable.money({ required: true }),
      dueDate: templateVariable.date({ required: true }),
    },
    record: {
      entity: "invoice",
      map: { number: "number", amount: "amount", dueDate: "dueDate" },
    },
    template: { de: { body: body(["number", "amount", "dueDate"]) } },
    meta: { de: { subject: "Rechnung {{number}}" } },
  });
  r.crud(customerEntity, {
    write: { access: { roles: ["TenantAdmin"] } },
    read: { access: { roles: ["User", "TenantAdmin"] } },
    verbs: { create: true, update: false, delete: false, restore: false, list: true, detail: true },
  });
  r.notification({
    name: "customer-welcome",
    variables: { tier: templateVariable.text({ required: true }) },
    record: { entity: "customer", map: { tier: "tier" } },
    template: { de: { body: body(["tier"]) } },
    meta: { de: { subject: "Willkommen {{tier}}" } },
  });
  r.crud(productEntity, {
    write: { access: { roles: ["TenantAdmin"] } },
    read: { access: { roles: ["User", "TenantAdmin"] } },
    verbs: { create: true, update: false, delete: false, restore: false, list: true, detail: true },
  });
  r.notification({
    name: "offer-sent",
    variables: { price: templateVariable.money({ required: true }) },
    record: { entity: "product", map: { price: "price" } },
    template: { de: { body: body(["price"]) } },
    meta: { de: { subject: "Angebot" } },
  });
  r.notification({
    name: "invoice-reminder",
    variables: { number: templateVariable.text({ required: true }) },
    template: { de: { body: body(["number"]) } },
    meta: { de: { subject: "Erinnerung {{number}}" } },
  });
});

let stack: TestStack;

beforeAll(async () => {
  stack = await setupAppTestStack(
    [
      createTemplateResolverFeature(),
      createRendererFoundationFeature(),
      createRendererMailHtmlFeature(),
      createTemplateRecordPreviewFeature(),
      invoicingFeature,
    ],
    { includeBundled: false, presets: ["template-resolver"] },
  );
  await unsafeCreateEntityTable(stack.db, invoiceEntity);
  await unsafeCreateEntityTable(stack.db, customerEntity);
  await unsafeCreateEntityTable(stack.db, productEntity);
  await seedNotificationTemplates(stack.db, stack.registry);
});

afterAll(async () => {
  await stack.cleanup();
});

function userOf(tenantNumber: number, roles: readonly string[]) {
  return createTestUser({
    id: tenantNumber,
    tenantId: testTenantId(tenantNumber),
    roles: [...roles],
    locale: LOCALE,
  });
}

const adminOf = (tenantNumber: number) => userOf(tenantNumber, ["User", "TenantAdmin"]);

async function createInvoice(user: ReturnType<typeof adminOf>, number: string): Promise<string> {
  const created = await stack.http.writeOk<{ id: string }>(
    INVOICE_CREATE_QN,
    { number, amount: 129900, dueDate: "2026-11-14" },
    user,
  );
  return created.id;
}

type RecordsResult = {
  mapped: boolean;
  entity?: string;
  records?: readonly { id: string; label: string }[];
};

type PreviewResult = {
  entity: string;
  variables: Record<string, unknown>;
  preview: { subject?: string; html?: string; text?: string };
};

describe("template record preview", () => {
  test("lists the caller's records with a label, search narrows them", async () => {
    const admin = adminOf(76401);
    const first = await createInvoice(admin, "RE-2026-0142");
    await createInvoice(admin, "RE-2026-0200");

    const all = await stack.http.queryOk<RecordsResult>(RECORDS_QN, { slug: INVOICE_SLUG }, admin);
    expect(all.mapped).toBe(true);
    expect(all.entity).toBe("invoice");
    expect(all.records).toHaveLength(2);
    const listed = all.records?.find((record) => record.id === first);
    expect(listed?.label).toContain("RE-2026-0142");

    const narrowed = await stack.http.queryOk<RecordsResult>(
      RECORDS_QN,
      { slug: INVOICE_SLUG, search: "0200" },
      admin,
    );
    expect(narrowed.records?.map((record) => record.label.includes("RE-2026-0200"))).toEqual([
      true,
    ]);
  });

  test("a label shows neither personal fields nor the raw value of a select field", async () => {
    const admin = adminOf(76407);
    const created = await stack.http.writeOk<{ id: string }>(
      "invoicing:write:customer:create",
      { name: "Anna Beispiel", tier: "premium" },
      admin,
    );
    const result = await stack.http.queryOk<RecordsResult>(
      RECORDS_QN,
      { slug: CUSTOMER_SLUG },
      admin,
    );
    expect(result.records).toEqual([{ id: created.id, label: created.id }]);
  });

  test("renders the mail with the number, amount and due date of the real invoice", async () => {
    const admin = adminOf(76402);
    const id = await createInvoice(admin, "RE-2026-0142");

    const result = await stack.http.queryOk<PreviewResult>(
      PREVIEW_RECORD_QN,
      { slug: INVOICE_SLUG, locale: LOCALE, recordId: id },
      admin,
    );
    expect(result.entity).toBe("invoice");
    expect(result.variables).toEqual({
      number: "RE-2026-0142",
      amount: 129900,
      dueDate: "2026-11-14",
    });
    expect(result.preview.subject).toBe("Rechnung RE-2026-0142");
    expect(result.preview.text).toContain("RE-2026-0142");
    expect(result.preview.text).toMatch(/1\.299,00\s€/);
    expect(result.preview.text).toContain("14. November 2026");
    expect(result.preview.html).toContain("<p>14. November 2026</p>");
  });

  test("a money field of the record reaches the variables with its amount as a number", async () => {
    const admin = adminOf(76410);
    const product = await stack.http.writeOk<{ id: string }>(
      "invoicing:write:product:create",
      { price: { amount: 129900, currency: "EUR" } },
      admin,
    );

    const result = await stack.http.queryOk<PreviewResult>(
      PREVIEW_RECORD_QN,
      { slug: OFFER_SLUG, locale: LOCALE, recordId: product.id },
      admin,
    );
    expect(result.variables).toEqual({ price: { amount: 129900, currency: "EUR" } });
    expect(result.preview.text).toMatch(/1\.299,00\s€/);
  });

  test("the variables of a record come back mapped and unrendered", async () => {
    const admin = adminOf(76407);
    const id = await createInvoice(admin, "RE-2026-0200");

    const result = await stack.http.queryOk<{ entity: string; variables: Record<string, unknown> }>(
      RECORD_VARIABLES_QN,
      { slug: INVOICE_SLUG, recordId: id },
      admin,
    );
    expect(result).toEqual({
      entity: "invoice",
      variables: { number: "RE-2026-0200", amount: 129900, dueDate: "2026-11-14" },
    });
  });

  test("the variables of an invoice of another tenant are not found", async () => {
    const foreignId = await createInvoice(adminOf(76409), "RE-B-0002");
    const rejection = await stack.http.queryErr(
      RECORD_VARIABLES_QN,
      { slug: INVOICE_SLUG, recordId: foreignId },
      adminOf(76408),
    );
    expect(rejection.httpStatus).toBe(404);
  });

  test("an invoice of another tenant is not found", async () => {
    const tenantB = adminOf(76404);
    const foreignId = await createInvoice(tenantB, "RE-B-0001");

    const rejection = await stack.http.queryErr(
      PREVIEW_RECORD_QN,
      { slug: INVOICE_SLUG, locale: LOCALE, recordId: foreignId },
      adminOf(76403),
    );
    expect(rejection.httpStatus).toBe(404);

    const ownList = await stack.http.queryOk<RecordsResult>(
      RECORDS_QN,
      { slug: INVOICE_SLUG },
      adminOf(76403),
    );
    expect(ownList.records).toEqual([]);
  });

  test("a plain tenant user has no access", async () => {
    const plain = userOf(76405, ["User"]);
    const rejection = await stack.http.queryErr(RECORDS_QN, { slug: INVOICE_SLUG }, plain);
    expect(rejection.httpStatus).toBe(403);
    const previewRejection = await stack.http.queryErr(
      PREVIEW_RECORD_QN,
      { slug: INVOICE_SLUG, locale: LOCALE, recordId: crypto.randomUUID() },
      plain,
    );
    expect(previewRejection.httpStatus).toBe(403);
  });

  test("a notification without a record mapping lists nothing and refuses a preview", async () => {
    const admin = adminOf(76406);
    const list = await stack.http.queryOk<RecordsResult>(RECORDS_QN, { slug: PLAIN_SLUG }, admin);
    expect(list).toEqual({ mapped: false });

    const rejection = await stack.http.queryErr(
      PREVIEW_RECORD_QN,
      { slug: PLAIN_SLUG, locale: LOCALE, recordId: crypto.randomUUID() },
      admin,
    );
    expect(rejection.httpStatus).toBe(400);
    expect(rejection.code).toBe("validation_error");
  });
});
