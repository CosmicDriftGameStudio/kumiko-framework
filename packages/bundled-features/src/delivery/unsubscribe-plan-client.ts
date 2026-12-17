import type { SignatureExtraRouteDeps } from "@cosmicdrift/kumiko-framework/api";
import { parseTenantId } from "@cosmicdrift/kumiko-framework/engine";
import { createFallbackLogger } from "@cosmicdrift/kumiko-framework/logging";
import type { PolicySetter } from "@cosmicdrift/kumiko-types/notification-settings";
import * as z from "zod";
import { restorePlanSchema } from "./unsubscribe-category.ts";
import type { TenantRestore, VerifiedUnsubscribe } from "./unsubscribe-tokens.ts";
import { DeliveryHandlers, DeliveryQueries } from "./web/public-names.ts";
import type { UnsubscribePlan } from "./web/settings-types.ts";

type UserToken = Extract<VerifiedUnsubscribe, { kind: "user" }>;

const setterSchema: z.ZodType<PolicySetter> = z.union([
  z.object({ kind: z.literal("person"), displayName: z.string() }),
  z.object({ kind: z.literal("removed") }),
]);

const planSchema: z.ZodType<UnsubscribePlan | null> = z
  .object({
    entries: z.array(
      z.object({
        tenantId: z.string(),
        tenantName: z.string(),
        state: z.enum(["will-unsubscribe", "already-off", "locked"]),
        lockedBy: setterSchema.optional(),
      }),
    ),
    maskedAddress: z.string().nullable(),
    topic: z.string(),
  })
  .nullable();

const writeAnswerSchema = z.object({
  status: z.enum(["unsubscribed", "locked"]),
  lockedBy: setterSchema.nullable(),
  restore: restorePlanSchema.nullable().optional(),
});

export type UnsubscribePlanRead =
  | { readonly kind: "plan"; readonly plan: UnsubscribePlan }
  // No catalog entry, or the person belongs to no tenant any more: the link acts on its own tenant.
  | { readonly kind: "none" }
  | { readonly kind: "unavailable" };

/** Where the link of this token takes effect. */
export async function readUnsubscribePlan(
  deps: SignatureExtraRouteDeps,
  verified: UserToken,
): Promise<UnsubscribePlanRead> {
  try {
    const answer = await deps.dispatchSystemQuery({
      handlerQn: DeliveryQueries.unsubscribePlan,
      tenantId: verified.tenantId,
      payload: {
        userId: verified.userId,
        notificationType: verified.notificationType,
        channel: verified.channel,
        ...(verified.locale !== undefined && { locale: verified.locale }),
      },
    });
    const parsed = planSchema.safeParse(answer);
    if (!parsed.success) return { kind: "unavailable" };
    return parsed.data === null ? { kind: "none" } : { kind: "plan", plan: parsed.data };
  } catch (err) {
    createFallbackLogger("delivery").warn("unsubscribe scope could not be read", {
      errorName: err instanceof Error ? err.name : typeof err,
    });
    return { kind: "unavailable" };
  }
}

export type AppliedUnsubscribe =
  | { readonly kind: "failed" }
  | {
      readonly kind: "applied";
      readonly plan: UnsubscribePlan;
      readonly anyChanged: boolean;
      // Per tenant that changed: what the undo puts back.
      readonly restore: readonly TenantRestore[];
    };

// Each tenant of the plan runs through the unsubscribe write itself, which checks that tenant's
// locked team default again with the state of that moment. A failure in one is reported, the
// others stay written.
export async function applyUnsubscribePlan(
  deps: SignatureExtraRouteDeps,
  verified: UserToken,
  plan: UnsubscribePlan,
): Promise<AppliedUnsubscribe> {
  const entries: UnsubscribePlan["entries"][number][] = [];
  const restore: TenantRestore[] = [];
  let anyChanged = false;
  let anyFailed = false;
  for (const entry of plan.entries) {
    const entryTenantId = parseTenantId(entry.tenantId);
    if (entryTenantId === null) continue;
    const result = await deps.dispatchSystemWrite({
      handlerQn: DeliveryHandlers.unsubscribeUser,
      tenantId: entryTenantId,
      payload: {
        userId: verified.userId,
        notificationType: verified.notificationType,
        channel: verified.channel,
      },
    });
    const answer = result.isSuccess ? writeAnswerSchema.safeParse(result.data) : undefined;
    if (answer?.success !== true) {
      anyFailed = true;
      continue;
    }
    if (answer.data.status === "locked") {
      entries.push({
        tenantId: entry.tenantId,
        tenantName: entry.tenantName,
        state: "locked",
        ...(answer.data.lockedBy === null ? {} : { lockedBy: answer.data.lockedBy }),
      });
    } else {
      anyChanged = true;
      const { restore: undo } = answer.data;
      // Nothing to put back where the topic was off already and no single row was touched.
      if (undo != null && (undo.mode !== "never" || undo.rows.length > 0)) {
        restore.push({ tenantId: entry.tenantId, ...undo });
      }
      entries.push({
        tenantId: entry.tenantId,
        tenantName: entry.tenantName,
        state: "will-unsubscribe",
      });
    }
  }
  if (anyFailed) return { kind: "failed" };
  return { kind: "applied", plan: { ...plan, entries }, anyChanged, restore };
}
