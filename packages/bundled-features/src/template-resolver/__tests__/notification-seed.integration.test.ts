import { describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  createRegistry,
  SYSTEM_TENANT_ID,
  templateVariable,
} from "@cosmicdrift/kumiko-framework/engine";
import { storedEvents } from "@cosmicdrift/kumiko-testing/helpers";
import { createRendererFoundationFeature } from "../../renderer-foundation/feature.ts";
import { createTemplateResolverFeature } from "../feature.ts";
import { seedNotificationTemplates, seedSystemTemplate } from "../seeding.ts";
import { templateResourcesTable } from "../table.ts";
import { mail, mailerFeature, mailRenderer, says, templateSuite } from "./template-stage.ts";

const REMOVED = "mailer:notify:removed";
const RENAMED_AWAY = "mailer:notify:old-name";
const greeted = (text: string) => `<p>${text} <span data-variable="name"></span></p>`;

/** The mailer as code: every notification greets with this text in German. */
const mailer = (greeting: string) => {
  const notification = {
    variables: { name: templateVariable.text({ required: true }) },
    template: { de: { body: greeted(greeting) }, en: { body: greeted("Hello") } },
    meta: { de: { subject: "Willkommen {{name}}" }, en: { subject: "Welcome {{name}}" } },
  };
  return mailerFeature("mailer", {
    welcome: { ...notification, renamedFrom: [RENAMED_AWAY] },
    archived: notification,
    drafted: notification,
  });
};

const { stack, as, system, inSystemTenant, storedRow } = templateSuite({
  openSlugs: [REMOVED],
  features: [...mailRenderer(), mailer("Hallo")],
});

const seed = () => seedNotificationTemplates(stack.db, stack.registry);
const seedChanged = (greeting: string) =>
  seedNotificationTemplates(
    stack.db,
    createRegistry([createTemplateResolverFeature(), ...mailRenderer(), mailer(greeting)]),
  );
const systemMail = (slug: string, locale = "de") =>
  storedRow({ tenantId: SYSTEM_TENANT_ID, slug, kind: "mail", locale });

describe("seedNotificationTemplates", () => {
  test("stores one system mail per locale, a second run writes no event", async () => {
    await seed();
    const german = await systemMail("mailer:notify:welcome");
    expect(german).toMatchObject({
      contentFormat: "html",
      scope: "system",
      status: "active",
      content: greeted("Hallo"),
    });
    expect(JSON.parse(german.meta ?? "null")).toEqual({ subject: "Willkommen {{name}}" });
    const english = await systemMail("mailer:notify:welcome", "en");
    expect(JSON.parse(english.meta ?? "null")).toEqual({ subject: "Welcome {{name}}" });

    const eventsBefore = await storedEvents(stack.db, { aggregateId: german.id });
    await seed();
    expect(await storedEvents(stack.db, { aggregateId: german.id })).toEqual(eventsBefore);
  });

  test("an archived row stays archived, also when its body changes", async () => {
    await seed();
    const { id } = await systemMail("mailer:notify:archived");
    await system.call("archiveSystem", { id });
    const archived = await storedRow(id);
    expect(archived.status).toBe("archived");
    await seed();
    expect(await storedRow(id)).toMatchObject({ status: "archived", version: archived.version });
    await seedChanged("Servus");
    expect(await storedRow(id)).toMatchObject({ status: "archived", content: greeted("Servus") });
  });

  test("a changed body drops an open system draft", async () => {
    await seed();
    const slug = "mailer:notify:drafted";
    const { id } = await systemMail(slug);
    await inSystemTenant.call("copyLocale", {
      slug,
      kind: "mail",
      fromLocale: "en",
      toLocale: "de",
      overwrite: true,
      scope: "system",
    });
    expect((await storedRow(id)).draft).not.toBeNull();
    await seedChanged("Moin");
    expect(await storedRow(id)).toMatchObject({
      draft: null,
      status: "active",
      content: greeted("Moin"),
    });
  });

  test.each([
    ["the template-resolver", [mailer("Hallo")], /template-resolver/],
    [
      "a mail renderer",
      [createTemplateResolverFeature(), createRendererFoundationFeature(), mailer("Hallo")],
      /renderer plugin for kind "mail"/,
    ],
  ])("templates without %s fail loudly", async (_, features, message) => {
    await expect(seedNotificationTemplates(stack.db, createRegistry(features))).rejects.toThrow(
      message,
    );
  });

  test("a registry without mail templates is a no-op", async () => {
    const registry = createRegistry([createTemplateResolverFeature()]);
    await expect(seedNotificationTemplates(stack.db, registry)).resolves.toBeUndefined();
  });
});

describe("rows of notifications the code no longer has", () => {
  const seedOld = (slug: string) =>
    seedSystemTemplate(stack.db, {
      slug,
      kind: "mail",
      locale: "de",
      contentFormat: "html",
      content: "<p>Old</p>",
      meta: { subject: "Old" },
    });
  const systemRows = (slug: string) =>
    selectMany(stack.db, templateResourcesTable, { tenantId: SYSTEM_TENANT_ID, slug });
  const lastEvent = async (aggregateId: string) =>
    (await storedEvents(stack.db, { aggregateId })).at(-1)?.type;

  test("removed and renamed ones are deleted, everything else is kept", async () => {
    const admin = as();
    const removed = await seedOld(REMOVED);
    const renamedAway = await seedOld(RENAMED_AWAY);
    const unmounted = await seedOld("elsewhere:notify:unknown");
    const own = await admin.save(mail(REMOVED, says("Ours", { status: "active" })));
    await seed();
    for (const { id } of [removed, renamedAway]) {
      expect(await selectMany(stack.db, templateResourcesTable, { id })).toEqual([]);
      expect(await lastEvent(id)).toBe("template-resource.deleted");
    }
    expect(await systemRows("mailer:notify:welcome")).toHaveLength(2);
    expect((await storedRow(unmounted.id)).content).toBe("<p>Old</p>");
    expect((await storedRow(own.id)).content).toBe("<p>Ours</p>");
  });

  test("a system admin's edit keeps an unknown one, but not a renamed one", async () => {
    const unknown = "mailer:notify:conditional";
    for (const slug of [unknown, RENAMED_AWAY]) {
      await seedOld(slug);
      await system.saveSystem(mail(slug, says("Edited by a system admin")));
    }
    await seed();
    expect((await systemMail(unknown)).content).toBe("<p>Edited by a system admin</p>");
    expect(await systemRows(RENAMED_AWAY)).toEqual([]);
  });
});
