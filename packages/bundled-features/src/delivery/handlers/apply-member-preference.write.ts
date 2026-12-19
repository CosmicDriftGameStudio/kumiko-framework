import { defineWriteHandler, SYSTEM_ROLE } from "@cosmicdrift/kumiko-framework/engine";
import { InternalError } from "@cosmicdrift/kumiko-framework/errors";
import {
  DELIVERY_MODES,
  FOLLOW_DEFAULT,
  type PolicySetter,
} from "@cosmicdrift/kumiko-types/notification-settings";
import * as z from "zod";
import {
  isPreparedPreference,
  prepareMemberPreference,
  writeMemberPreference,
} from "../member-preference-write.ts";
import { resolvePersonNames, setterOf } from "../member-settings-data.ts";

export const applyMemberPreferenceWrite = defineWriteHandler({
  name: "applyMemberPreference",
  schema: z.object({
    userId: z.string().min(1),
    notificationType: z.string().min(1),
    channel: z.string().min(1),
    mode: z.enum([...DELIVERY_MODES, FOLLOW_DEFAULT]),
    // Whether the person is a SystemAdmin: the actor here is the system, so its roles do not say.
    isOperator: z.boolean(),
  }),
  access: { roles: [SYSTEM_ROLE] },
  // Only reachable from setPreference with scope "all-memberships", which takes the userId
  // from the signed-in session and the tenant from that person's own memberships.
  agent: { expose: false },
  description:
    "Writes one notification choice of a person into the tenant it runs in, after checking that tenant's own locked default; dispatched by setPreference for several memberships at once, not meant for UI callers.",
  handler: async (event, ctx) => {
    const prepared = prepareMemberPreference(ctx.registry, event.payload, event.payload.isOperator);
    if (!isPreparedPreference(prepared)) return prepared;
    if (!ctx.systemDb) {
      throw new InternalError({
        message: "applyMemberPreference: ctx.systemDb missing on a system-scoped handler",
      });
    }
    const db = ctx.systemDb.scopedTo(event.user.tenantId);
    const outcome = await writeMemberPreference({
      db,
      registry: ctx.registry,
      actor: event.user,
      userId: event.payload.userId,
      prepared,
    });
    if (outcome.status === "failed") return outcome.failure;
    const lockedBy: PolicySetter | null =
      outcome.status === "locked"
        ? setterOf(
            await resolvePersonNames(db, [outcome.lock.setByUserId]),
            outcome.lock.setByUserId,
          )
        : null;
    return { isSuccess: true, data: { status: outcome.status, lockedBy } };
  },
});
