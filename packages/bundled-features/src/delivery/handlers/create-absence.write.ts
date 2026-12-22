import {
  acquireNamespacedAdvisoryLock,
  createEventStoreExecutor,
  selectMany,
} from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";
import { unprocessable } from "../../shared/index.ts";
import { isTeamLeader, membersAmong, namedMembers } from "../absence-members.ts";
import { deliveryAbsenceEntity, deliveryAbsencesTable } from "../tables.ts";
import { DeliveryErrors } from "../web/public-names.ts";

const absenceExecutor = createEventStoreExecutor(deliveryAbsencesTable, deliveryAbsenceEntity, {
  entityName: "delivery-absence",
});

const ABSENCE_LOCK_NAMESPACE = 0x61627365; // 'abse'
const ABSENCE_LOCK_REASON =
  "takes a transaction-scoped advisory lock per tenant and person, so two parallel submits cannot " +
  "both pass the overlap check; no table is read or written through the raw connection";

export const createAbsenceWrite = defineWriteHandler({
  name: "createAbsence",
  schema: z.object({
    userId: z.string().min(1),
    substituteUserId: z.string().min(1),
    startsOn: z.string().date(),
    endsOn: z.string().date(),
  }),
  access: {
    openToAll: {
      reason:
        "a member enters an absence only for themselves; the team leader may enter it for any " +
        "member. The handler checks the role, that both people are active members of the " +
        "caller's own tenant, and never reads a tenant from the payload",
    },
  },
  description:
    "Enters an absence: from the first to the last day the person is away, the notifications marked as substitutable also go to the named substitute. A member enters it for themselves, the team leader for anyone in the team.",
  systemScope: true,
  escapeHatch: { grants: ["unsafeRaw"], reason: ABSENCE_LOCK_REASON },
  handler: async (event, ctx) => {
    const { userId, substituteUserId, startsOn, endsOn } = event.payload;
    const { id: callerId, tenantId } = event.user;
    const db = ctx.systemDb.scopedTo(tenantId);

    if (userId !== callerId && !isTeamLeader(event.user)) {
      return unprocessable(DeliveryErrors.absenceOnlyOwn, "delivery.errors.absenceOnlyOwn");
    }
    if (userId === substituteUserId) {
      return unprocessable(DeliveryErrors.absenceSamePerson, "delivery.errors.absenceSamePerson");
    }
    if (endsOn < startsOn) {
      return unprocessable(
        DeliveryErrors.absenceEndBeforeStart,
        "delivery.errors.absenceEndBeforeStart",
      );
    }
    if (endsOn < ctx.tz.today(ctx.tz.tenant).toString()) {
      return unprocessable(DeliveryErrors.absenceInPast, "delivery.errors.absenceInPast");
    }
    const members = await membersAmong(db, tenantId, [userId, substituteUserId]);
    if (!members.has(userId) || !members.has(substituteUserId)) {
      return unprocessable(DeliveryErrors.absenceNotMember, "delivery.errors.absenceNotMember");
    }

    await acquireNamespacedAdvisoryLock(
      ctx.systemDb.unsafeRaw(ABSENCE_LOCK_REASON),
      ABSENCE_LOCK_NAMESPACE,
      `${tenantId}:${userId}`,
    );
    const ofPerson = await selectMany<{
      startsOn: string;
      endsOn: string;
      cancelledAt: unknown;
    }>(db, deliveryAbsencesTable, { tenantId, userId });
    const overlapping = ofPerson.find(
      (other) => other.cancelledAt === null && other.startsOn <= endsOn && other.endsOn >= startsOn,
    );
    if (overlapping !== undefined) {
      const [person] = await namedMembers(db, tenantId, [userId]);
      return unprocessable(DeliveryErrors.absenceOverlap, "delivery.errors.absenceOverlap", {
        name: person?.name ?? "",
        from: overlapping.startsOn,
        to: overlapping.endsOn,
      });
    }

    const id = generateId();
    const created = await absenceExecutor.create(
      { id, userId, substituteUserId, startsOn, endsOn, setByUserId: callerId },
      event.user,
      db,
    );
    if (!created.isSuccess) return created;
    return { isSuccess: true, data: { id } };
  },
});
