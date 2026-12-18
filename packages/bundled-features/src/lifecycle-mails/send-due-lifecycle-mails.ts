import { fetchOne, type TenantDb } from "@cosmicdrift/kumiko-framework/db";
import type { JobContext, NotifyDelivery } from "@cosmicdrift/kumiko-framework/engine";
import type { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { readTenantName, type TenantLifecycleStatus, tenantTable } from "../tenant/index.ts";
import {
  DEFAULT_LIFECYCLE_OWNER_ROLES,
  EMAIL_CHANNEL,
  type LifecycleMailStepStatus,
} from "./constants.ts";
import { loadTenantOwners } from "./load-tenant-owners.ts";
import type { LifecycleAnnouncementDefinition, LifecycleMailsOptions } from "./options.ts";
import { lifecycleMailStepTable } from "./state-table.ts";
import {
  announcementStepId,
  parseLifecycleStartDate,
  selectDueAnnouncements,
  selectDueLifecycleStep,
} from "./step-plan.ts";

async function loadHandledStepIds(db: TenantDb, userId: string): Promise<ReadonlySet<string>> {
  const rows = await db.selectMany<{ stepId: string }>(lifecycleMailStepTable, {
    tenantId: db.tenantId,
    userId,
  });
  return new Set(rows.map((row) => row.stepId));
}

async function recordSteps(
  db: TenantDb,
  userId: string,
  steps: readonly { readonly id: string }[],
  status: LifecycleMailStepStatus,
  at: Temporal.Instant,
): Promise<void> {
  for (const step of steps) {
    await db.insertOne(lifecycleMailStepTable, {
      tenantId: db.tenantId,
      userId,
      stepId: step.id,
      status,
      at,
    });
  }
}

// A skip is final when the user chose it (no consent, unsubscribed), the mail already went out or
// the catalog rules it out for good (channel not provided, expired, no longer a member), the address
// or is blocked; channel_disabled, rate_limited, no_address and held (an operator pause that is
// still active) are transient, so the step stays open.
const FINAL_SKIP_REASONS: ReadonlySet<string> = new Set([
  "preference_disabled",
  "unsubscribed",
  "duplicate_idempotency_key",
  "channel_not_allowed",
  "expired",
  "already_read",
  "not_a_member",
  "recipient_deleted",
  "address_blocked",
]);

function settlesStep(delivery: NotifyDelivery): boolean {
  if (delivery.status === "sent" || delivery.status === "queued") return true;
  return (
    delivery.status === "skipped" &&
    delivery.error !== null &&
    FINAL_SKIP_REASONS.has(delivery.error)
  );
}

type StepOutcome = "sent" | "skipped" | "open";

// Mail goes out per owner and only over email, so one owner's transient failure or another
// channel's final skip cannot settle the step for someone else.
export function outcomeOf(deliveries: readonly NotifyDelivery[]): StepOutcome {
  if (deliveries.length === 0 || !deliveries.every(settlesStep)) return "open";
  return deliveries.some((d) => d.status === "sent" || d.status === "queued") ? "sent" : "skipped";
}

type Owner = Awaited<ReturnType<typeof loadTenantOwners>>[number];

type OwnerMail = {
  readonly stepId: string;
  readonly notificationType: string;
  readonly priority?: "critical";
};

type SendToOwner = (owner: Owner, mail: OwnerMail) => Promise<StepOutcome>;

function createOwnerMailer(ctx: JobContext, options: LifecycleMailsOptions): SendToOwner {
  const tenantId = ctx.systemUser.tenantId;
  const notify = ctx.notify;
  if (!notify) throw new Error("lifecycle-mails: ctx.notify missing, mount delivery");

  // Resolved lazily: tenant name and app data are only needed once some owner has a mail to send.
  let mailData: Readonly<Record<string, unknown>> | undefined;
  return async ({ userId, locale }, { stepId, notificationType, priority }) => {
    mailData ??= {
      ...(await options.data?.(ctx)),
      app: options.appName ?? "",
      tenant: await readTenantName(ctx, tenantId),
    };
    const result = await notify(notificationType, {
      to: userId,
      ...(locale !== null && { locale }),
      ...(priority !== undefined && { priority }),
      channels: [EMAIL_CHANNEL],
      immediate: true,
      data: mailData,
      idempotencyKey: `${tenantId}:${stepId}:${userId}`,
    });
    return outcomeOf(result.deliveries);
  };
}

async function sendAnnouncements(
  ctx: JobContext,
  announcements: readonly LifecycleAnnouncementDefinition[],
  owners: readonly Owner[],
  sendToOwner: SendToOwner,
  now: Temporal.Instant,
): Promise<void> {
  if (announcements.length === 0) return;
  for (const owner of owners) {
    const handled = await loadHandledStepIds(ctx.db, owner.userId);
    for (const announcement of announcements) {
      const stepId = announcementStepId(announcement);
      if (handled.has(stepId)) continue;
      const { notificationType } = announcement;
      const outcome = await sendToOwner(owner, { stepId, notificationType, priority: "critical" });
      if (outcome === "open") continue;
      await recordSteps(ctx.db, owner.userId, [{ id: stepId }], outcome, now);
    }
  }
}

export async function sendDueLifecycleMails(
  ctx: JobContext,
  options: LifecycleMailsOptions,
): Promise<void> {
  if (options.steps.length === 0 && (options.announcements ?? []).length === 0) return;
  const tenant = await fetchOne<{
    status: TenantLifecycleStatus;
    insertedAt: Temporal.Instant;
  }>(ctx.db.unsafeRawAllTenants(), tenantTable, { id: ctx.systemUser.tenantId });
  // skip: only active tenants get mails; others are already in a lifecycle step
  if (tenant?.status !== "active") return;

  const now = ctx.tz.now();
  const startDate = parseLifecycleStartDate(options.startDate);
  const sendToOwner = createOwnerMailer(ctx, options);
  const owners = await loadTenantOwners(ctx, options.ownerRoles ?? DEFAULT_LIFECYCLE_OWNER_ROLES);
  const announcements = selectDueAnnouncements({
    announcements: options.announcements ?? [],
    tenantCreatedAt: tenant.insertedAt,
    now,
  });
  await sendAnnouncements(ctx, announcements, owners, sendToOwner, now);

  if (options.stopWhen && (await options.stopWhen(ctx))) return;
  for (const owner of owners) {
    const { userId } = owner;
    const { send, skip } = selectDueLifecycleStep({
      steps: options.steps,
      tenantCreatedAt: tenant.insertedAt,
      now,
      startDate,
      handledStepIds: await loadHandledStepIds(ctx.db, userId),
    });
    if (send === null) {
      await recordSteps(ctx.db, userId, skip, "skipped", now);
      continue;
    }
    const outcome = await sendToOwner(owner, {
      stepId: send.id,
      notificationType: send.notificationType,
    });
    if (outcome === "open") continue;
    await recordSteps(ctx.db, userId, skip, "skipped", now);
    await recordSteps(ctx.db, userId, [send], outcome, now);
  }
}
