// ledger — double-entry bookkeeping as a host-agnostic primitive.
//
// Two event-sourced entities:
//   1. `account` (read_ledger_accounts)        — per-tenant chart of accounts (parentId tree).
//   2. `transaction` (read_ledger_transactions) — journal entries with embedded,
//      balanced posting lines (Σ amount = 0). IMMUTABLE: no update/delete handler;
//      corrections are reverse-transaction (Storno) entries.
//
// Everything financial — banking, accounting, rent cashflow, credits, invoices —
// is accounts + balanced transactions on top. Balances and reports (balance
// sheet, P&L, cashflow) are pure queries over the postings, never stored state.
//
// Spec: kumiko-platform/docs/plans/ledger-feature.md

import {
  type AccessRule,
  defineEntityCreateHandler,
  defineEntityDetailHandler,
  defineEntityListHandler,
  defineEntityUpdateHandler,
  defineFeature,
  EXT_USER_DATA,
  type FeatureRegistrar,
} from "@cosmicdrift/kumiko-framework/engine";
import { resolveFeatureAccess } from "../shared/index.ts";
import { accountEntity, scheduleEntity, transactionEntity } from "./entity.ts";
import { createConfirmSchedulePeriodHandler } from "./handlers/confirm-schedule-period.write.ts";
import { createCreateTransactionHandler } from "./handlers/create-transaction.write.ts";
import { createEnsureAccountsHandler } from "./handlers/ensure-accounts.write.ts";
import {
  createBalanceSheetHandler,
  createBalancesReportHandler,
  createIncomeStatementHandler,
} from "./handlers/reports.query.ts";
import { createReverseTransactionHandler } from "./handlers/reverse-transaction.write.ts";
import {
  createScheduleActualsHandler,
  createSubjectTotalsHandler,
} from "./handlers/totals.query.ts";
import { LEDGER_I18N } from "./i18n.ts";
import { requireScheduleSubjectPair } from "./schedule-subject-pair.ts";
import {
  accountDeleteHook,
  createLedgerExportHooks,
  scheduleDeleteHook,
  transactionDeleteHook,
} from "./user-data-hooks.ts";
import { DEFAULT_LEDGER_ACCESS, LEDGER_FEATURE_NAME } from "./web/constants.ts";

// Opt-in tier-gating (mirrors folders): when set, the feature declares itself
// r.toggleable so the dispatcher gate + tier-engine can switch the WHOLE ledger
// on/off per tenant. Use { default: false } for fail-closed gating.
type LedgerToggleable = { readonly default: boolean };

