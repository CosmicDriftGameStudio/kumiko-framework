// Two operators and six broadcast messages for the operator masks: a draft, one waiting for
// approval, one sent back, one scheduled, one stopped and one that went out. Goes through the real
// handlers and the real send job, so the approval rule, the frozen recipients and the result
// (sent, only in the app, came back) are the ones the app produces.

import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  seedAdmin,
  seedTenant,
  seedTenantMembership,
  seedUserWithPassword,
} from "@cosmicdrift/kumiko-bundled-features/auth-email-password/seeding";
import {
  BROADCAST_SEND_JOB,
  BroadcastHandlers,
  BroadcastNotifications,
  BroadcastQueries,
  BroadcastReach,
  BroadcastScope,
  BroadcastState,
} from "@cosmicdrift/kumiko-bundled-features/broadcasts";
import {
  DeliveryHandlers,
  deliveryAttemptsTable,
} from "@cosmicdrift/kumiko-bundled-features/delivery";
import type { SeedFn } from "@cosmicdrift/kumiko-dev-server";
import { fetchOne } from "@cosmicdrift/kumiko-framework/db";
import {
  access,
  type SessionUser,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import {
  BROADCAST_MAIL_FILE_NAME,
  NORDLICHT_TENANT_ID,
  NORDLICHT_TENANT_NAME,
  NOTICES_PASSWORD,
  NOTICES_PEOPLE,
  NOTICES_TENANTS,
  PAUSED_PEOPLE,
  PAUSED_TENANT,
  PLATFORM_ADMIN_EMAIL,
  PLATFORM_ADMIN_PASSWORD,
  SECOND_OPERATOR_EMAIL,
  SECOND_OPERATOR_PASSWORD,
} from "./auth-constants";
import { demoMailTransport, peopleWithGoneMailbox } from "./mail-demo";

type Detail = { readonly version: number; readonly state: string; readonly countNow: number };

// Each round hands the waiting people over; the next one sees nothing open and closes the message.
const SEND_ROUND_WAIT_MS = 1500;
const SEND_ROUNDS = 12;
const ADMINISTRATIONS = [NOTICES_TENANTS.berger.tenantId, NOTICES_TENANTS.nord.tenantId];
const SENT_SUBJECT = "Neue Funktion: Mitteilungen";
const STOP_REASON = "Falscher Termin im Text";
const REJECT_NOTE = "Die Umfrage braucht erst eine Einwilligung, bitte den Absatz dazu ergänzen.";
// Relative to today so the scheduled message stays in the future whenever the demo is started;
// a full hour, because that is the grid the form offers.
const SCHEDULED_AT = Temporal.Now.instant()
  .add({ hours: 17 * 24 })
  .round({ smallestUnit: "hour" })
  .toString();

export const seedBroadcasts: SeedFn = async (stack) => {
  const operatorOf = (id: string): SessionUser => ({
    id: id as SessionUser["id"],
    tenantId: SYSTEM_TENANT_ID,
    roles: [...access.systemAdmin],
  });
  const first = operatorOf(
    (
      await seedAdmin(stack.db, {
        email: PLATFORM_ADMIN_EMAIL,
        password: PLATFORM_ADMIN_PASSWORD,
        displayName: "Plattform-Admin",
        emailVerified: true,
        globalRoles: [...access.systemAdmin],
        memberships: [],
      })
    ).id,
  );
  const second = operatorOf(
    (
      await seedAdmin(stack.db, {
        email: SECOND_OPERATOR_EMAIL,
        password: SECOND_OPERATOR_PASSWORD,
        displayName: "Zweite Betreiberin",
        emailVerified: true,
        globalRoles: [...access.systemAdmin],
        // The browser login needs a membership; the same one the first operator gets in seed-templates.
        memberships: [
          {
            tenantId: NORDLICHT_TENANT_ID as TenantId,
            tenantKey: "nordlicht",
            tenantName: NORDLICHT_TENANT_NAME,
            roles: ["TenantAdmin"],
          },
        ],
      })
    ).id,
  );

  // Operators sit on the system tenant without a membership, so the HTTP session check would refuse them.
  const write = async <T = unknown>(
    type: string,
    payload: unknown,
    as: SessionUser,
  ): Promise<T> => {
    const result = await stack.dispatcher.write(type, payload, as);
    if (!result.isSuccess) {
      throw new Error(`seed-broadcasts: ${type} failed: ${JSON.stringify(result)}`);
    }
    return result.data as T;
  };
  const detail = async (id: string): Promise<Detail> =>
    (await stack.dispatcher.query(BroadcastQueries.detail, { id }, second)) as Detail;
  // Without administrations the message goes to every one; with them, only to those.
  const create = async (
    subject: string,
    text: string,
    options: { sendAt?: string; administrations?: readonly string[] } = {},
  ): Promise<string> =>
    (
      await write<{ id: string }>(
        BroadcastHandlers.create,
        {
          subject,
          text,
          reach: BroadcastReach.allMembers,
          ...(options.administrations === undefined
            ? { scope: BroadcastScope.all }
            : { scope: BroadcastScope.chosen, chosenTenantIds: options.administrations }),
          ...(options.sendAt !== undefined && { sendAt: options.sendAt }),
        },
        first,
      )
    ).id;
  const submit = async (id: string): Promise<void> => {
    await write(BroadcastHandlers.submit, { id, version: (await detail(id)).version }, first);
  };
  const approve = async (id: string): Promise<void> => {
    const seen = await detail(id);
    await write(
      BroadcastHandlers.approve,
      { id, version: seen.version, expectedCount: seen.countNow },
      second,
    );
  };

  const tell = async (): Promise<void> => {
    // Done once: a second boot against the same database finds the broadcasts and stops.
    const existing = (await stack.dispatcher.query(BroadcastQueries.list, {}, first)) as {
      rows: readonly unknown[];
    };
    if (existing.rows.length > 0) return;

    await seedTenant(stack.db, {
      id: PAUSED_TENANT.tenantId as TenantId,
      key: PAUSED_TENANT.tenantKey,
      name: PAUSED_TENANT.tenantName,
    });
    for (const person of PAUSED_PEOPLE) {
      const { id } = await seedUserWithPassword(stack.db, {
        ...person,
        password: NOTICES_PASSWORD,
        locale: "de",
        emailVerified: true,
      });
      await seedTenantMembership(stack.db, {
        userId: id,
        tenantId: PAUSED_TENANT.tenantId as TenantId,
        roles: ["User"],
      });
    }
    await write("tenant:write:disable", { id: PAUSED_TENANT.tenantId }, first);

    await create(
      "Neue Öffnungszeiten der Hotline",
      "Ab Januar erreichst du uns montags bis freitags von 8 bis 17 Uhr.",
    );

    const waiting = await create(
      "Wartung am Samstag",
      "Guten Tag,\n\nam Samstag ist der Dienst von 6 bis 7 Uhr nicht erreichbar, weil wir ein Update einspielen.\n\nBitte planen Sie Ihre Arbeit entsprechend. Danach läuft alles wie gewohnt.",
      { administrations: ADMINISTRATIONS },
    );
    await submit(waiting);

    const turnedDown = await create(
      "Umfrage zur Hotline",
      "Bitte nimm an unserer kurzen Umfrage zur neuen Hotline teil.",
    );
    await submit(turnedDown);
    await write(
      BroadcastHandlers.reject,
      { id: turnedDown, version: (await detail(turnedDown)).version, note: REJECT_NOTE },
      second,
    );

    const scheduled = await create(
      "Jahreswechsel: Ihre Abrechnung",
      "Zum Jahreswechsel stellen wir die Abrechnung auf das neue Format um.",
      { sendAt: SCHEDULED_AT },
    );
    await submit(scheduled);
    await approve(scheduled);

    const stopped = await create(
      "Rechnungen im Januar",
      "Die Rechnungen für Januar kommen eine Woche später.",
    );
    await submit(stopped);
    await approve(stopped);
    await write(BroadcastHandlers.stop, { id: stopped, reason: STOP_REASON }, second);

    const sent = await create(
      SENT_SUBJECT,
      "Guten Tag,\n\nin den Einstellungen lässt sich jetzt wählen, welche Mitteilungen per E-Mail kommen.\n\nWer keine E-Mails möchte, schaltet sie dort ab. Die Mitteilungen in der App bleiben.",
      { administrations: ADMINISTRATIONS },
    );
    // One person has moved out (the mailbox is gone), one switched mail off: the result shows
    // both next to the mails that went out.
    const people = (
      (await stack.dispatcher.query(BroadcastQueries.recipients, { id: sent }, first)) as {
        rows: readonly { id: string; name: string }[];
      }
    ).rows;
    const idOf = (name: string): string => {
      const person = people.find((row) => row.name === name);
      if (person === undefined) throw new Error(`seed-broadcasts: ${name} is not a recipient`);
      return person.id;
    };
    const gonePersonId = idOf(NOTICES_PEOPLE.markus.displayName);
    peopleWithGoneMailbox.add(gonePersonId);
    await write(
      "delivery:write:set-preference",
      { notificationType: BroadcastNotifications.message, channel: "email", mode: "never" },
      {
        id: idOf(NOTICES_PEOPLE.lena.displayName) as SessionUser["id"],
        tenantId: NOTICES_TENANTS.berger.tenantId as TenantId,
        roles: ["User"],
      },
    );
    await submit(sent);
    await approve(sent);
    // A file of an earlier start must not pass for the mail of this one.
    const mailFile = join(tmpdir(), BROADCAST_MAIL_FILE_NAME);
    if (await Bun.file(mailFile).exists()) await Bun.file(mailFile).delete();
    // The minute tick would do this too; the seed asks for it so the result is there within seconds.
    let state = (await detail(sent)).state;
    for (let round = 0; round < SEND_ROUNDS && state !== BroadcastState.done; round++) {
      await stack.jobRunner?.dispatch(BROADCAST_SEND_JOB, {});
      await new Promise((resolve) => setTimeout(resolve, SEND_ROUND_WAIT_MS));
      state = (await detail(sent)).state;
    }
    const mail = demoMailTransport.sent.find((message) => message.subject === SENT_SUBJECT);
    if (state !== BroadcastState.done || mail === undefined) {
      throw new Error(`seed-broadcasts: the sent message did not go out (state ${state})`);
    }
    const attempt = await fetchOne<{ id: string }>(stack.db, deliveryAttemptsTable, {
      recipientId: gonePersonId,
      channel: "email",
      status: "sent",
      idempotencyKey: { startsWith: `broadcast:${sent}:` },
    });
    if (attempt === undefined) throw new Error("seed-broadcasts: no mail to report as came back");
    await write(
      DeliveryHandlers.recordMailFeedback,
      {
        deliveryAttemptId: attempt.id,
        outcome: "undeliverable",
        blocksAddress: true,
        providerEventId: `seed-broadcasts:${attempt.id}`,
      },
      first,
    );
    const subjectLine = `<p style="font:14px sans-serif;margin:0;padding:12px 16px;background:#f1f5f9">Betreff: <strong>${mail.subject}</strong></p>`;
    await Bun.write(mailFile, `${subjectLine}${mail.html}`);
  };
  void tell().catch((error: unknown) => {
    process.stderr.write(`seed-broadcasts failed: ${String(error)}\n`);
  });
};
