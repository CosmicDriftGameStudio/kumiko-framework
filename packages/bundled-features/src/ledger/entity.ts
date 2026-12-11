import { sql } from "@cosmicdrift/kumiko-framework/db";
import {
  createDateField,
  createEmbeddedListField,
  createEntity,
  createNumberField,
  createSelectField,
  createTextField,
} from "@cosmicdrift/kumiko-framework/engine";
import { deriveTransactionSystemLinks } from "./transaction-event-upcast.ts";
import { ACCOUNT_TYPES, SCHEDULE_INTERVALS, TRANSACTION_STATUS } from "./web/constants.ts";

// account — a node in the chart of accounts. Event-sourced (create/update/list/
// detail via the standard handlers); the framework projects `read_ledger_accounts`
// from its CRUD events. `parentId` null → root account; otherwise the chart-of-
// accounts tree. `type` drives how the report layer interprets a balance. No
// money column — balances are DERIVED from postings, never stored.
// tenantId is a base column set by the framework → each tenant has its own books.
export const accountEntity = createEntity({
  name: "account",
  table: "read_ledger_accounts",
  description:
    "One node of a tenant's chart of accounts: a name, an asset/liability/equity/income/expense type that decides how reports read its balance, an optional account code and an optional parent account forming the account tree; balances are derived from postings, never stored here.",
  fields: {
    name: createTextField({
      required: true,
      maxLength: 120,
      personal: false,
      reason: "is_business_data",
    }),
    type: createSelectField({ options: ACCOUNT_TYPES, required: true }),
    // Optional account number (Kontonummer / SKR code); unique per tenant when set.
    code: createTextField({ maxLength: 32, personal: false, reason: "technical_reference" }),
    // Parent account id, or absent for a root account. No FK (event-sourced).
    parentId: createTextField({ maxLength: 64, personal: false, reason: "technical_reference" }),
  },
  // Find-then-create by code (solon, money-horse) races across tabs/devices;
  // only the DB closes that gap. Partial because code is optional. The name is
  // the one money-horse's hand-written migration 0024 already uses, so both
  // declare the same Postgres object instead of two indexes.
  indexes: [
    {
      columns: ["tenantId", "code"],
      unique: true,
      where: sql`"code" IS NOT NULL`,
      name: "read_ledger_accounts_tenant_id_code_uidx",
    },
  ],
});

// transaction — a journal entry. The balanced posting lines live embedded as
// `lines` (embedded list: { accountId, amount }[], Σ amount = 0), so an entry is atomic:
// the Σ=0 invariant holds within a single command, no cross-row write. The
// framework projects `read_ledger_transactions`; a flat
// `read_ledger_postings` projection (one row per line) supports per-account/period
// report queries.
//
// IMMUTABLE: the feature registers NO update/delete handler for transaction. A
// posted entry is a fact; corrections are reverse-transaction entries.
// `status` carries draft|posted.
export const transactionEntity = createEntity({
  name: "transaction",
  table: "read_ledger_transactions",
  eventVersion: 2,
  eventMigrations: [deriveTransactionSystemLinks],
  description:
    "One journal entry: a booking date, a narration, an optional display reference, system links to the reversed entry (reversesTransactionId) and to a schedule period (scheduleId, period), an optional period for manual bookings, an optional caller key (sourceRef) unique per tenant, a draft/posted status and the embedded posting lines of accountId plus signed minor-unit amount that must sum to zero; posted entries are immutable and corrected only by a reversing entry.",
  fields: {
    date: createDateField({ required: true }),
    // Journal narration ("Miete Januar", "Storno: …") is accounting data, not
    // user-generated PII → `personal: false` silences the user-content heuristic.
    description: createTextField({
      description: "Do not enter personal data.",
      required: true,
      maxLength: 200,
      personal: false,
      reason: "is_business_data",
    }),
    // Display-only memo. The system neither writes nor reads it; reversal and schedule links live in their own columns.
    reference: createTextField({
      maxLength: 120,
      personal: false,
      reason: "is_business_data",
    }),
    status: createSelectField({ options: TRANSACTION_STATUS, required: true }),
    // Posting lines are born with the entry and never change on their own —
    // a correction is a new (reversing) entry. The embedded list validates
    // each line's shape; `money` pins amount to signed integer minor units
    // (the entry's currency is a book-level concern, not per line). The
    // cross-line invariants (Σ=0, ≥2 distinct accounts) stay in
    // createTransactionPayloadSchema.
    lines: createEmbeddedListField(
      {
        accountId: {
          type: "text",
          allowPlaintext:
            "ledger account id, a technical reference to an account of the same tenant",
          required: true,
        },
        amount: { type: "money", required: true },
      },
      { required: true },
    ),
    // Optional business-object reference (e.g. a lease contract) so entries can
    // be filtered by what they're about, not just grepped out of `reference`.
    subjectType: createTextField({
      minLength: 1,
      maxLength: 64,
      personal: false,
      reason: "technical_reference",
      filterable: true,
    }),
    subjectId: createTextField({
      minLength: 1,
      maxLength: 128,
      personal: false,
      reason: "technical_reference",
      filterable: true,
    }),
    // Caller-assigned key that books an entry at most once per tenant; it stays with the entry after a Storno.
    sourceRef: createTextField({
      maxLength: 128,
      personal: false,
      reason: "technical_reference",
      filterable: true,
    }),
    // System-written link: set only by reverse-transaction on the Storno entry; never caller input.
    reversesTransactionId: createTextField({
      maxLength: 64,
      personal: false,
      reason: "technical_reference",
      filterable: true,
    }),
    // System-written by confirm-schedule-period; copied onto its Storno so the pair nets out per schedule period.
    scheduleId: createTextField({
      maxLength: 64,
      personal: false,
      reason: "technical_reference",
      filterable: true,
    }),
    // Accounting period YYYY-MM. Set by confirm-schedule-period, optionally by create-transaction; copied onto a Storno.
    period: createTextField({
      minLength: 7,
      maxLength: 7,
      personal: false,
      reason: "technical_reference",
      filterable: true,
    }),
  },
  // Subject ids are only unique within their type, so subject lookups filter on
  // type + id (+ period); a subjectId-only filter would not be served by this index.
  indexes: [
    { columns: ["tenantId", "subjectType", "subjectId", "period"] },
    { columns: ["tenantId", "scheduleId", "period"] },
    {
      columns: ["tenantId", "reversesTransactionId"],
      unique: true,
      where: sql`"reverses_transaction_id" IS NOT NULL`,
      name: "read_ledger_transactions_tenant_id_reverses_transaction_id_uidx",
    },
    {
      columns: ["tenantId", "sourceRef"],
      unique: true,
      where: sql`"source_ref" IS NOT NULL`,
      name: "read_ledger_transactions_tenant_id_source_ref_uidx",
    },
  ],
});

