// A person whose mails bounced, for the delivery admin masks: delivered, then undeliverable, then
// not sent, plus one active and one released hold. Goes through the real handlers and waits for the
// send job like the app does, so the log shows what a support person would see.

import { seedAdmin } from "@cosmicdrift/kumiko-bundled-features/auth-email-password/seeding";
import {
  DEFAULT_PROOF_KEEP_DAYS,
  DeliveryHandlers,
  DeliveryQueries,
  deliveryProofsTable,
} from "@cosmicdrift/kumiko-bundled-features/delivery";
import type { SeedFn } from "@cosmicdrift/kumiko-dev-server";
import { updateMany } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  createSystemUser,
  type SessionUser,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { isSeedModeEnabled, runSeedWritesAt } from "@cosmicdrift/kumiko-framework/event-store";
import { NoticeKinds } from "../features/notices";
import {
  DELIVERY_ADMIN_TENANT,
  PLATFORM_ADMIN_EMAIL,
  PLATFORM_ADMIN_PASSWORD,
  TENANT_ADMIN_EMAIL,
  TENANT_ADMIN_PASSWORD,
} from "./auth-constants";

type LogRow = { readonly id: string; readonly channel: string; readonly status: string };

// ponytail: bounded polling, the send job has no seed hook
const WAIT_STEP_MS = 250;
const WAIT_STEPS = 80;
const ACTION_QN = "notices:notify:action-required";
// Human notes of the two holds; named constants because the reason lint reads literals as error codes.
const LIFTED_HOLD_NOTE = "Mailtext wurde geprüft";
const ACTIVE_HOLD_NOTE = "Falscher Betrag in der Abrechnung";
const DELIVERED_DAYS_AGO = 16;
const BOUNCED_DAYS_AGO = 3;
const SKIPPED_DAYS_AGO = 1;
const REMINDER_QN = "notices:notify:reminder";

function idOf(result: {
  readonly isSuccess: boolean;
  readonly data?: unknown;
}): string | undefined {
  const data = result.data;
  if (!result.isSuccess || typeof data !== "object" || data === null || !("id" in data)) {
    return undefined;
  }
  return typeof data.id === "string" ? data.id : undefined;
}

