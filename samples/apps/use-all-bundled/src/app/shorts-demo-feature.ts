// @runtime dev
//
// Dev-only stage for the recorded feature shorts "four-eyes" and "forget" (e2e/shorts). Like
// notes-feature.ts it stays out of APP_FEATURES: it only gives the bundled field-approval and
// crypto-shredding features real hosts to show. Nothing here ships to prod.

import { CRYPTO_SHREDDING_FEATURE_NAME } from "@cosmicdrift/kumiko-bundled-features/crypto-shredding";
import { FIELD_APPROVAL_FEATURE_NAME } from "@cosmicdrift/kumiko-bundled-features/field-approval";
import { ROLES } from "@cosmicdrift/kumiko-framework/auth";
import {
  createEntity,
  createTextField,
  defineFeature,
  defineWriteHandler,
  type EntityEditScreenDefinition,
  type EntityListScreenDefinition,
  EXT_USER_DATA,
  type FeatureDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import { NotFoundError, writeFailure } from "@cosmicdrift/kumiko-framework/errors";
import * as z from "zod";

export const SHORTS_DEMO_FEATURE = "shorts-demo";
export const ACCOUNTANT_ROLE = "Accountant";
export const SUPPLIER_ENTITY = "supplier";
export const CUSTOMER_ENTITY = "customer";
export const INVOICE_ENTITY = "customer-invoice";

// Roles the e2e seed route may assign besides its defaults, so the shorts can sign in as an accountant and a data protection officer.
export const SHORTS_STAGE_ROLES = [ACCOUNTANT_ROLE, ROLES.DataProtectionOfficer] as const;

const SUPPLIER_ACCESS = { roles: [ROLES.TenantAdmin, ACCOUNTANT_ROLE, ROLES.SystemAdmin] } as const;
const PRIVACY_ACCESS = {
  roles: [ROLES.TenantAdmin, ROLES.DataProtectionOfficer, ROLES.SystemAdmin],
} as const;
// Same roles as the bundled forget-subject command the erase handler dispatches to.
const ERASE_ACCESS = { roles: [ROLES.DataProtectionOfficer, ROLES.SystemAdmin] } as const;
const TENANT_ADMIN_WORKSPACE = ["admin-shell:workspace:tenant-admin"];

export const supplierEntity = createEntity({
  name: SUPPLIER_ENTITY,
  description:
    "A supplier whose bank details are payment relevant: only an accountant changes the IBAN directly, everyone else files a request that a second person approves.",
  table: "read_demo_suppliers",
  fields: {
    name: createTextField({
      required: true,
      maxLength: 120,
      sortable: true,
      personal: false,
      reason: "is_business_data",
    }),
    iban: createTextField({
      maxLength: 34,
      personal: "self",
      find: "secret",
      access: { approve: [ACCOUNTANT_ROLE], write: [ROLES.TenantAdmin, ACCOUNTANT_ROLE] },
    }),
  },
});

export const customerEntity = createEntity({
  name: CUSTOMER_ENTITY,
  description:
    "A private customer whose contact data is encrypted under the customer's own key; destroying that key makes it unreadable everywhere.",
  table: "read_demo_customers",
  fields: {
    name: createTextField({ required: true, maxLength: 120, personal: "self", find: "none" }),
    email: createTextField({
      required: true,
      format: "email",
      personal: "self",
      find: "none",
    }),
    phone: createTextField({ maxLength: 40, personal: "self", find: "none" }),
    city: createTextField({ personal: false, reason: "is_business_data", sortable: true }),
  },
});

// An invoice must be kept by law, so the row stays; the recipient it names is the customer's personal data.
export const invoiceEntity = createEntity({
  name: INVOICE_ENTITY,
  description:
    "An invoice kept for the legal retention period; its recipient name belongs to the customer and becomes unreadable when the customer's key is destroyed.",
  table: "read_demo_customer_invoices",
  fields: {
    number: createTextField({
      required: true,
      maxLength: 40,
      sortable: true,
      personal: false,
      reason: "is_business_data",
    }),
    amount: createTextField({
      required: true,
      maxLength: 20,
      personal: false,
      reason: "is_business_data",
    }),
    customerId: createTextField({ required: true, personal: "ref" }),
    recipient: createTextField({
      required: true,
      maxLength: 120,
      personal: { of: "customerId" },
      find: "none",
    }),
  },
});

const supplierListScreen: EntityListScreenDefinition = {
  id: "supplier-list",
  type: "entityList",
  entity: SUPPLIER_ENTITY,
  columns: ["name", "iban"],
  defaultSort: { field: "name", dir: "asc" },
  rowActions: [
    {
      kind: "navigate",
      id: "edit",
      label: "shorts-demo:actions.edit",
      screen: "supplier-edit",
      entityId: "id",
      rowClick: true,
    },
  ],
  access: SUPPLIER_ACCESS,
};

const supplierEditScreen: EntityEditScreenDefinition = {
  id: "supplier-edit",
  type: "entityEdit",
  entity: SUPPLIER_ENTITY,
  layout: {
    sections: [
      {
        title: "shorts-demo:section.supplier",
        fields: [
          { field: "name", span: 1 },
          { field: "iban", span: 1 },
        ],
      },
    ],
  },
  access: SUPPLIER_ACCESS,
};

const CUSTOMER_DETAIL = `${SHORTS_DEMO_FEATURE}:query:customer:detail`;
const FORGET_CUSTOMER = `${SHORTS_DEMO_FEATURE}:write:customer:erase`;

const customerListScreen: EntityListScreenDefinition = {
  id: "customer-list",
  type: "entityList",
  entity: CUSTOMER_ENTITY,
  columns: ["name", "email", "phone", "city"],
  defaultSort: { field: "city", dir: "asc" },
  rowActions: [
    {
      kind: "writeHandler",
      id: "forget",
      label: "shorts-demo:actions.forget",
      handler: FORGET_CUSTOMER,
      payload: { pick: ["id"] },
      confirm: "shorts-demo:confirms.forget",
      confirmLabel: "shorts-demo:actions.forgetConfirm",
      style: "danger",
    },
  ],
  access: PRIVACY_ACCESS,
};

const invoiceListScreen: EntityListScreenDefinition = {
  id: "customer-invoice-list",
  type: "entityList",
  entity: INVOICE_ENTITY,
  columns: ["number", "recipient", "amount"],
  defaultSort: { field: "number", dir: "asc" },
  access: PRIVACY_ACCESS,
};

// Free text of the audit record; the key is "reason" in the bundled command schema.
const FORGET_AUDIT_TEXT = "Deletion on request of the data subject (Art. 17 GDPR)";

const forgetCustomerSchema = z.object({ id: z.uuid() });

export const shortsDemoFeature: FeatureDefinition = defineFeature(SHORTS_DEMO_FEATURE, (r) => {
  r.describe(
    "Dev-only stage for the recorded feature shorts: a supplier with an approval-gated IBAN and customers whose personal data is crypto-shredded.",
  );
  r.requires({ features: [FIELD_APPROVAL_FEATURE_NAME, CRYPTO_SHREDDING_FEATURE_NAME] });

  r.crud(supplierEntity, {
    write: { access: SUPPLIER_ACCESS },
    read: { access: SUPPLIER_ACCESS },
    verbs: { delete: false, restore: false },
  });
  r.crud(customerEntity, {
    write: { access: PRIVACY_ACCESS },
    read: { access: PRIVACY_ACCESS },
    verbs: { delete: false, restore: false },
  });
  r.crud(invoiceEntity, {
    write: { access: PRIVACY_ACCESS },
    read: { access: PRIVACY_ACCESS },
    verbs: { update: false, delete: false, restore: false },
  });

  // The customer row has no key of its own to destroy: the key is the subject's, so the request
  // goes to the bundled forget-subject command with the customer as subject.
  r.writeHandler(
    defineWriteHandler({
      name: "customer:erase",
      schema: forgetCustomerSchema,
      access: ERASE_ACCESS,
      description:
        "Erases the encryption key of one customer on request (Art. 17), through the bundled forget-subject command; used by the forget row action of the customer list.",
      agent: { expose: false, risk: "high" },
      handler: async (event, ctx) => {
        // An id that is no customer of this tenant must not reach forget-subject: that would destroy another user's key.
        const customer = await ctx.dispatch.query(CUSTOMER_DETAIL, { id: event.payload.id });
        if (customer === null) {
          return writeFailure(new NotFoundError(CUSTOMER_ENTITY, event.payload.id));
        }
        const forgotten = await ctx.dispatch.write(
          `${CRYPTO_SHREDDING_FEATURE_NAME}:write:forget-subject`,
          { subject: { kind: "user", userId: event.payload.id }, reason: FORGET_AUDIT_TEXT },
        );
        return forgotten.isSuccess
          ? { isSuccess: true, data: { id: event.payload.id } }
          : forgotten;
      },
    }),
  );

  // Their personal fields are encrypted under the subject key, so destroying that key is the
  // erasure: there is nothing left for a per-row delete hook to do.
  for (const entity of [SUPPLIER_ENTITY, CUSTOMER_ENTITY, INVOICE_ENTITY]) {
    r.applyExtension({
      name: EXT_USER_DATA,
      entity,
      export: async () => null,
      delete: async () => {},
    });
  }

  r.nav({
    id: "supplier-list",
    label: "shorts-demo:nav.suppliers",
    icon: "list",
    screen: "shorts-demo:screen:supplier-list",
    order: 60,
    workspaces: TENANT_ADMIN_WORKSPACE,
  });
  r.nav({
    id: "customer-list",
    label: "shorts-demo:nav.customers",
    icon: "list",
    screen: "shorts-demo:screen:customer-list",
    order: 61,
    workspaces: TENANT_ADMIN_WORKSPACE,
  });
  r.nav({
    id: "customer-invoice-list",
    label: "shorts-demo:nav.invoices",
    icon: "list",
    screen: "shorts-demo:screen:customer-invoice-list",
    order: 62,
    workspaces: TENANT_ADMIN_WORKSPACE,
  });

  r.translations({
    keys: {
      "shorts-demo:nav.suppliers": { en: "Suppliers", de: "Lieferanten" },
      "shorts-demo:nav.customers": { en: "Customers", de: "Kunden" },
      "shorts-demo:nav.invoices": { en: "Invoices", de: "Rechnungen" },
      "screen:supplier-list.title": { en: "Suppliers", de: "Lieferanten" },
      "screen:supplier-edit.title": { en: "Supplier", de: "Lieferant" },
      "screen:customer-list.title": { en: "Customers", de: "Kunden" },
      "screen:customer-invoice-list.title": { en: "Invoices", de: "Rechnungen" },
      "shorts-demo:entity:supplier:field:name": { en: "Name", de: "Name" },
      "shorts-demo:entity:supplier:field:iban": { en: "IBAN", de: "IBAN" },
      "shorts-demo:entity:customer:field:name": { en: "Name", de: "Name" },
      "shorts-demo:entity:customer:field:email": { en: "Email", de: "E-Mail" },
      "shorts-demo:entity:customer:field:phone": { en: "Phone", de: "Telefon" },
      "shorts-demo:entity:customer:field:city": { en: "City", de: "Ort" },
      "shorts-demo:entity:customer-invoice:field:number": {
        en: "Invoice no.",
        de: "Rechnungsnr.",
      },
      "shorts-demo:entity:customer-invoice:field:recipient": {
        en: "Recipient",
        de: "Empfänger",
      },
      "shorts-demo:entity:customer-invoice:field:amount": { en: "Amount", de: "Betrag" },
      "shorts-demo:section.supplier": { en: "Supplier", de: "Lieferant" },
      "shorts-demo:actions.edit": { en: "Edit", de: "Bearbeiten" },
      "shorts-demo:actions.forget": { en: "Forget", de: "Vergessen" },
      "shorts-demo:actions.forgetConfirm": { en: "Destroy key", de: "Schlüssel vernichten" },
      "shorts-demo:confirms.forget": {
        en: "Destroy this customer's key? Name, email and phone become unreadable everywhere, including the log and every backup. This cannot be undone.",
        de: "Schlüssel dieses Kunden vernichten? Name, E-Mail und Telefon sind danach überall unlesbar, auch im Protokoll und in jedem Backup. Das lässt sich nicht rückgängig machen.",
      },
    },
  });

  r.screen(supplierListScreen);
  r.screen(supplierEditScreen);
  r.screen(customerListScreen);
  r.screen(invoiceListScreen);
  return {};
});
