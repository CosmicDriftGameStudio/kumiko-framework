import { fetchOne, selectMany } from "@cosmicdrift/kumiko-framework/db";
import { access, defineQueryHandler } from "@cosmicdrift/kumiko-framework/engine";
import { createDeclaredI18n, resolveMailLocale } from "@cosmicdrift/kumiko-framework/i18n";
import * as z from "zod";
import { decryptStoredPii } from "../../shared/index.ts";
import { isPrincipalRowBlocked, userTable } from "../../user/index.ts";
import { type NotificationPreferenceRow, STANDING_CHOICE } from "../db/queries/preferences.ts";
import {
  readOwnMemberships,
  readPoliciesByTenant,
  resolvePersonNames,
  setterOf,
} from "../member-settings-data.ts";
import {
  catalogDeliveryMode,
  catalogEntryOf,
  isInAppNotice,
  overridesOptOut,
  teamDefaultFor,
} from "../notification-catalog.ts";
import { currentNotificationType, notificationTypeNames } from "../notification-type-aliases.ts";
import { notificationPreferencesTable } from "../tables.ts";
import type { UnsubscribePlan, UnsubscribePlanEntry } from "../web/settings-types.ts";

const MASK_DOTS = "\u2022\u2022\u2022";

// First character of the local part, then dots: enough to recognise the address, never the whole.
export function maskAddressForPage(address: string): string | null {
  const [local, domain, ...rest] = address.split("@");
  if (!local || !domain || rest.length > 0) return null;
  return `${Array.from(local)[0]}${MASK_DOTS}@${domain}`;
}

export const unsubscribePlanQuery = defineQueryHandler({
  name: "unsubscribePlan",
  schema: z.object({
    userId: z.string().min(1),
    notificationType: z.string().min(1),
    channel: z.string().min(1),
    // The mail's language, for the topic name on the page.
    locale: z.string().min(1).optional(),
  }),
  access: { roles: access.systemAdmin },
  // Only reachable via the signed unsubscribe route after verify(): the userId is the one the
  // token proved, and the tenants come from that person's own membership rows.
  agent: { expose: false },
  description:
    "Tells where an unsubscribe link for one notification takes effect for the person in its verified token: per tenant they belong to, whether it will switch off, is already off, or stays on because of a locked team default, plus the masked address; no tenants at all for a notification nobody can switch off; null for a notification without catalog entry or a person without tenants; dispatched by the signed unsubscribe route, not meant for UI callers.",
  systemScope: true,
  handler: async (query, ctx): Promise<UnsubscribePlan | null> => {
    const { userId, channel } = query.payload;
    const notificationType = currentNotificationType(ctx.registry, query.payload.notificationType);
    const entry = catalogEntryOf(ctx.registry, notificationType);
    if (entry === undefined) return null;
    const topic = createDeclaredI18n(ctx.registry).t(
      `delivery.category.${entry.category}.label`,
      resolveMailLocale(query.payload.locale ?? "en"),
    );
    // Nobody can switch these off. Links in mails from before the notification became a security
    // one still exist: without an entry that works, the page says the mails keep coming.
    if (overridesOptOut(entry) || isInAppNotice(entry, channel)) {
      return { entries: [], maskedAddress: null, topic };
    }

    const memberships = await readOwnMemberships(ctx.systemDb, userId);
    // skip: the person left every tenant, the link acts on the tenant it was sent from
    if (memberships.length === 0) return null;
    const tenantIds = memberships.map((membership) => membership.tenantId);
    const policiesByTenant = await readPoliciesByTenant(ctx.systemDb, tenantIds);
    const db = ctx.systemDb.acknowledgeCrossTenant(
      "reads the verified person's own preference rows and address across their own tenants for the unsubscribe page",
    );
    const rows = await selectMany<NotificationPreferenceRow & { tenantId: string }>(
      db,
      notificationPreferencesTable,
      { userId, tenantId: tenantIds, ...STANDING_CHOICE },
    );
    const lockers = [...policiesByTenant.values()].flatMap((policies) =>
      policies.map((policy) => policy.setByUserId),
    );
    const names = await resolvePersonNames(db, lockers);

    const entries = memberships.map(({ tenantId, tenantName }): UnsubscribePlanEntry => {
      const policies = policiesByTenant.get(tenantId) ?? [];
      const mode = catalogDeliveryMode({
        entry,
        rows: rows.filter((row) => row.tenantId === tenantId),
        policies,
        names: notificationTypeNames(ctx.registry, notificationType),
        channelName: channel,
      });
      const teamDefault = teamDefaultFor(entry, channel, policies);
      if (teamDefault?.locked === true && teamDefault.mode !== "never") {
        const policy = policies.find(
          (row) => row.category === entry.category && row.channel === channel,
        );
        return {
          tenantId,
          tenantName,
          state: "locked",
          lockedBy: setterOf(names, policy?.setByUserId ?? null),
        };
      }
      return { tenantId, tenantName, state: mode === "never" ? "already-off" : "will-unsubscribe" };
    });

    const user = await fetchOne<{
      email: unknown;
      status: Parameters<typeof isPrincipalRowBlocked>[0]["status"];
      isDeleted: boolean;
    }>(db, userTable, { id: userId });
    const address =
      user === undefined || isPrincipalRowBlocked(user) || typeof user.email !== "string"
        ? null
        : await decryptStoredPii(user.email, "email", "delivery:unsubscribe-plan");
    return {
      entries,
      maskedAddress: address === null ? null : maskAddressForPage(address),
      topic,
    };
  },
});
