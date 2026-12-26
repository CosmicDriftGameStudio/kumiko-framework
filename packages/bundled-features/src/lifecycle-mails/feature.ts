import { deleteMany, deriveEntityTableMeta } from "@cosmicdrift/kumiko-framework/db";
import {
  bootRuleError,
  defineFeature,
  EXT_TENANT_DATA,
  EXT_USER_DATA,
  type FeatureDefinition,
  QnTypes,
  qn,
  type TenantDataDestroyHook,
} from "@cosmicdrift/kumiko-framework/engine";
import { DELIVERY_PLATFORM_MAIL_EXTENSION } from "../delivery/index.ts";
import { LIFECYCLE_MAILS_BOOT_RULES } from "./boot-rules.ts";
import { LIFECYCLE_MAIL_STATE_ENTITY, LIFECYCLE_MAILS_FEATURE } from "./constants.ts";
import type { LifecycleMailsOptions } from "./options.ts";
import { sendDueLifecycleMails } from "./send-due-lifecycle-mails.ts";
import { lifecycleMailStepEntity, lifecycleMailStepTable } from "./state-table.ts";
import {
  parseLifecycleStartDate,
  validateLifecycleAnnouncements,
  validateLifecycleSteps,
} from "./step-plan.ts";
import { lifecycleMailStepDeleteHook, lifecycleMailStepExportHook } from "./user-data-hooks.ts";

const SEND_JOB_ESCAPE_HATCH_REASON =
  "reads the tenant's creation time and lifecycle status on the system tenant, where the global tenant row lives";

const lifecycleMailStepDestroyHook: TenantDataDestroyHook = async (ctx) => {
  await deleteMany(ctx.db, lifecycleMailStepTable, { tenantId: ctx.tenantId });
};

/**
 * Opt-in by mounting. Sends the owners of a tenant the newest due step of a mail series by
 * tenant age, skipping older due steps. Opt-in and unsubscribe are enforced by delivery through
 * the notification types the app registers (requiresOptIn, unsubscribe). The option value carries
 * functions, so the feature is never deduplicated by options.
 */
export function createLifecycleMailsFeature(options: LifecycleMailsOptions): FeatureDefinition {
  parseLifecycleStartDate(options.startDate);
  validateLifecycleSteps(options.steps);
  const announcements = options.announcements ?? [];
  validateLifecycleAnnouncements(announcements);
  return defineFeature(LIFECYCLE_MAILS_FEATURE, (r) => {
    r.describe(
      'Automatic mail series by tenant age: sends the tenant owners the newest due step, marks older due steps as skipped, and stops when the app says so. Tenants created before the start date get nothing. `announcements` send one mail to the owners of every existing active tenant within a date window, for contract and service notices such as a new sub-processor; preferences and unsubscribes do not hold them back. With a `platformBrand` on the mail renderer, these mails wear the operator\'s look unless their catalog entry says `sender: "tenant"`.',
    );
    r.uiHints({
      displayLabel: "Lifecycle Mails",
      category: "notifications",
      recommended: false,
    });
    r.requires({ features: ["tenant", "tenant-lifecycle", "user", "delivery"] });

    r.bootCheck(({ features }) => {
      const registered = new Map(
        features.flatMap((feature) =>
          Object.entries(feature.notifications ?? {}).map(
            ([name, notification]) =>
              [qn(feature.name, QnTypes.notify, name), notification] as const,
          ),
        ),
      );
      const mails = [
        ...options.steps.map((step) => ({ ...step, kind: "step" })),
        ...announcements.map((announcement) => ({ ...announcement, kind: "announcement" })),
      ];
      for (const { kind, id, notificationType } of mails) {
        if (registered.has(notificationType)) continue;
        throw bootRuleError(LIFECYCLE_MAILS_BOOT_RULES.unknownNotificationType, {
          message: `[lifecycle-mails] ${kind} "${id}" names notification type "${notificationType}", which no mounted feature registers via r.notification.`,
        });
      }
      for (const { id, notificationType } of announcements) {
        const notification = registered.get(notificationType);
        if (notification?.requiresOptIn === true) {
          throw bootRuleError(LIFECYCLE_MAILS_BOOT_RULES.announcementRequiresOptIn, {
            message: `[lifecycle-mails] announcement "${id}" uses notification type "${notificationType}" with requiresOptIn; owners without consent would never get it.`,
          });
        }
        if (notification?.unsubscribe === true) {
          throw bootRuleError(LIFECYCLE_MAILS_BOOT_RULES.announcementUnsubscribable, {
            message: `[lifecycle-mails] announcement "${id}" uses notification type "${notificationType}" with unsubscribe; owners who unsubscribed would never get it.`,
          });
        }
      }
    });

    // The series and notices are the operator writing to its customers.
    for (const { notificationType } of [...options.steps, ...announcements]) {
      r.applyExtension({ name: DELIVERY_PLATFORM_MAIL_EXTENSION, entity: notificationType });
    }

    r.storeTable(deriveEntityTableMeta(lifecycleMailStepEntity, { source: "unmanaged" }), {
      reason: "read_side.lifecycle_mail_step_direct_write",
    });
    r.applyExtension({
      name: EXT_TENANT_DATA,
      entity: LIFECYCLE_MAIL_STATE_ENTITY,
      destroy: lifecycleMailStepDestroyHook,
    });
    r.applyExtension({
      name: EXT_USER_DATA,
      entity: LIFECYCLE_MAIL_STATE_ENTITY,
      export: lifecycleMailStepExportHook,
      delete: lifecycleMailStepDeleteHook,
    });

    r.job({
      name: "send-due-lifecycle-mails",
      trigger: { maintenance: true, wakesSleepingApp: false },
      perTenant: true,
      concurrency: "skip",
      escapeHatch: { grants: ["unsafeRaw"], reason: SEND_JOB_ESCAPE_HATCH_REASON },
      handler: async (_payload, ctx) => sendDueLifecycleMails(ctx, options),
    });
  });
}