function registerLedger(
  r: FeatureRegistrar<typeof LEDGER_FEATURE_NAME>,
  access: AccessRule,
  toggleable: LedgerToggleable | undefined,
): void {
  r.describe(
    "Double-entry bookkeeping primitive; the narration of a booking and of a schedule is plaintext business data kept for the statutory retention period, so do not enter personal data there. Owns two event-sourced entities — the per-tenant `account` chart of accounts (`read_ledger_accounts`, self-referential via parentId, typed asset/liability/equity/income/expense) and immutable `transaction` journal entries (`read_ledger_transactions`) whose balanced posting lines are embedded as jsonb (Σ amount = 0, signed integer minor units). The account catalog uses the generic entity handlers (create, update, list, detail); create-transaction books a balanced entry (Σ=0 and ≥2 distinct accounts enforced at the command boundary, referential integrity against accounts checked) and reverse-transaction books its Storno mirror — there is deliberately NO transaction update/delete, so a posted entry is an immutable fact and the audit trail stays intact. Recurring schedules (`read_ledger_schedules`) layer Dauerauftrag templates on top — a schedule names debit/credit accounts, an amount, a monthly interval and an optional caller-assigned `sourceRef` key (filterable, to find a schedule again), from which the Soll (forecast) is a pure projection (projectSchedule) needing no bookings, and confirm-schedule-period materialises one period as an idempotent, reversal-aware balanced entry carrying the scheduleId/period columns on the transaction; only confirming writes. ensure-accounts idempotently creates missing chart entries by code and returns their ids. report:subject-totals returns net posting totals per subject, account and optionally period, and schedule-actuals returns the posted (and Storno) entries of given schedules shaped for mergeScheduleActuals. Balances and reports (balance sheet, P&L, cashflow) derive as pure queries over the postings. Everything financial — banking, accounting, rent cashflow, credits, invoices — models as accounts + balanced transactions on top. Pin roles with createLedgerFeature({ roles }) or adopt the host model with { access }; pass { toggleable: { default: false } } to tier-gate the whole feature.",
  );
  r.uiHints({
    displayLabel: "Ledger",
    category: "data",
    recommended: false,
  });
  r.translations({ keys: LEDGER_I18N });

  if (toggleable !== undefined) r.toggleable(toggleable);

  r.entity(accountEntity);
  r.entity(transactionEntity);
  r.entity(scheduleEntity);
  const exportHooks = createLedgerExportHooks(access);
  r.applyExtension({
    name: EXT_USER_DATA,
    entity: "account",
    export: exportHooks.account,
    delete: accountDeleteHook,
  });
  r.applyExtension({
    name: EXT_USER_DATA,
    entity: "transaction",
    export: exportHooks.transaction,
    delete: transactionDeleteHook,
  });
  r.applyExtension({
    name: EXT_USER_DATA,
    entity: "schedule",
    export: exportHooks.schedule,
    delete: scheduleDeleteHook,
  });

  // Chart of accounts — plain CRUD, no custom logic. No delete in v1: removing an
  // account that has postings would orphan them; a posting-aware guard lands with
  // the postings projection.
  r.writeHandler(
    defineEntityCreateHandler("account", accountEntity, {
      access,
      description:
        "Adds an account to the tenant's chart of accounts with a name, a type of asset, liability, equity, income or expense, an optional code and an optional parent account; use it before booking anything against that account.",
    }),
  );
  r.writeHandler(
    defineEntityUpdateHandler("account", accountEntity, {
      access,
      description:
        "Changes an existing chart-of-accounts entry's name, type, code or parent; use it to rename or re-file an account, its balance is derived from postings and never edited here.",
    }),
  );
  r.writeHandler(createEnsureAccountsHandler(access));
  r.queryHandler(
    defineEntityListHandler("account", accountEntity, {
      access,
      description:
        "Lists the tenant's chart of accounts with name, type, code and parent; use it to browse the account tree or to look up the account id a booking needs.",
    }),
  );
  r.queryHandler(
    defineEntityDetailHandler("account", accountEntity, {
      access,
      description:
        "Returns one chart-of-accounts entry by id with its name, type, code and parent; use it to inspect a single account.",
    }),
  );

  // Journal entries — immutable. Only create (balanced) + reverse (Storno). No
  // update/delete handler is registered, so a posted entry cannot be mutated.
  r.writeHandler(createCreateTransactionHandler(access));
  r.writeHandler(createReverseTransactionHandler(access));
  r.queryHandler(
    defineEntityListHandler("transaction", transactionEntity, {
      access,
      description:
        "Lists the tenant's journal entries with date, description, display reference, reversal and schedule links, status and their embedded posting lines; use it to browse the books or to find the entry a reversal should target.",
    }),
  );
  r.queryHandler(
    defineEntityDetailHandler("transaction", transactionEntity, {
      access,
      description:
        "Returns one journal entry by id including every posting line; use it to inspect a single booking.",
    }),
  );

  // Recurring schedules — CRUD catalog plus confirm-schedule-period, which books
  // one projected period as a balanced, idempotent + reversal-aware entry. The
  // Soll (forecast) is a pure projection (projectSchedule); only confirming writes.
  r.writeHandler(
    defineEntityCreateHandler("schedule", scheduleEntity, {
      access,
      description:
        "Creates a recurring booking template that names a debit and a credit account, a positive amount, an interval and a start plus optional end date; use it to set up a standing order, it books nothing on its own.",
    }),
  );
  r.writeHandler(
    defineEntityUpdateHandler("schedule", scheduleEntity, {
      access,
      description:
        "Changes a recurring booking template's description, accounts, amount, interval or date window; use it when a standing order's terms change, already confirmed periods stay booked as they were.",
    }),
  );
  r.hook({ type: "preSave", target: "schedule:create", handler: requireScheduleSubjectPair });
  r.hook({ type: "preSave", target: "schedule:update", handler: requireScheduleSubjectPair });
  r.writeHandler(createConfirmSchedulePeriodHandler(access));
  r.queryHandler(
    defineEntityListHandler("schedule", scheduleEntity, {
      access,
      description:
        "Lists the tenant's recurring booking templates with their accounts, amount, interval and date window; use it to see which standing orders exist and forecast upcoming periods.",
    }),
  );
  r.queryHandler(
    defineEntityDetailHandler("schedule", scheduleEntity, {
      access,
      description:
        "Returns one recurring booking template by id with its accounts, amount, interval and date window; use it to inspect a single standing order before confirming a period.",
    }),
  );

  // Reports — pure aggregations over the posted entries (account balances,
  // GuV, Bilanz with the current result folded into equity).
  r.queryHandler(createBalancesReportHandler(access));
  r.queryHandler(createIncomeStatementHandler(access));
  r.queryHandler(createBalanceSheetHandler(access));
  r.queryHandler(createSubjectTotalsHandler(access));
  r.queryHandler(createScheduleActualsHandler(access));
}

const defaultLedgerFeature = defineFeature(LEDGER_FEATURE_NAME, (r) =>
  registerLedger(r, DEFAULT_LEDGER_ACCESS, undefined),
);

export type LedgerFeatureOptions = {
  /** Access rule for all ledger write/read paths. Default { roles: ["TenantAdmin","TenantMember"] }.
   *  Takes precedence over `roles`. */
  readonly access?: AccessRule;
  /** Shorthand for { access: { roles } }. Ignored when `access` is set. */
  readonly roles?: readonly string[];
  /** Make the whole feature tier-gatable via the tier-engine. Use { default: false }
   *  for fail-closed gating. Omit to keep the ledger always-on (default). */
  readonly toggleable?: LedgerToggleable;
};

// Options wrapper. Without options returns the module-level singleton (no
// rebuild). access/roles/toggleable build a fresh feature-definition.
export function createLedgerFeature(opts: LedgerFeatureOptions = {}): typeof defaultLedgerFeature {
  if (opts.access === undefined && opts.roles === undefined && opts.toggleable === undefined) {
    return defaultLedgerFeature;
  }
  const access = resolveFeatureAccess(opts, DEFAULT_LEDGER_ACCESS);
  return defineFeature(LEDGER_FEATURE_NAME, (r) => registerLedger(r, access, opts.toggleable));
}
