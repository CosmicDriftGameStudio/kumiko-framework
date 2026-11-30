import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { LETTER_STATE } from "../constants.ts";
import { letterExecutor } from "../entity.ts";
import { closeClaimWithoutBooking } from "../letter-usage.ts";
import { LetterIdSchema } from "../payloads.ts";
import { APPLIED, internalAccess, NOT_APPLIED } from "./internal-shared.ts";

export const returnThrottledHandoverHandler = defineWriteHandler({
  name: "return-throttled-handover",
  schema: LetterIdSchema,
  access: internalAccess,
  agent: { expose: false },
  description:
    "Internal: puts a letter back to approved that the provider refused to take because it was throttling; nothing was created there, so the claim and its reservation go back. The handover job retries after its own delay, hence no approved event is appended.",
  handler: async (event, ctx) => {
    const letter = await letterExecutor.detail({ id: event.payload.letterId }, event.user, ctx.db);
    if (letter === null || letter.status !== LETTER_STATE.submitting) return NOT_APPLIED;
    const moved = await letterExecutor.update(
      { id: letter.id, changes: { status: LETTER_STATE.approved } },
      event.user,
      ctx.db,
      { skipOptimisticLock: true, expect: { status: LETTER_STATE.submitting } },
    );
    if (!moved.isSuccess) return NOT_APPLIED;
    await closeClaimWithoutBooking(ctx, letter.id, letter.quotedNet?.amount ?? 0);
    return APPLIED;
  },
});
