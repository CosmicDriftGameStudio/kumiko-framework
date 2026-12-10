import type { DbRunner } from "../db/connection.ts";
import type { Registry, TenantId } from "../engine/types/index.ts";
import { InternalError } from "../errors/index.ts";
import { loadAggregate, loadAggregateAsOf } from "../event-store/event-store.ts";
import { upcastStoredEvents } from "../event-store/upcaster.ts";
import type { MultiStreamApplyContext } from "./multi-stream-apply-context.ts";

// Own file so the rebuild runner and the dead-letter replay share it without an import cycle.
export function createRebuildCtx(
  registry: Registry,
  db: DbRunner,
  tenantId: TenantId,
): MultiStreamApplyContext {
  // Both surfaces throw — rebuild MUST NOT emit. We share one impl.
  const refuseAppend = async (args: { readonly type: string }) => {
    throw new InternalError({
      message: `rebuildMultiStreamProjection: ctx.appendEvent("${args.type}") is not supported during rebuild. The events your saga would emit already live in the event log — rebuild only derives read-model state. If you need to retroactively emit events, do so via a dedicated write-handler, not via the apply path.`,
    });
  };
  return {
    registry,
    appendEvent: refuseAppend as MultiStreamApplyContext["appendEvent"], // @cast-boundary engine-bridge
    unsafeAppendEvent: refuseAppend,
    loadAggregate: async (aggregateId, options) => {
      const events = options?.asOf
        ? await loadAggregateAsOf(db, aggregateId, tenantId, options.asOf)
        : await loadAggregate(db, aggregateId, tenantId);
      return upcastStoredEvents(events, registry.getEventUpcasters(), { db, tenantId });
    },
  };
}