// schedule — a recurring booking template (Dauerauftrag): "book `amount` from
// debitAccount to creditAccount every period from startDate". Event-sourced CRUD
// (create/update/list/detail); the framework projects `read_ledger_schedules`. It
// holds NO bookings — the Soll (forecast) is a pure projection (projectSchedule)
// and the Ist is materialised one period at a time by confirm-schedule-period,
// which books a balanced transaction; confirmed periods carry scheduleId + period on the transaction.
// amount is stored positive (minor units); the confirm handler assigns the signs.
export const scheduleEntity = createEntity({
  name: "schedule",
  table: "read_ledger_schedules",
  description:
    "One recurring booking template: book a positive minor-unit amount from a debit account to a credit account each interval between a start date and an optional open end; it holds no bookings itself, periods become real entries only when confirmed.",
  fields: {
    description: createTextField({
      description: "Do not enter personal data.",
      required: true,
      maxLength: 200,
      personal: false,
      reason: "is_business_data",
    }),
    startDate: createDateField({ required: true }),
    // Absent → open-ended (projects to the window's end).
    endDate: createDateField(),
    interval: createSelectField({ options: SCHEDULE_INTERVALS, required: true }),
    amount: createNumberField({ required: true, min: 1, integer: true }),
    debitAccountId: createTextField({
      required: true,
      maxLength: 64,
      personal: false,
      reason: "technical_reference",
    }),
    creditAccountId: createTextField({
      required: true,
      maxLength: 64,
      personal: false,
      reason: "technical_reference",
    }),
    // Confirmed periods inherit this from the schedule (see
    // confirm-schedule-period.write.ts) rather than repeating it per period.
    subjectType: createTextField({
      minLength: 1,
      maxLength: 64,
      personal: false,
      reason: "technical_reference",
      filterable: true,
    }),
    subjectId: createTextField({
      minLength: 1,
      maxLength: 128,
      personal: false,
      reason: "technical_reference",
      filterable: true,
    }),
    // Caller-assigned stable key (e.g. one id per lease position) to find the
    // schedule again; unique per tenant when set. `description` stays pure
    // display text instead of a lookup key.
    sourceRef: createTextField({
      maxLength: 128,
      personal: false,
      reason: "technical_reference",
      filterable: true,
    }),
  },
  // Find-then-create by sourceRef races across tabs/devices; only the DB closes
  // that gap. Partial because sourceRef is optional. A new name (not the old
  // non-unique default) keeps the migration an in-place CREATE UNIQUE INDEX;
  // that statement, like a projection rebuild, fails on existing duplicate
  // (tenant_id, source_ref) pairs, so duplicates must be cleaned up beforehand.
  indexes: [
    { columns: ["tenantId", "subjectType", "subjectId"] },
    {
      columns: ["tenantId", "sourceRef"],
      unique: true,
      where: sql`"source_ref" IS NOT NULL`,
      name: "read_ledger_schedules_tenant_id_source_ref_uidx",
    },
  ],
});
