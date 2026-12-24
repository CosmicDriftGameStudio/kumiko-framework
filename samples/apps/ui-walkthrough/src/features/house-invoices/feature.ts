import {
  createEntity,
  createFileField,
  createFilesField,
  createTextField,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import { RECEIPT_ACCEPT } from "../rental/entities";

const INVOICE_DATA = { personal: false, reason: "is_business_data" } as const;
const INVOICE_FILE = { ...INVOICE_DATA, accept: RECEIPT_ACCEPT, maxSize: "10MB" } as const;

// An invoice must be kept for ten years, so deleting one of its files for good warns first.
export const houseInvoiceEntity = createEntity({
  name: "house-invoice",
  table: "read_ui_walkthrough_house_invoices",
  fields: {
    titel: createTextField({ ...INVOICE_DATA, required: true, searchable: true }),
    originalbeleg: createFileField(INVOICE_FILE),
    anhaenge: createFilesField({ ...INVOICE_FILE, maxCount: 5 }),
  },
  retention: { keepFor: "10y", strategy: "blockDelete", reference: "createdAt" },
});

// A quote has no retention, so a removed file of it shows the day it goes for good.
export const houseQuoteEntity = createEntity({
  name: "house-quote",
  table: "read_ui_walkthrough_house_quotes",
  fields: {
    titel: createTextField({ ...INVOICE_DATA, required: true, searchable: true }),
    angebot: createFileField(INVOICE_FILE),
  },
});

// "User" is the clerk: may change an invoice, but not delete a file of it for good.
const access = { access: { roles: ["User", "TenantAdmin"] } };

export const houseInvoicesFeature = defineFeature("house-invoices", (r) => {
  r.translations({
    keys: {
      "screen:house-invoice-edit.title": { de: "Rechnung", en: "Invoice" },
      "house-invoices:entity:house-invoice:field:titel": { de: "Betreff", en: "Subject" },
      "house-invoices:entity:house-invoice:field:originalbeleg": {
        de: "Originalbeleg",
        en: "Original receipt",
      },
      "house-invoices:entity:house-invoice:field:anhaenge": { de: "Anhänge", en: "Attachments" },
      "house-invoices:entity:house-invoice:noun": { de: "Rechnung", en: "Invoice" },
      "screen:house-quote-edit.title": { de: "Angebot", en: "Quote" },
      "house-invoices:entity:house-quote:field:titel": { de: "Betreff", en: "Subject" },
      "house-invoices:entity:house-quote:field:angebot": { de: "Angebot", en: "Quote" },
    },
  });
  r.crud(houseInvoiceEntity, { write: access, read: access });
  r.screen({
    id: "house-invoice-edit",
    type: "entityEdit",
    entity: "house-invoice",
    // Reached by direct link only, so no other walkthrough gets another entry in its sidebar.
    dormant: true,
    layout: { sections: [{ fields: ["titel", "originalbeleg", "anhaenge"] }] },
    access: access.access,
  });
  r.crud(houseQuoteEntity, { write: access, read: access });
  r.screen({
    id: "house-quote-edit",
    type: "entityEdit",
    entity: "house-quote",
    dormant: true,
    layout: { sections: [{ fields: ["titel", "angebot"] }] },
    access: access.access,
  });
});
