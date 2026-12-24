// Sample Integration Test: Delivery Notifications
//
// Proves the notification path end-to-end:
// 1. The boot seed writes the declared mail template into the template store
// 2. Admin creates a ticket with assignee (via HTTP API), the handler sends via ctx.notify
// 3. InApp → DB + SSE
// 4. Email → stored template → mail renderer → Transport
// 5. Push → Transport
// 6. DeliveryLog has entries for all 3 channels
// 7. A tenant overrides the stored mail text and the next mail uses it

import { beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  createChannelEmailFeature,
  createInMemoryTransport,
} from "@cosmicdrift/kumiko-bundled-features/channel-email";
import {
  createChannelInAppFeature,
  inAppMessagesTable,
} from "@cosmicdrift/kumiko-bundled-features/channel-in-app";
import {
  createChannelPushFeature,
  createInMemoryPushTransport,
} from "@cosmicdrift/kumiko-bundled-features/channel-push";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import {
  createDeliveryFeature,
  createDeliveryTestContext,
  deliveryAttemptsTable,
} from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createRendererFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-foundation";
import { createRendererMailHtmlFeature } from "@cosmicdrift/kumiko-bundled-features/renderer-mail-html";
import {
  createTemplateResolverFeature,
  TemplateResolverHandlers,
} from "@cosmicdrift/kumiko-bundled-features/template-resolver";
import { seedNotificationTemplates } from "@cosmicdrift/kumiko-bundled-features/template-resolver/seeding";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { createTestUser, TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { colleagueOf, setupTestStackForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import { supportFeature, TICKET_ASSIGNED } from "../feature";

const mails = createInMemoryTransport();
const pushes = createInMemoryPushTransport();

const { admin, systemAdmin } = TestUsers;
const tenantAdmin = { ...admin, roles: ["TenantAdmin"] };

const stack = setupTestStackForSuite(() => ({
  features: [
    createConfigFeature(),
    createTenantFeature(),
    createTemplateResolverFeature({
      tenantEditable: [{ kind: "mail", slug: TICKET_ASSIGNED, access: { roles: ["TenantAdmin"] } }],
    }),
    createRendererFoundationFeature(),
    createRendererMailHtmlFeature(),
    createDeliveryFeature(),
    createChannelInAppFeature(),
    createChannelEmailFeature({
      transport: mails,
      resolveEmail: async (userId) => `user-${userId}@example.com`,
    }),
    createChannelPushFeature({
      transport: pushes,
      resolveToken: async (userId) => `push-token-${userId}`,
    }),
    supportFeature,
  ],
  extraContext: (deps) => createDeliveryTestContext(deps, { idempotencyRedis: deps.redis }),
}));

// The test stack does not run boot seeds; a real app seeds at boot.
beforeAll(() => seedNotificationTemplates(stack.db, stack.registry));
beforeEach(() => {
  mails.sent.length = 0;
  pushes.sent.length = 0;
  stack.events.reset();
});

const createTicket = (ticket: { title: string; [field: string]: string }) =>
  stack.http.writeOk<{ id: string }>(
    "support:write:ticket:create",
    { priority: "normal", status: "open", ...ticket },
    admin,
  );

const mailTemplate = (slug: string, content: string, subject: string) => ({
  slug,
  kind: "mail",
  locale: "en",
  content,
  contentFormat: "html",
  meta: { subject },
  variableSchema: {},
});

describe("delivery-notifications sample", () => {
  test("ticket creation fires InApp + Email + Push notifications to assignee", async () => {
    const assignee = colleagueOf(admin, ["Support"]);
    const { id: ticketId } = await createTicket({
      title: "Login-Button reagiert nicht",
      description: "Nach Klick auf Login passiert nichts in Firefox.",
      assigneeId: assignee.id,
      priority: "critical",
    });

    // --- InApp ---
    const inbox = await selectMany(stack.db, inAppMessagesTable, { userId: assignee.id });
    expect(inbox).toMatchObject([
      {
        title: "New ticket: Login-Button reagiert nicht",
        body: "Nach Klick auf Login passiert nichts in Firefox.",
      },
    ]);
    const live = stack.events.sse.filter(({ type }) => type === "channel-in-app:event:delivered");
    expect(live).toMatchObject([{ data: { userId: assignee.id } }]);

    // --- Email ---
    expect(mails.sent).toMatchObject([
      {
        to: `user-${assignee.id}@example.com`,
        subject: `Support ticket #${ticketId} (critical)`,
      },
    ]);
    const html = mails.sent[0]?.html;
    expect(html).toContain("Login-Button reagiert nicht");
    expect(html).toContain("Nach Klick auf Login");
    expect(html).toContain("Priority: critical");
    expect(html).toContain("Open ticket");
    expect(html).toContain(`/support/tickets/${ticketId}`);

    // --- Push: the text shows on the lock screen, so it does not name the ticket ---
    expect(pushes.sent).toMatchObject([
      {
        token: `push-token-${assignee.id}`,
        title: "New ticket",
        body: "A ticket was assigned to you.",
        sound: false,
        timeToLiveSeconds: 7 * 24 * 60 * 60,
      },
    ]);

    // --- DeliveryLog: one entry per channel ---
    const log = await selectMany<{ channel: string; status: string }>(
      stack.db,
      deliveryAttemptsTable,
      { notificationType: TICKET_ASSIGNED, recipientId: assignee.id },
    );
    expect(log.map(({ channel, status }) => `${channel} ${status}`).sort()).toEqual([
      "email sent",
      "inApp sent",
      "push sent",
    ]);
  });

  test("the idempotency key tells a SystemAdmin when the assignee read the in-app message", async () => {
    const assignee = colleagueOf(admin, ["Support"]);
    const created = await createTicket({ title: "Read me", assigneeId: assignee.id });
    const key = `ticket-assigned:${created.id}`;
    const readState = () =>
      stack.http.queryOk("channel-in-app:query:read-state-by-keys", { keys: [key] }, systemAdmin);
    expect(await readState()).toEqual({ rows: [{ key, readAt: null }] });

    const [message] = await selectMany(stack.db, inAppMessagesTable, { idempotencyKey: key });
    const read = { id: Number(message?.["id"]) };
    await stack.http.writeOk("channel-in-app:write:mark-read", read, assignee);
    expect(await readState()).toEqual({ rows: [{ key, readAt: expect.any(String) }] });
  });

  test("a tenant override of the stored mail text replaces the system text", async () => {
    const draft = await stack.http.writeOk<{ id: string }>(
      TemplateResolverHandlers.upsertTenant,
      mailTemplate(
        TICKET_ASSIGNED,
        '<p>Tenant text: <span data-variable="title"></span></p><p><span data-variable="description"></span> (<span data-variable="priority"></span>)</p><p><a data-button href="{{url}}">Open</a></p>',
        "Tenant subject #{{ticketId}}",
      ),
      tenantAdmin,
    );
    await stack.http.writeOk(TemplateResolverHandlers.publish, { id: draft.id }, tenantAdmin);

    const assignee = colleagueOf(admin, ["Support"]);
    const ticket = await createTicket({ title: "Printer on fire", assigneeId: assignee.id });

    expect(mails.sent).toMatchObject([
      { to: `user-${assignee.id}@example.com`, subject: `Tenant subject #${ticket.id}` },
    ]);
    expect(mails.sent[0]?.html).toContain("Tenant text: Printer on fire");
  });

  test("a tenant admin may not override a mail the app did not list in tenantEditable", async () => {
    const error = await stack.http.writeErr(
      TemplateResolverHandlers.upsertTenant,
      mailTemplate("support:notify:ticket-closed", "<p>Closed</p>", "Closed"),
      tenantAdmin,
    );
    expect(error).toMatchObject({
      code: "access_denied",
      i18nKey: "templateResolver.errors.templateNotTenantEditable",
    });
  });

  test("ticket without assignee skips notification (recipient returns null)", async () => {
    await createTicket({ title: "Dokumentation ueberarbeiten", priority: "low" });

    expect(mails.sent).toHaveLength(0);
    expect(pushes.sent).toHaveLength(0);
  });

  test("access control: non-Admin/Support cannot create tickets", async () => {
    const error = await stack.http.writeErr(
      "support:write:ticket:create",
      { title: "Hacked ticket", priority: "normal", status: "open" },
      createTestUser({ id: 99, roles: ["User"] }),
    );
    expect(error.code).toBe("access_denied");
  });
});
