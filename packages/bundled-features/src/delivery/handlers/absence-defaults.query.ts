import { defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import * as z from "zod";
import { lastSubstituteOf, membersAmong } from "../absence-members.ts";

// What the absence form starts with: the caller, today, and the substitute they named last time.
export const absenceDefaultsQuery = defineQueryHandler({
  name: "absence-defaults",
  schema: z.object({}),
  access: {
    openToAll: {
      reason:
        "returns starting values for the caller's own absence form; only the caller's own " +
        "entries in their own tenant are read",
    },
  },
  rateLimit: {
    disabled: true,
    reason:
      "self-scoped read that fills a form when it opens; a per-tenant bucket would throttle " +
      "the whole team, the L1 IP limit still applies",
  },
  description:
    "Returns the starting values of the absence form: the calling person, today in the tenant's time zone and the substitute that person named last.",
  systemScope: true,
  handler: async (query, ctx) => {
    const { id: userId, tenantId } = query.user;
    const db = ctx.systemDb.scopedTo(tenantId);
    const lastSubstitute = await lastSubstituteOf(db, tenantId, userId);
    // Someone who has left the tenant would be refused on submit, so the form does not prefill them.
    const substituteUserId =
      lastSubstitute !== undefined &&
      (await membersAmong(db, tenantId, [lastSubstitute])).has(lastSubstitute)
        ? lastSubstitute
        : undefined;
    return {
      userId,
      startsOn: ctx.tz.today(ctx.tz.tenant).toString(),
      ...(substituteUserId !== undefined && { substituteUserId }),
    };
  },
});