// The job runners start only after the seeds, so the mails go out while the server is already up:
// the story is told in the background and the log fills within seconds.
export const seedDeliveryAdmin: SeedFn = async (stack) => {
  const tenantId = DELIVERY_ADMIN_TENANT.tenantId as TenantId;
  // The tenant admin of the template walk-through also works here; his one address receives every mail.
  const { id } = await seedAdmin(stack.db, {
    email: TENANT_ADMIN_EMAIL,
    password: TENANT_ADMIN_PASSWORD,
    displayName: "A. Berger",
    emailVerified: true,
    memberships: [{ ...DELIVERY_ADMIN_TENANT, roles: ["Admin"] }],
  });
  const recipient: SessionUser = { id: id as SessionUser["id"], tenantId, roles: ["Admin"] };
  // The template seed created this account without a language; the mails read in the person's own.
  const me = await stack.http.queryOk<{ version: number }>("user:query:user:me", {}, recipient);
  await stack.http.writeOk(
    "user:write:user:update",
    { id, version: me.version, changes: { locale: "de" } },
    recipient,
  );
  const operator = createSystemUser(SYSTEM_TENANT_ID);
  // A real account, so the hold list can show who set it; the system user has no name to resolve.
  const platformAdmin = await seedAdmin(stack.db, {
    email: PLATFORM_ADMIN_EMAIL,
    password: PLATFORM_ADMIN_PASSWORD,
    displayName: "Plattform-Admin",
    emailVerified: true,
    globalRoles: [...access.systemAdmin],
    memberships: [],
  });
  const supportDesk: SessionUser = {
    id: platformAdmin.id as SessionUser["id"],
    tenantId: SYSTEM_TENANT_ID,
    roles: [...access.systemAdmin],
  };
  // Only the dev/e2e seed mode may back-date; plain `bun dev` writes everything "now".
  const daysAgo = <T>(days: number, write: () => Promise<T>): Promise<T> =>
    isSeedModeEnabled()
      ? runSeedWritesAt(Temporal.Now.instant().subtract({ hours: days * 24 }), write)
      : write();

  const logOf = async (): Promise<readonly LogRow[]> => {
    const { rows } = await stack.http.queryOk<{ rows: readonly LogRow[] }>(
      DeliveryQueries.log,
      { limit: 100 },
      recipient,
    );
    return rows.filter((row) => row.channel === "email");
  };
  const notice = (
    kind: (typeof NoticeKinds)[keyof typeof NoticeKinds],
    title: string,
    detail = "",
    flatId?: string,
  ) =>
    stack.http.writeOk(
      "notices:write:notice:send",
      { to: id, kind, title, detail, firstName: "A.", ...(flatId !== undefined && { flatId }) },
      recipient,
    );
  // The send job runs in the background: wait until the new mail left, then report on it.
  const sentMail = async (known: ReadonlySet<string>): Promise<LogRow> => {
    for (let step = 0; step < WAIT_STEPS; step++) {
      const fresh = (await logOf()).find((row) => !known.has(row.id) && row.status === "sent");
      if (fresh !== undefined) return fresh;
      await new Promise((resolve) => setTimeout(resolve, WAIT_STEP_MS));
    }
    throw new Error("seed-delivery-admin: the mail was not sent in time");
  };
  // The job that seals the text runs at the real time, so a back-dated mail would keep its text
  // three years from today; the deadline has to count from the day the mail was sent.
  const keepFromSendDay = async (attemptId: string, days: number): Promise<void> => {
    if (!isSeedModeEnabled()) return;
    const sentAt = Temporal.Now.instant().subtract({ hours: days * 24 });
    await updateMany(
      stack.db,
      deliveryProofsTable,
      { keepUntil: sentAt.add({ hours: DEFAULT_PROOF_KEEP_DAYS * 24 }) },
      { deliveryAttemptId: attemptId },
    );
  };
  const report = (
    attemptId: string,
    outcome: "delivered" | "undeliverable",
    providerEventId: string,
  ) =>
    stack.dispatcher.write(
      DeliveryHandlers.recordMailFeedback,
      { deliveryAttemptId: attemptId, outcome, blocksAddress: true, providerEventId },
      operator,
    );

  const tell = async (): Promise<void> => {
    // Done once: a second boot against the same database finds the first mail and stops.
    if ((await logOf()).length > 0) return;

    for (const notificationType of [REMINDER_QN, ACTION_QN]) {
      await stack.http.writeOk(
        "delivery:write:set-preference",
        { notificationType, channel: "email", enabled: true },
        recipient,
      );
    }
    const hold = (notificationType: string, note: string) =>
      stack.dispatcher.write(
        DeliveryHandlers.holdDelivery,
        { heldTenantId: tenantId, notificationType, reason: note },
        supportDesk,
      );

    // A hold that was lifted again, before any mail went out.
    const lifted = idOf(await hold(REMINDER_QN, LIFTED_HOLD_NOTE));
    if (lifted !== undefined) {
      await stack.dispatcher.write(
        DeliveryHandlers.releaseHold,
        { id: lifted, mode: "send" },
        supportDesk,
      );
    }

    await daysAgo(DELIVERED_DAYS_AGO, () =>
      notice(
        NoticeKinds.reminder,
        "Erinnerung: Wartung der Heizung am 12.01.",
        "Am 12.01. wird zwischen 8 und 10 Uhr die Heizung in Ihrer Wohnung gewartet. Bitte ermöglichen Sie den Zugang.",
      ),
    );
    const first = await sentMail(new Set());
    await keepFromSendDay(first.id, DELIVERED_DAYS_AGO);
    await report(first.id, "delivered", "seed-delivered-1");
    await daysAgo(BOUNCED_DAYS_AGO, () =>
      notice(
        NoticeKinds.reminder,
        "Erinnerung: Betriebskostenabrechnung liegt bereit",
        "",
        "flat-12",
      ),
    );
    const second = await sentMail(new Set([first.id]));
    await keepFromSendDay(second.id, BOUNCED_DAYS_AGO);

    // The active hold catches a mail before the bounce blocks the address, so one mail waits.
    const active = await hold(ACTION_QN, ACTIVE_HOLD_NOTE);
    if (!active.isSuccess) {
      throw new Error(`seed-delivery-admin: hold failed ${JSON.stringify(active)}`);
    }
    await notice(NoticeKinds.actionRequired, "Bitte Abrechnung prüfen");
    await report(second.id, "undeliverable", "seed-bounce-1");
    await daysAgo(SKIPPED_DAYS_AGO, () =>
      notice(NoticeKinds.reminder, "Erinnerung: Eigentümerversammlung am 20.01.", "", "flat-12"),
    );
  };
  void tell().catch((error: unknown) => {
    process.stderr.write(`seed-delivery-admin failed: ${String(error)}\n`);
  });
};
