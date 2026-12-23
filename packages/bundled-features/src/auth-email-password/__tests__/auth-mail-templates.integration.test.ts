// Auth mails are stored templates: a tenant can replace the system text, and a missing variable
// fails the write instead of sending a broken mail.

import { expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { probeWriteHandler } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { deliveryAttemptsTable } from "../../delivery/tables.ts";
import { TemplateResolverHandlers } from "../../template-resolver/web/qualified-names.ts";
import { AuthMailNotificationTypes } from "../mail-notifications.ts";
import { seedAuthMailTemplates } from "./auth-mail-stack.ts";
import { authStackForSuite, INVITE, unusedEmail } from "./auth-stage.ts";

const slug = AuthMailNotificationTypes.invite;

const probeFeature = defineFeature("auth-mail-probe", (r) => {
  r.requires({ features: ["delivery"] });
  r.writeHandler(
    probeWriteHandler("invite-without-link", z.object({ email: z.string() }), (ctx, { email }) => {
      if (!ctx.notify) throw new Error("notify is not wired");
      // The template also requires actionUrl, validFor, validUntil and role.
      return ctx.notify(slug, { route: { email }, data: { appName: "Probe" } });
    }),
  );
});

const { stack, sentMails, inviteToken, accountInNewTenant } = authStackForSuite({
  mails: true,
  auth: { invite: INVITE },
  features: [probeFeature],
});
const newAdmin = () => accountInNewTenant({ roles: ["Admin", "TenantAdmin"] });
const variable = (name: string) => `<span data-variable="${name}"></span>`;

test("a published template of the tenant replaces the system text", async () => {
  const admin = await newAdmin();
  await inviteToken(admin, unusedEmail(), "Admin");
  expect(sentMails[0]?.text).not.toContain("OVERRIDE");

  const valid = `valid ${variable("validFor")} until ${variable("validUntil")}`;
  const draft = {
    slug,
    kind: "mail",
    locale: "en",
    content: `<p>OVERRIDE for ${variable("appName")} as ${variable("role")}, ${valid}</p>
      <p><a data-button href="{{actionUrl}}">Join now</a></p>`,
    contentFormat: "html",
    meta: { subject: "Tenant subject for {{appName}}" },
    variableSchema: {},
    linkedResources: {},
  };
  const { id } = await stack.http.writeOk<{ id: string }>(
    TemplateResolverHandlers.upsertTenant,
    draft,
    admin,
  );
  await stack.http.writeOk(TemplateResolverHandlers.publish, { id }, admin);

  const email = unusedEmail();
  await inviteToken(admin, email, "Admin");
  expect(sentMails[1]).toMatchObject({ to: email, subject: "Tenant subject for Workspace" });
  expect(sentMails[1]?.text).toContain("OVERRIDE");
  expect(sentMails[1]?.text).toContain(`${INVITE.appUrl}?token=`);
});

test("a write that notifies without a required variable fails and sends nothing", async () => {
  const attempts = async () => (await selectMany(stack.db, deliveryAttemptsTable, {})).length;
  const before = await attempts();

  const type = "auth-mail-probe:write:invite-without-link";
  const error = await stack.http.writeErr(type, { email: unusedEmail() }, await newAdmin());

  expect(error.message).toContain(slug);
  expect(sentMails).toHaveLength(0);
  expect(await attempts()).toBe(before);
});

test("a second boot seed writes no event", async () => {
  const before = await selectMany(stack.db, eventsTable, {});
  expect(before.length).toBeGreaterThan(0);
  await seedAuthMailTemplates(stack);
  expect(await selectMany(stack.db, eventsTable, {})).toHaveLength(before.length);
});
