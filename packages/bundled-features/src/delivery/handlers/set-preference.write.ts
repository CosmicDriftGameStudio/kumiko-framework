import {
  createSystemUser,
  defineWriteHandler,
  type HandlerContext,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  DELIVERY_MODES,
  FOLLOW_DEFAULT,
  type PreferenceTenantResult,
  type SetPreferenceResult,
} from "@cosmicdrift/kumiko-types/notification-settings";
import * as z from "zod";
import { unprocessable } from "../../shared/index.ts";
import { preferenceFieldsOfMode } from "../effective-delivery-mode.ts";
import {
  isPreparedPreference,
  type PreparedPreference,
  prepareMemberPreference,
  writeMemberPreference,
} from "../member-preference-write.ts";
import {
  type OwnMembership,
  readRecipientTenants,
  resolvePersonNames,
  setterOf,
} from "../member-settings-data.ts";
import { DeliveryErrors, DeliveryHandlers } from "../web/public-names.ts";

const appliedSchema = z.object({
  status: z.enum(["written", "locked"]),
  lockedBy: z
    .union([
      z.object({ kind: z.literal("person"), displayName: z.string() }),
      z.object({ kind: z.literal("removed") }),
    ])
    .nullable(),
});

// Another tenant runs through its own handler call, so its team default is checked there and one
// failing tenant does not undo the others.
async function writeInOtherTenant(
  ctx: Pick<HandlerContext, "dispatch" | "obs">,
  membership: OwnMembership,
  userId: string,
  prepared: PreparedPreference,
): Promise<PreferenceTenantResult> {
  const base = { tenantId: membership.tenantId, tenantName: membership.tenantName };
  try {
    const result = await ctx.dispatch.writeAs(
      createSystemUser(membership.tenantId),
      DeliveryHandlers.applyMemberPreference,
      { userId, ...prepared },
    );
    const applied = result.isSuccess ? appliedSchema.safeParse(result.data) : undefined;
    if (applied?.success !== true) {
      ctx.obs.log.warn("delivery.set-preference.tenant-failed", {
        tenantId: membership.tenantId,
        code: result.isSuccess ? "unexpected_answer" : result.error.code,
      });
      return { ...base, status: "failed" };
    }
    return applied.data.status === "locked" && applied.data.lockedBy !== null
      ? { ...base, status: "locked", lockedBy: applied.data.lockedBy }
      : { ...base, status: applied.data.status };
  } catch (error) {
    ctx.obs.log.warn("delivery.set-preference.tenant-failed", {
      tenantId: membership.tenantId,
      error: error instanceof Error ? error.message : "unknown",
    });
    return { ...base, status: "failed" };
  }
}

export const createSetPreferenceWrite = (collectedHours: readonly number[]) =>
  defineWriteHandler({
    name: "setPreference",
    schema: z.object({
      notificationType: z.string(), // qualified name, "*" or "category:<id>"
      channel: z.string(), // "inApp", "email", etc. or "*"
      // Either enabled or mode; mode adds "when-unread" to on and off, and "default" takes the own
      // choice back so the team default applies again.
      enabled: z.boolean().optional(),
      mode: z.enum([...DELIVERY_MODES, FOLLOW_DEFAULT]).optional(),
      // "all-memberships" writes into every tenant the signed-in person belongs to; tenants whose
      // locked team default is stronger are skipped and named in the result.
      scope: z.enum(["current", "all-memberships"]).default("current"),
      // Narrows "all-memberships" to these tenants; only tenants the person receives notifications in count (memberships, plus the system
      // tenant for an active SystemAdmin), any other id is ignored.
      tenantIds: z.array(z.uuid()).max(100).optional(),
    }),
    // Every user manages their own preferences; tenant+user scoping is on the WHERE.
    access: {
      openToAll: {
        reason:
          "each signed-in user changes only their own notification preferences; the " +
          "write is scoped to the caller's own userId and, for all-memberships, to the tenants " +
          "read from the database for that person (their memberships, plus the system tenant for an active SystemAdmin), never from the payload",
      },
    },
    description:
      "Sets one notification type and channel combination for the calling user, either in the current tenant or in all their tenants at once, where either side may be the wildcard * as a catch-all; use it when a user changes their own notification settings.",
    systemScope: true,
    handler: async (event, ctx) => {
      const prepared = prepareMemberPreference(ctx.registry, event.payload, collectedHours);
      if (!isPreparedPreference(prepared)) return prepared;
      const { id: userId, tenantId } = event.user;
      const { scope, tenantIds } = event.payload;
      if (scope === "current" && tenantIds !== undefined) {
        return unprocessable(
          DeliveryErrors.tenantIdsNeedAllMemberships,
          "delivery.errors.tenantIdsNeedAllMemberships",
        );
      }
      // delivery runs in system-scope (feature.ts r.systemScope()) — ctx.systemDb
      // is guaranteed there. No client-supplied userId exists on this payload;
      // scopedTo is the enforcement path that keeps it that way.
      const db = ctx.systemDb.scopedTo(tenantId);
      const summary = {
        notificationType: prepared.notificationType,
        channel: prepared.channel,
        ...(prepared.mode !== FOLLOW_DEFAULT && {
          enabled: preferenceFieldsOfMode(prepared.mode).enabled,
        }),
        mode: prepared.mode,
      };
      const writeHere = () =>
        writeMemberPreference({ db, registry: ctx.registry, actor: event.user, userId, prepared });

      if (scope === "current") {
        const outcome = await writeHere();
        if (outcome.status === "failed") return outcome.failure;
        if (outcome.status === "locked") {
          return unprocessable(DeliveryErrors.lockedByPolicy, "delivery.errors.lockedByPolicy", {
            mode: outcome.lock.mode,
            setByUserId: outcome.lock.setByUserId,
          });
        }
        return { isSuccess: true, data: summary satisfies SetPreferenceResult };
      }

      // The recipient tenants come from the database only; tenantIds can just narrow them. Without the
      // current tenant in the selection nothing is written there.
      const memberships = (
        await readRecipientTenants(ctx.systemDb, ctx.registry, userId, ctx.locale)
      ).filter((membership) => tenantIds === undefined || tenantIds.includes(membership.tenantId));
      const outcome = memberships.some((membership) => membership.tenantId === tenantId)
        ? await writeHere()
        : undefined;
      const results: PreferenceTenantResult[] = [];
      for (const membership of memberships) {
        if (membership.tenantId !== tenantId) {
          results.push(await writeInOtherTenant(ctx, membership, userId, prepared));
          continue;
        }
        const base = { tenantId, tenantName: membership.tenantName };
        if (outcome === undefined || outcome.status === "failed")
          results.push({ ...base, status: "failed" });
        else if (outcome.status === "written") results.push({ ...base, status: "written" });
        else {
          const names = await resolvePersonNames(db, [outcome.lock.setByUserId]);
          results.push({
            ...base,
            status: "locked",
            lockedBy: setterOf(names, outcome.lock.setByUserId),
          });
        }
      }
      return { isSuccess: true, data: { ...summary, results } satisfies SetPreferenceResult };
    },
  });
