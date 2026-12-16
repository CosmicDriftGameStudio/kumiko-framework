import type { LiveSources } from "@cosmicdrift/kumiko-types/handlers";
import type { TenantId } from "@cosmicdrift/kumiko-types/identifiers";
import { SOURCE_CHANGED_EVENT_TYPE } from "@cosmicdrift/kumiko-types/search-indexed-event-type";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import type { SseBroker } from "../api/sse-broker.ts";
import { tenantChannel } from "../engine/constants.ts";
import type { Registry } from "../engine/types/index.ts";
import type { Logger } from "../logging/types.ts";
import type { AfterCommitHook } from "./dispatcher-utils.ts";

// No id and no version: a source frame says "this source changed", the client refetches its queries.
export function pushSourceChanged(
  sseBroker: SseBroker,
  tenantId: TenantId,
  sourceName: string,
): void | Promise<void> {
  return sseBroker.pushToChannel(tenantChannel(tenantId), {
    type: SOURCE_CHANGED_EVENT_TYPE,
    data: { aggregateType: sourceName, createdAt: Temporal.Now.instant() },
  });
}

export function isRegisteredLiveSource(registry: Registry, sourceName: string): boolean {
  return (
    registry.getAllMultiStreamProjections().has(sourceName) ||
    registry.getAllStoreTables().has(sourceName)
  );
}

// The tenant is fixed to the caller's own unless allowOtherTenants (jobs, which run for every
// tenant and touch rows of many). In a write transaction the frame goes out after the
// commit and a rollback discards it; without a commit sink it goes out at once.
export function createLiveSources({
  sseBroker,
  registry,
  tenantId,
  log,
  scheduleAfterCommit,
  allowOtherTenants = false,
}: {
  readonly sseBroker: SseBroker;
  readonly registry: Registry;
  readonly tenantId: TenantId;
  readonly log: Pick<Logger, "warn">;
  readonly scheduleAfterCommit?: ((hook: AfterCommitHook) => void) | undefined;
  readonly allowOtherTenants?: boolean;
}): LiveSources {
  const pushNow = async (sourceName: string, target: TenantId): Promise<void> => {
    try {
      await pushSourceChanged(sseBroker, target, sourceName);
    } catch (err) {
      log.warn(`live source "${sourceName}" could not be pushed`, { err });
    }
  };
  return {
    async changed(sourceName, targetTenantId) {
      if (!isRegisteredLiveSource(registry, sourceName)) {
        throw new Error(
          `liveSources.changed("${sourceName}"): no multi-stream projection or store table with that name is registered`,
        );
      }
      const target = targetTenantId ?? tenantId;
      if (target !== tenantId && !allowOtherTenants) {
        throw new Error(
          `liveSources.changed("${sourceName}"): a handler can only signal its own tenant`,
        );
      }
      if (scheduleAfterCommit === undefined) return pushNow(sourceName, target);
      scheduleAfterCommit(() => pushNow(sourceName, target));
    },
  };
}
