import type { CacheSyncBus } from "@cosmicdrift/kumiko-types/cache-sync-types";
import type { JobRunnerRef, WriteResult } from "@cosmicdrift/kumiko-types/handlers";
import type { SseBroker } from "../api/sse-broker.ts";
import type { DbConnection } from "../db/connection.ts";
import type { buildEntityTable } from "../db/table-builder.ts";
import type { defineTransitions } from "../engine/state-machine.ts";
import type { EffectiveFeaturesResolver } from "../engine/tier-resolver-extension.ts";
import type { AppContext, Registry } from "../engine/types/index.ts";
import type { WriteErrorInfo } from "../errors/index.ts";
import type { EscapeHatchReportWindow } from "../observability/escape-hatch-report.ts";
import type { getFallbackMeter, getFallbackTracer } from "../observability/fallback.ts";
import type { IdempotencyGuard } from "./idempotency.ts";
import type { LifecycleHooks } from "./lifecycle-pipeline.ts";
import type { TenantTimezoneCache } from "./tenant-timezone-cache.ts";

export type BatchCommand = {
  readonly type: string;
  readonly payload: unknown;
};

export type BatchResult =
  | { readonly isSuccess: true; readonly results: readonly WriteResult[] }
  | {
      readonly isSuccess: false;
      readonly error: WriteErrorInfo;
      readonly failedIndex: number;
      readonly results: readonly WriteResult[];
    };

/** What one dispatcher carries through all its queries, writes and streams. */
export type DispatchContext = {
  registry: Registry;
  appContext: AppContext;
  idempotency: IdempotencyGuard | undefined;
  lifecycle: LifecycleHooks | undefined;
  jobRunner: JobRunnerRef | undefined;
  effectiveFeatures: EffectiveFeaturesResolver | undefined;
  sseBroker: SseBroker | undefined;
  tableCache: Map<string, ReturnType<typeof buildEntityTable>>;
  transitionCache: Map<string, ReturnType<typeof defineTransitions>>;
  tenantTimezoneCache: TenantTimezoneCache;
  cacheSync: CacheSyncBus | undefined;
  escapeHatchReportWindow: EscapeHatchReportWindow;
  tracer: ReturnType<typeof getFallbackTracer>;
  meter: ReturnType<typeof getFallbackMeter>;
  /** Query that lists a user's memberships; the app can replace the tenant feature's own. */
  membershipQuery: string;
  /** Statement timeout of ctx.dispatch.queryAsMember. */
  memberReadTimeoutMs: number;
  /** Own pool for ctx.db.outsideTransaction; undefined shares the app pool. */
  outsideTransactionDb: DbConnection | undefined;
};
