import type { HandlerDispatch } from "@cosmicdrift/kumiko-types/handlers";
import { selectMany } from "../db/query.ts";
import { runInSystemRowLevelSecurityScope } from "../db/row-level-security-scope.ts";
import { AccessDeniedError, InternalError } from "../errors/index.ts";
import {
  getCreatedAtOfLatestEventUpTo,
  getEventsHighWaterMark,
} from "../event-store/event-store.ts";
import { requireDbSource } from "./dispatch-context-helpers.ts";
import { eventConsumerStateTable, SHARED_INSTANCE_SENTINEL } from "./event-consumer-state.ts";
import type { ConsumerStateRow } from "./event-dispatcher-delivery.ts";
import type { HandlerContextScope } from "./handler-context-scope.ts";
import { resolveCrossTenantTarget } from "./msp-cross-tenant.ts";

// Reads only the consumer cursor and one event timestamp, never the projection's rows. The cursor is
// global event-log state, so the call is limited to the tenant a crossTenant projection writes into (or a
// r.systemScope() handler); any other tenant could read foreign activity from it.
export function buildHandlerProjectionProgress(
  scope: HandlerContextScope,
): HandlerDispatch["projectionProgress"] {
  const { ctx, type, tx, registry, user, isSystem } = scope;
  return async (qualifiedName) => {
    const label = `ctx.dispatch.projectionProgress("${qualifiedName}")`;
    const known = registry.getAllMultiStreamProjections();
    const definition = known.get(qualifiedName);
    if (definition === undefined) {
      throw new InternalError({
        message: `${label} — multi-stream projection not registered. Known: ${[...known.keys()].join(", ") || "(none)"}`,
      });
    }
    if (definition.delivery === "per-instance") {
      throw new InternalError({
        message: `${label} — projection has per-instance delivery, so there is no single cursor to report.`,
      });
    }
    const isTargetTenant =
      definition.crossTenant !== undefined &&
      resolveCrossTenantTarget(definition.crossTenant) === user.tenantId;
    if (!isSystem && !isTargetTenant) {
      throw new AccessDeniedError({
        message: `${label} — handler "${type}" may only ask a projection that declares crossTenant with the caller's tenant as target, or run in r.systemScope(); the cursor is global and would show other tenants' activity.`,
      });
    }
    const db = requireDbSource(ctx, tx, label);
    return runInSystemRowLevelSecurityScope(
      "projection progress reads the consumer cursor and one event timestamp, no tenant rows",
      async () => {
        const [state] = await selectMany<ConsumerStateRow>(db, eventConsumerStateTable, {
          name: qualifiedName,
          instanceId: SHARED_INSTANCE_SENTINEL,
        });
        if (!state) return null;
        // Ids inside a pending gap may still commit later, so the processed prefix ends before the first one.
        const firstGapStart = state.pendingGaps.reduce<bigint | null>((lowest, gap) => {
          const from = BigInt(gap.from);
          return lowest === null || from < lowest ? from : lowest;
        }, null);
        const completeUpTo =
          firstGapStart === null || firstGapStart > state.lastProcessedEventId
            ? state.lastProcessedEventId
            : firstGapStart - 1n;
        const lastEventCreatedAt = await getCreatedAtOfLatestEventUpTo(db, completeUpTo);
        if (lastEventCreatedAt === null) return null;
        // Only a boolean leaves here: a quiet night brings no new event, so the timestamp alone never
        // shows that the projection has seen everything.
        const caughtUp =
          firstGapStart === null &&
          state.lastProcessedEventId >= (await getEventsHighWaterMark(db));
        return { lastEventCreatedAt, caughtUp };
      },
    );
  };
}
