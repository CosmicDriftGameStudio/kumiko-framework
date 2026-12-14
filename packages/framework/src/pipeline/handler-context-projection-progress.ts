import type { HandlerDispatch } from "@cosmicdrift/kumiko-types/handler-context-facets";
import { runInSystemRowLevelSecurityScope } from "../db/row-level-security-scope.ts";
import { InternalError } from "../errors/index.ts";
import { getCreatedAtOfLatestEventUpTo } from "../event-store/event-store.ts";
import { requireDbSource } from "./dispatch-context-helpers.ts";
import { getConsumerState } from "./event-dispatcher-admin.ts";
import type { HandlerContextScope } from "./handler-context-scope.ts";

// Reads only the consumer cursor and the timestamp of the event it points at, never the projection's
// rows, so a handler can ask "has this projection passed the end of the day" without a systemDb.
export function buildHandlerProjectionProgress(
  scope: HandlerContextScope,
): HandlerDispatch["projectionProgress"] {
  const { ctx, type, tx, registry } = scope;
  const callerFeature = type.split(":")[0] ?? "";
  return async (qualifiedName) => {
    const label = `ctx.dispatch.projectionProgress("${qualifiedName}")`;
    const known = registry.getAllMultiStreamProjections();
    if (!known.has(qualifiedName)) {
      throw new InternalError({
        message: `${label} — multi-stream projection not registered. Known: ${[...known.keys()].join(", ") || "(none)"}`,
      });
    }
    const owner = qualifiedName.split(":")[0] ?? "";
    const requires = registry.getFeature(callerFeature)?.requires ?? [];
    if (owner !== callerFeature && !requires.includes(owner)) {
      throw new InternalError({
        message: `${label} — handler "${type}" may only ask projections of its own feature or of a feature it lists in r.requires; "${owner}" is neither.`,
      });
    }
    const db = requireDbSource(ctx, tx, label);
    return runInSystemRowLevelSecurityScope(
      "projection progress reads the consumer cursor and one event timestamp, no tenant rows",
      async () => {
        const state = await getConsumerState(db, qualifiedName);
        if (state === null) return null;
        const lastEventCreatedAt = await getCreatedAtOfLatestEventUpTo(
          db,
          state.lastProcessedEventId,
        );
        return lastEventCreatedAt === null
          ? null
          : { position: state.lastProcessedEventId, lastEventCreatedAt };
      },
    );
  };
}
