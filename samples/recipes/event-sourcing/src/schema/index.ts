import {
  buildEntityTable,
  createEventStoreExecutor,
  integer,
  primaryKey,
  table,
  text,
  uuid,
} from "@cosmicdrift/kumiko-framework/db";
import {
  createEntity,
  createNumberField,
  createTextField,
} from "@cosmicdrift/kumiko-framework/engine";

export type InvoiceState = {
  id: string | null;
  customerId: string | null;
  status: string;
  amountCents: number;
  approvedBy: string | null;
  paid: boolean;
};

// Record<string,unknown>-compatible alias — the snapshot reducer generic
// constrains state to that shape, so we hand it this view instead of the
// narrower InvoiceState to satisfy the bound without changing semantics.
export type InvoiceStateRecord = Record<string, unknown> & InvoiceState;

export const initialInvoiceState: InvoiceState = {
  id: null,
  customerId: null,
  status: "missing",
  amountCents: 0,
  approvedBy: null,
  paid: false,
};

export function reduceInvoice(state: InvoiceState, evt: { type: string; payload: unknown }): void {
  if (evt.type === "showcase-invoice.created") {
    const p = evt.payload as {
      id: string;
      customerId: string;
      status: string;
      amountCents?: number;
    };
    state.id = p.id;
    state.amountCents = p.amountCents ?? 0;
    state.customerId = p.customerId;
    state.status = p.status;
  } else if (evt.type.endsWith(":event:invoice-approved")) {
    const p = evt.payload as { amountCents: number; approvedBy: string };
    state.status = "approved";
    state.amountCents = p.amountCents;
    state.approvedBy = p.approvedBy;
  } else if (evt.type.endsWith(":event:invoice-paid")) {
    state.status = "paid";
    state.paid = true;
  }
}

// --- Aggregate entity: invoice, stored as events only ---

export const invoiceEntity = createEntity({
  name: "showcase-invoice",
  table: "read_showcase_invoices",
  fields: {
    customerId: createTextField({
      personal: false,
      reason: "is_system_identifier",
      required: true,
    }),
    // Keyed by the invoice: the key is not tenant-scoped and customer ids are only unique within a
    // tenant. The ciphertext differs per write: group by customerId.
    customer: createTextField({ personal: { of: "id" }, find: "none", required: true }),
    status: createTextField({ personal: false, reason: "is_business_data", required: true }), // "draft" | "approved" | "paid" | "closed"
    amountCents: createNumberField({ required: true }),
  },
});

export const invoiceTable = buildEntityTable(invoiceEntity);

// --- Projection 1: per-invoice detail (single-stream, inline) ---

export const invoiceDetailTable = table("read_showcase_invoice_detail", {
  invoiceId: uuid("invoice_id").primaryKey(),
  tenantId: uuid("tenant_id").notNull(),
  customerId: uuid("customer_id").notNull(),
  status: text("status").notNull(),
  amountCents: integer("amount_cents").notNull().default(0),
});

// --- Projection 2: per-customer revenue (multi-stream, async) ---

export const customerRevenueTable = table(
  "read_showcase_customer_revenue",
  {
    customerId: uuid("customer_id").notNull(),
    tenantId: uuid("tenant_id").notNull(),
    paidInvoices: integer("paid_invoices").notNull().default(0),
    totalCents: integer("total_cents").notNull().default(0),
  },
  // Customer ids are only unique within a tenant.
  (t) => ({ pk: primaryKey({ columns: [t.tenantId, t.customerId] }) }),
);

// --- Reference data: approver display-name directory ---
// The async upcaster (invoice-acknowledged v1 → v2) reads from this table
// to enrich legacy events with a human-readable name. In production this
// would be a domain-owned read model; here it's a flat lookup table.
export const approverDirectoryTable = table(
  "read_showcase_approver_directory",
  {
    tenantId: uuid("tenant_id").notNull(),
    approverId: text("approver_id").notNull(),
    displayName: text("display_name").notNull(),
  },
  (t) => ({ pk: primaryKey({ columns: [t.tenantId, t.approverId] }) }),
);

export const invoiceExecutor = createEventStoreExecutor(invoiceTable, invoiceEntity, {
  entityName: "showcase-invoice",
});
