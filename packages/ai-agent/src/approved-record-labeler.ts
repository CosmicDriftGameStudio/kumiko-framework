import type { HandlerContext, SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import type { ReferenceLabelFields } from "./reference-label-lookup.ts";
import { createContextToolDispatcher } from "./tool-dispatcher.ts";
import type { ToolTurnPayload } from "./types.ts";
import { writtenRecordLabel } from "./written-record-labels.ts";
import { writtenRecordRefOf } from "./written-records.ts";

export type ApprovedRecordLabeler = (payload: ToolTurnPayload) => Promise<string | undefined>;

/** Names a record an approved step wrote, read as the caller like the closing's record list. */
export function approvedRecordLabeler(
  ctx: HandlerContext,
  user: SessionUser,
  labelFields: ReferenceLabelFields | undefined,
): ApprovedRecordLabeler {
  const deps = {
    registry: ctx.registry,
    dispatcher: createContextToolDispatcher(ctx),
    user,
    ...(labelFields !== undefined && { labelFields }),
  };
  return async (payload) => {
    const ref = writtenRecordRefOf(payload, ctx.registry);
    return ref === undefined ? undefined : writtenRecordLabel(deps, ref);
  };
}

// The claim and the tool write are already committed here: a failing label lookup must not abort the approve.
export async function labeledToolPayload(
  log: HandlerContext["obs"]["log"],
  labelRecord: ApprovedRecordLabeler,
  payload: ToolTurnPayload,
): Promise<ToolTurnPayload> {
  try {
    const recordLabel = await labelRecord(payload);
    return recordLabel === undefined ? payload : { ...payload, recordLabel };
  } catch (error) {
    log.warn("[ai-agent] record label lookup failed, the turn has no label", {
      toolCallId: payload.toolCallId,
      error,
    });
    return payload;
  }
}
