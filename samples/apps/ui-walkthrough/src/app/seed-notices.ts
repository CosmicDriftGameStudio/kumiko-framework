// Two administrations for the notification screens: Anna works in both, Thomas owns the first.
// Messages and choices go through the real handlers, never straight into the tables.

import {
  seedTenant,
  seedTenantMembership,
  seedUserWithPassword,
} from "@cosmicdrift/kumiko-bundled-features/auth-email-password/seeding";
import { InAppHandlers, InAppQueries } from "@cosmicdrift/kumiko-bundled-features/channel-in-app";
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
    { category: "reminders", channel: "email", mode: "collected", locked: false, role: "Praktikum" },
    asMember(thomas.id, berger, ["TenantAdmin"]),
  );
  // Thomas enters Jonas as Anna's substitute for the coming two weeks.
  const today = Temporal.Now.plainDateISO();
  await stack.http.writeOk(
    "delivery:write:create-absence",
    {
      userId: anna.id,
      substituteUserId: jonas.id,
      startsOn: today.add({ days: 1 }).toString(),
      endsOn: today.add({ days: 14 }).toString(),
    },
    asMember(thomas.id, berger, ["TenantAdmin"]),
  );
};
