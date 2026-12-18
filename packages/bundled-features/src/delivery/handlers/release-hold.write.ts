import { fetchOne } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createSystemUser,
  defineWriteHandler,
  SYSTEM_TENANT_ID,
} from "@cosmicdrift/kumiko-framework/engine";
import { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import * as z from "zod";
import { unprocessable } from "../../shared/index.ts";
import { DeliveryErrors } from "../constants.ts";
import type { DeliveryHoldRow } from "../delivery-hold.ts";
import { deliveryHoldsTable } from "../tables.ts";
import { HOLD_CROSS_TENANT_REASON, holdExecutor } from "./hold-delivery.write.ts";

export const releaseHoldWrite = defineWriteHandler({
  name: "releaseHold",
  schema: z.object({
    id: z.string().uuid(),
    // send: what waited goes out now; discard: what waited is dropped, only new mail goes out.
    mode: z.enum(["send", "discard"]),
  }),
  access: { roles: access.systemAdmin },
  agent: { expose: false, risk: "high" },
  description:
    "Ends a delivery hold. With mode send the waiting messages go out (after their usual checks), with mode discard they are dropped as held.",
  systemScope: true,
  handler: async (event, ctx) => {
    const db = ctx.systemDb.acknowledgeCrossTenant(HOLD_CROSS_TENANT_REASON);
    const hold = await fetchOne<DeliveryHoldRow & { version: number }>(db, deliveryHoldsTable, {
      id: event.payload.id,
    });
    if (hold === undefined) {
      return unprocessable(DeliveryErrors.holdNotFound, "delivery.errors.holdNotFound");
    }
    if (hold.status === "released") {
      return unprocessable(
        DeliveryErrors.holdAlreadyReleased,
        "delivery.errors.holdAlreadyReleased",
      );
    }
    const released = await holdExecutor.update(
      {
        id: hold.id,
        version: hold.version,
        changes: {
          status: "released",
          releaseMode: event.payload.mode,
          releasedAt: Temporal.Now.instant(),
          releasedByUserId: event.user.id,
        },
      },
      createSystemUser(SYSTEM_TENANT_ID),
      db,
    );
    if (!released.isSuccess) return released;
    return { isSuccess: true, data: { id: hold.id, mode: event.payload.mode } };
  },
});
