import type { TenantId } from "../engine/types/index.ts";
import { createFallbackLogger } from "../logging/utils.ts";

const log = createFallbackLogger("kumiko:search");

const BASE_DELAY_MS = 1_000;
const MAX_DELAY_MS = 60_000;
// About four minutes: long enough for Meilisearch to restart, short enough for a broken index to be noticed.
const FAILURES_UNTIL_ERROR = 10;

/** Events of one tenant that could not be applied and have to come back. */
export type HeldEvents = { readonly eventIds: readonly string[]; readonly error: unknown };

type Pause = {
  readonly failures: number;
  readonly retryAtMs: number;
  readonly reason: string;
};

/** Spaces out the retries of a tenant whose index keeps refusing. Lives in memory: a restart retries at once. */
export function createTenantBackoff(now: () => number) {
  const pauses = new Map<TenantId, Pause>();
  return {
    /** Why this tenant has to wait, or undefined when it may be written. */
    waitReason(tenantId: TenantId): string | undefined {
      const pause = pauses.get(tenantId);
      return pause && pause.retryAtMs > now() ? pause.reason : undefined;
    },

    recordFailure(tenantId: TenantId, { eventIds, error }: HeldEvents): string {
      const failures = (pauses.get(tenantId)?.failures ?? 0) + 1;
      const delayMs = Math.min(BASE_DELAY_MS * 2 ** (failures - 1), MAX_DELAY_MS);
      const message = error instanceof Error ? error.message : String(error);
      const reason =
        failures >= FAILURES_UNTIL_ERROR
          ? `search index of tenant ${tenantId} rejected writes ${failures} times in a row, event ${eventIds[0]} stays held until the index is fixed or the event is skipped with skipPoisonEvent: ${message}`
          : `search index of tenant ${tenantId} rejected the write, held for retry: ${message}`;
      pauses.set(tenantId, { failures, retryAtMs: now() + delayMs, reason });
      if (failures === 1) log.warn(reason);
      if (failures === FAILURES_UNTIL_ERROR) log.error(reason);
      return reason;
    },

    recordSuccess(tenantId: TenantId): void {
      if (pauses.delete(tenantId)) {
        log.info(`search index of tenant ${tenantId} accepts writes again`);
      }
    },
  };
}
