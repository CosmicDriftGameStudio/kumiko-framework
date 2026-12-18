// Two administrations for the notification screens: Anna works in both, Thomas owns the first.
// Messages and choices go through the real handlers, never straight into the tables.

import {
  seedTenant,
  seedTenantMembership,
  seedUserWithPassword,
} from "@cosmicdrift/kumiko-bundled-features/auth-email-password/seeding";
import { InAppHandlers, InAppQueries } from "@cosmicdrift/kumiko-bundled-features/channel-in-app";
import { SenderConfigKeys } from "@cosmicdrift/kumiko-bundled-features/delivery";
import type { SeedFn } from "@cosmicdrift/kumiko-dev-server";
import type { SessionUser, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { NoticeKinds } from "../features/notices";
import { NOTICES_PASSWORD, NOTICES_PEOPLE, NOTICES_TENANTS } from "./auth-constants";

const { berger, nord } = NOTICES_TENANTS;

const inTenant = (
  tenant: { readonly tenantId: string; readonly tenantKey: string; readonly tenantName: string },
  roles: readonly string[],
) => ({
  tenantId: tenant.tenantId as TenantId,
  tenantKey: tenant.tenantKey,
  tenantName: tenant.tenantName,
  roles,
});

const APPROVAL_DONE_TITLE = "Freigabe Rechnung Dachdecker Kunz";

type InboxRow = { readonly id: number; readonly title: string; readonly isRead: boolean };

export const seedNotices: SeedFn = async (stack) => {
  // seedAdmin has no locale option, and the mails need the person's language on the user row.
  const account = async (
    person: { readonly email: string; readonly displayName: string },
    memberships: ReturnType<typeof inTenant>[],
  ): Promise<{ id: string }> => {
    for (const m of memberships) {
      await seedTenant(stack.db, { id: m.tenantId, key: m.tenantKey, name: m.tenantName });
    }
    const { id } = await seedUserWithPassword(stack.db, {
      ...person,
      password: NOTICES_PASSWORD,
      locale: "de",
      emailVerified: true,
    });
    for (const m of memberships) {
      await seedTenantMembership(stack.db, { userId: id, tenantId: m.tenantId, roles: m.roles });
    }
    return { id };
  };
  const anna = await account(NOTICES_PEOPLE.anna, [
    inTenant(berger, ["Admin"]),
    inTenant(nord, ["User"]),
  ]);
  const thomas = await account(NOTICES_PEOPLE.thomas, [inTenant(berger, ["TenantAdmin"])]);
  const jonas = await account(NOTICES_PEOPLE.jonas, [inTenant(berger, ["User", "Praktikum"])]);
  const petra = await account(NOTICES_PEOPLE.petra, [inTenant(berger, ["User", "Praktikum"])]);
  const sabine = await account(NOTICES_PEOPLE.sabine, [inTenant(berger, ["User"])]);
  // Eight people work in the first administration; the others keep every default.
  for (const colleague of [NOTICES_PEOPLE.markus, NOTICES_PEOPLE.lena, NOTICES_PEOPLE.stefan]) {
    await account(colleague, [inTenant(berger, ["User"])]);
  }

  const asMember = (
    id: string,
    tenant: { readonly tenantId: string },
    roles: readonly string[],
  ): SessionUser => ({
    id: id as SessionUser["id"],
    tenantId: tenant.tenantId as TenantId,
    roles,
  });
  const annaInBerger = asMember(anna.id, berger, ["Admin"]);
  const annaInNord = asMember(anna.id, nord, ["User"]);

  const send = (
    as: SessionUser,
    kind: (typeof NoticeKinds)[keyof typeof NoticeKinds],
    title: string,
    detail = "",
  ) =>
    stack.http.writeOk(
      "notices:write:notice:send",
      { to: anna.id, kind, title, detail, firstName: "Anna", buttonLabel: "Ansehen" },
      as,
    );

  // Oldest first: the list shows the newest on top.
  await send(
    annaInBerger,
    NoticeKinds.actionRequired,
    APPROVAL_DONE_TITLE,
    "Freigegeben von Jonas Berger",
  );
  await send(annaInNord, NoticeKinds.reminder, "Erinnerung: Handwerker Am Markt 3 zurückrufen");
  await send(
    annaInBerger,
    NoticeKinds.actionRequired,
    "Frist in 3 Tagen: Betriebskosten Lindenstraße 8",
  );

  const inbox = await stack.http.queryOk<{ rows: readonly InboxRow[] }>(
    InAppQueries.inbox,
    {},
    annaInBerger,
  );
  const approvalDone = inbox.rows.find((row) => row.title === APPROVAL_DONE_TITLE);
  if (approvalDone !== undefined && !approvalDone.isRead) {
    await stack.http.writeOk(InAppHandlers.markRead, { id: approvalDone.id }, annaInBerger);
  }

  // Two colleagues chose their own mail setting for "Handlungsbedarf" before Thomas fixes a team default.
  for (const person of [jonas, petra]) {
    await stack.http.writeOk(
      "delivery:write:set-preference",
      { notificationType: "category:action-required", channel: "email", mode: "immediate" },
      asMember(person.id, berger, ["User"]),
    );
  }
  // One colleague also picked her own mail setting for "Erinnerungen".
  await stack.http.writeOk(
    "delivery:write:set-preference",
    { notificationType: "category:reminders", channel: "email", mode: "immediate" },
    asMember(sabine.id, berger, ["User"]),
  );
  await stack.http.writeOk(
    "delivery:write:set-policy",
    { category: "action-required", channel: "email", mode: "when-unread", locked: true },
    asMember(thomas.id, berger, ["TenantAdmin"]),
  );
  // Interns get a quieter default for reminders than everyone else.
  await stack.http.writeOk(
    "delivery:write:set-policy",
    {
      category: "reminders",
      channel: "email",
      mode: "when-unread",
      locked: false,
      role: "Praktikum",
    },
    asMember(thomas.id, berger, ["TenantAdmin"]),
  );
  // The Verwaltung writes to its tenants under its own name; replies reach the office.
  const thomasInBerger = asMember(thomas.id, berger, ["TenantAdmin"]);
  await stack.http.writeOk(
    "config:write:set",
    { key: SenderConfigKeys.senderName, value: "Hausverwaltung Berger", scope: "tenant" },
    thomasInBerger,
  );
  await stack.http.writeOk(
    "config:write:set",
    { key: SenderConfigKeys.replyTo, value: "verwaltung@hv-berger.example", scope: "tenant" },
    thomasInBerger,
  );

  // Substitutes: Jonas stands in for Anna today, an older one has ended, a later one has not begun.
  // A start on an existing database keeps the absences it already has.
  const absences = await stack.http.queryOk<{
    rows: readonly { readonly userId: string; readonly state: string }[];
  }>("delivery:query:absences", {}, thomasInBerger);
  const annaIsAbsent = absences.rows.some((row) => row.userId === anna.id && row.state !== "ended");
  if (!annaIsAbsent) {
    const today = Temporal.Now.plainDateISO();
    const enter = async (
      userId: string,
      substituteUserId: string,
      from: number,
      to: number,
    ): Promise<string> => {
      const entered = await stack.dispatcher.write(
        "delivery:write:create-absence",
        {
          userId,
          substituteUserId,
          startsOn: today.add({ days: from }).toString(),
          endsOn: today.add({ days: to }).toString(),
        },
        thomasInBerger,
      );
      if (!entered.isSuccess)
        throw new Error(`seed-notices: absence failed ${JSON.stringify(entered)}`);
      const data: unknown = entered.data;
      if (typeof data === "object" && data !== null && "id" in data && typeof data.id === "string")
        return data.id;
      throw new Error("seed-notices: absence came back without an id");
    };
    await enter(anna.id, jonas.id, 0, 14);
    const endedId = await enter(petra.id, sabine.id, 0, 3);
    await stack.http.writeOk("delivery:write:end-absence", { id: endedId }, thomasInBerger);
    await enter(jonas.id, sabine.id, 20, 30);
  }
  // A reminder for Anna now also reaches Jonas, with "Vertretung für Anna Berger" as title.
  await send(
    annaInBerger,
    NoticeKinds.reminder,
    "Erinnerung: Aufzug Lindenstraße 8 prüfen lassen",
    "Die jährliche Prüfung des Aufzugs in der Lindenstraße 8 ist bis Ende Januar fällig. Bitte vereinbare einen Termin mit dem Prüfdienst.",
  );
};
