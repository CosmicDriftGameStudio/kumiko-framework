import { selectMany, updateMany } from "@cosmicdrift/kumiko-framework/db";
import {
  type FeatureRegistrar,
  isFeatureEnabledForTenant,
} from "@cosmicdrift/kumiko-framework/engine";
import { isValidIanaTimeZone } from "@cosmicdrift/kumiko-framework/time";
import type { JobContext } from "@cosmicdrift/kumiko-types/handlers";
import type { Temporal } from "@cosmicdrift/kumiko-types/temporal";
import { decryptStoredPii, notificationCategoryTextsEn } from "../shared/index.ts";
import { resolveLiveTenantRoles } from "../tenant/index.ts";
import {
  PAT_EXPIRY_MAIL_VARIABLES,
  PAT_EXPIRY_NOTIFICATION_NAME,
  PAT_EXPIRY_NOTIFICATION_TYPE,
  patExpiryMailTemplates,
} from "./expiry-reminder-mail.ts";
import { apiTokenTable } from "./schema/api-token.ts";
import { PAT_FEATURE, type PatKind } from "./web/constants.ts";

export const PAT_REMINDER_DAYS_BEFORE = 14;
const REMINDER_WINDOW_MS = PAT_REMINDER_DAYS_BEFORE * 24 * 60 * 60 * 1000;
const MAIL_TIME_TO_LIVE_MINUTES = 7 * 24 * 60;

type DueToken = {
  readonly id: string;
  readonly userId: string;
  readonly name: string;
  readonly createdAt: Temporal.Instant;
  readonly expiresAt: Temporal.Instant;
};

function formatExpiryDate(
  locale: string,
  timeZone: string | null,
  expiresAt: Temporal.Instant,
): string {
  return new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: timeZone !== null && isValidIanaTimeZone(timeZone) ? timeZone : "UTC",
  }).format(expiresAt.epochMilliseconds);
}

async function remindExpiringTokens(ctx: JobContext): Promise<void> {
  const { notify } = ctx;
  // skip: a deployment without the delivery feature has nobody to notify.
  if (!notify) return;
  const tenantId = ctx.systemUser.tenantId;
  const enabled = ctx.services.effectiveFeatures;
  // skip: a tier without tokens refuses them, so there is nothing to keep running.
  if (enabled && !(await isFeatureEnabledForTenant(enabled, tenantId, PAT_FEATURE))) return;

  const now = ctx.tz.now();
  // A window instead of a due date: a missed run catches up, and older tokens need no backfill.
  const due = await selectMany<DueToken>(ctx.db, apiTokenTable, {
    tenantId,
    kind: "api",
    revokedAt: null,
    expiryReminderSentAt: null,
    expiresAt: { gt: now, lte: now.add({ milliseconds: REMINDER_WINDOW_MS }) },
  });

  for (const token of due) {
    const lifetimeMs = token.expiresAt.epochMilliseconds - token.createdAt.epochMilliseconds;
    if (lifetimeMs <= REMINDER_WINDOW_MS) continue;
    const owner = await resolveLiveTenantRoles(ctx.db, token.userId, tenantId);
    if (owner.kind !== "active") continue;

    const locale = patExpiryMailTemplates.templateLocale(
      PAT_EXPIRY_NOTIFICATION_TYPE,
      owner.locale ?? ctx.defaultLocale ?? "en",
    );
    const { deliveries } = await notify(PAT_EXPIRY_NOTIFICATION_TYPE, {
      to: token.userId,
      locale,
      data: {
        name: await decryptStoredPii(token.name, "name", "pat:expiry-reminder"),
        expiresOn: formatExpiryDate(locale, owner.timezone, token.expiresAt),
      },
      immediate: true,
    });
    // A failed or skipped send stays open and is retried by the next run.
    if (deliveries.some(({ status }) => status === "sent" || status === "queued")) {
      await updateMany(ctx.db, apiTokenTable, { expiryReminderSentAt: now }, { id: token.id });
    }
  }
}

export function registerTokenExpiryReminder(r: FeatureRegistrar, kinds: readonly PatKind[]): void {
  // skip: an app that accepts no api tokens has none that could be kept running.
  if (!kinds.includes("api")) return;
  r.translations({ keys: notificationCategoryTextsEn(["account-access"]) });
  r.notification({
    name: PAT_EXPIRY_NOTIFICATION_NAME,
    catalog: {
      kind: "security",
      category: "account-access",
      channels: { email: "on" },
      timeToLiveMinutes: MAIL_TIME_TO_LIVE_MINUTES,
    },
    variables: PAT_EXPIRY_MAIL_VARIABLES,
    localizedTemplate: patExpiryMailTemplates.localizedTemplate(PAT_EXPIRY_NOTIFICATION_NAME),
  });
  r.job({
    name: "remind-expiring-tokens",
    trigger: { maintenance: true },
    perTenant: true,
    includeSystemTenant: true,
    concurrency: "skip",
    handler: async (_payload, ctx) => remindExpiringTokens(ctx),
  });
}
