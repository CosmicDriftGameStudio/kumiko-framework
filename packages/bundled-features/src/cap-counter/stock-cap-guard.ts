// Generic stock-cap write-guard factory. Extracted from the near-identical
// cap-guard.ts app copies in show-pony and publicstatus — the
// only per-app variable was the Caps shape and how to resolve it for a
// tenant, so both are now factory parameters.

import type {
  EntityTableMeta,
  SchemaTable,
  TenantDb,
  WhereObject,
} from "@cosmicdrift/kumiko-framework/db";
import type {
  ConfigAccessor,
  KumikoEventTypeMap,
  WriteHandlerDef,
  WriteHandlerDefinition,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  UnprocessableError,
  type WriteFailure,
  writeFailure,
} from "@cosmicdrift/kumiko-framework/errors";
import { compareByCodepoint } from "@cosmicdrift/kumiko-types/compare-by-codepoint";
import type { BeforeTransactionWhenNested } from "@cosmicdrift/kumiko-types/handlers";
import type { ZodType } from "zod";
import { enforceStockCap } from "./enforce-cap.ts";

// Runtime inputs a tier's cap limit may depend on, e.g. a SystemAdmin-edited
// budget config key. `config` is the calling handler's accessor, so it is
// bound to the caller's tenant — tier-wide limits belong in system-scoped keys.
export type CapLimitContext = {
  readonly config?: ConfigAccessor;
};

// pg_advisory_xact_lock namespace (int4): 'scap' as ASCII, disjoint from the
// framework's other fixed advisory-lock keys.
const STOCK_CAP_LOCK_NAMESPACE = 0x73636170;

// What the cap guards need from a write handler's ctx.
export type CapGuardContext = CapLimitContext & { readonly db: TenantDb };

export type StockCapSpec<TCaps> = {
  readonly table: SchemaTable | EntityTableMeta;
  readonly limit: (caps: TCaps) => number;
  readonly where?: WhereObject;
  readonly code: string;
  readonly i18nKey: string;
  readonly field: string;
  /** i18n key naming the counted rows in messages ("5 apps"); billing plan fit falls back to `field`. */
  readonly label?: string;
};

// Lock on the counted set, not on `code`: two handlers capping the same rows under
// different codes must still serialize against each other.
export function countedSetKey(spec: Pick<StockCapSpec<unknown>, "table" | "where">): string {
  return `${spec.table.tableName}:${canonicalWhereJson(spec.where ?? {})}`;
}

// Sorted keys at every depth; toJSON values (Temporal, Date) serialize as their string form
// instead of being walked as empty objects.
function canonicalWhereJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalWhereJson).join(",")}]`;
  if (value === null || typeof value !== "object" || hasToJson(value)) {
    return JSON.stringify(value) ?? "null";
  }
  const entries = Object.entries(value)
    .filter(([, nested]) => nested !== undefined)
    .sort(([a], [b]) => compareByCodepoint(a, b));
  return `{${entries.map(([key, nested]) => `${JSON.stringify(key)}:${canonicalWhereJson(nested)}`).join(",")}}`;
}

function hasToJson(value: object): boolean {
  return "toJSON" in value && typeof value.toJSON === "function";
}

type WriteHandlerWithStockCap<TCaps> = {
  (handler: WriteHandlerDef, spec: StockCapSpec<TCaps>): WriteHandlerDef;
  <
    TName extends string,
    TSchema extends ZodType,
    TData,
    TPrepared,
    TWhenNested extends BeforeTransactionWhenNested | undefined,
  >(
    handler: WriteHandlerDefinition<
      TName,
      TSchema,
      TData,
      KumikoEventTypeMap,
      TPrepared,
      TWhenNested
    >,
    spec: StockCapSpec<TCaps>,
  ): WriteHandlerDefinition<TName, TSchema, TData, KumikoEventTypeMap, TPrepared, TWhenNested>;
};

export type StockCapGuard<TCaps> = {
  readonly checkStockCap: (
    db: TenantDb,
    spec: StockCapSpec<TCaps>,
    context?: CapLimitContext,
  ) => Promise<WriteFailure | null>;
  readonly withStockCap: WriteHandlerWithStockCap<TCaps>;
};

export function createStockCapGuard<TCaps>(
  resolveTierCaps: (db: TenantDb, context: CapLimitContext) => Promise<TCaps>,
): StockCapGuard<TCaps> {
  async function checkStockCap(
    db: TenantDb,
    spec: StockCapSpec<TCaps>,
    context: CapLimitContext = {},
  ): Promise<WriteFailure | null> {
    // Lock-free on its own: a direct call outside withStockCap is not atomic.
    const caps = await resolveTierCaps(db, context);
    const current = await db.count(spec.table, { ...spec.where, tenantId: db.tenantId });
    const { state, limit } = enforceStockCap({
      current,
      limit: spec.limit(caps),
      profile: "hardSlot",
    });
    if (state !== "exceeded") return null;
    return writeFailure(
      new UnprocessableError(spec.code, {
        i18nKey: spec.i18nKey,
        details: { field: spec.field, current, limit },
      }),
    );
  }

  function guardHandlerFn<TEvent, TCtx extends CapGuardContext, TResult>(
    inner: (event: TEvent, ctx: TCtx) => Promise<TResult>,
    spec: StockCapSpec<TCaps>,
  ): (event: TEvent, ctx: TCtx) => Promise<TResult | WriteFailure> {
    return async (event, ctx) => {
      // ctx.db is the handler's transaction, so the xact lock releases with its commit or
      // rollback. A handler wrapped in several caps must list them in the same order
      // everywhere; Postgres aborts one side of an inverse order with a deadlock error.
      await ctx.db.advisoryXactLock(STOCK_CAP_LOCK_NAMESPACE, countedSetKey(spec));
      const failure = await checkStockCap(ctx.db, spec, { config: ctx.config });
      return failure ?? inner(event, ctx);
    };
  }

  const withStockCap: WriteHandlerWithStockCap<TCaps> = (
    handler: WriteHandlerDef,
    spec: StockCapSpec<TCaps>,
  ) => ({ ...handler, handler: guardHandlerFn(handler.handler, spec) });

  return { checkStockCap, withStockCap };
}
