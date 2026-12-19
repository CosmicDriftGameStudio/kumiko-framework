import { createEventStoreExecutor, fetchOne } from "@cosmicdrift/kumiko-framework/db";
import { defineWriteHandler } from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { unprocessable } from "../../shared/index.ts";
import { type AbsenceStored, isTeamLeader } from "../absence-members.ts";
import { deliveryAbsenceEntity, deliveryAbsencesTable } from "../tables.ts";
import { DeliveryErrors } from "../web/public-names.ts";

const absenceExecutor = createEventStoreExecutor(deliveryAbsencesTable, deliveryAbsenceEntity, {
  entityName: "delivery-absence",
});

export const endAbsenceWrite = defineWriteHandler({
  name: "endAbsence",
  schema: z.object({ id: z.string().uuid() }),
  access: {
    openToAll: {
      reason:
        "the absent person ends their own absence, the team leader any absence of the team; " +
        "the row is looked up inside the caller's own tenant and the role is checked here",
    },
  },
  description:
    "Ends an absence right away: from then on nothing more goes to the substitute. The absent person or the team leader can do it.",
  systemScope: true,
  handler: async (event, ctx) => {
    const { id: callerId, tenantId } = event.user;
    const db = ctx.systemDb.scopedTo(tenantId);
    const absence = await fetchOne<AbsenceStored>(db, deliveryAbsencesTable, {
      id: event.payload.id,
      tenantId,
    });
    if (absence === undefined || (absence.userId !== callerId && !isTeamLeader(event.user))) {
      return unprocessable(DeliveryErrors.absenceNotFound, "delivery.errors.absenceNotFound");
    }
    if (absence.cancelledAt !== null || absence.endsOn < ctx.tz.today(ctx.tz.tenant).toString()) {
      return unprocessable(
        DeliveryErrors.absenceAlreadyEnded,
        "delivery.errors.absenceAlreadyEnded",
      );
    }
    const ended = await absenceExecutor.update(
      {
        id: absence.id,
        version: absence.version,
        changes: { cancelledAt: Temporal.Now.instant() },
      },
      event.user,
      db,
    );
    if (!ended.isSuccess) return ended;
    return { isSuccess: true, data: { id: absence.id } };
  },
});
