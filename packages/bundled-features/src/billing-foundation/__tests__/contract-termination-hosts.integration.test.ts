// § 312k pages where the host name decides the tenant: on a tenant's own host, and on the
// platform's host that belongs to no tenant.

import { describe, expect, test } from "bun:test";
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { outcomeOf } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import { contractTerminationReference, SubscriptionFoundationHandlers } from "../web/constants.ts";
import {
  DECLARATION,
  hostAccess,
  htmlOf,
  NOW,
  newEmail,
  newIp,
  RECEIVED,
  requestIdIn,
  terminationSuite,
} from "./termination-stack.ts";

const HOST_TENANT = crypto.randomUUID();
const TENANT_HOST = "tenant-a.example.com";
const onTenantHost = { headers: { host: TENANT_HOST } };
const APEX = { host: "platform.example.com" };
const onApex = { headers: APEX };
const { requestContractTermination, revokeContractTermination } = SubscriptionFoundationHandlers;

const anonymousPing = defineFeature("anonymous-ping", (r) => {
  r.writeHandler({
    name: "ping",
    schema: z.object({}).strict(),
    access: { roles: ["anonymous"] },
    rateLimit: { per: "ip", limit: 5, windowSeconds: 600 },
    handler: async () => ({ isSuccess: true as const, data: { pong: true } }),
  });
});
const onHosts = {
  anonymousAccess: hostAccess(TENANT_HOST, HOST_TENANT),
  features: [anonymousPing],
};
const tenantShop = terminationSuite(onHosts);
const platformShop = terminationSuite({
  ...onHosts,
  consumerProtection: { terminationScope: "platform" },
});

const confirmation = (email: string) => ({ ...DECLARATION, email, step: "confirm" });

describe.each([
  ["a tenant's host", tenantShop, onTenantHost],
  ["the platform's host", platformShop, onApex],
])("on %s", (_host, shop, caller) => {
  test("both pages are served", async () => {
    for (const path of ["/legal/kuendigen", "/legal/cancel"]) {
      expect(await htmlOf(await shop.page(path, caller))).toContain('name="email"');
    }
  });

  test("an unknown revoke link is answered as invalid, also without a tenant", async () => {
    const payload = { requestId: generateId(), token: "unknown", tenantId: generateId() };
    const command = { type: revokeContractTermination, payload };
    const response = await shop.postJson("/api/write", command, onApex);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { outcome: "invalid" } });
  });
});

describe("a tenant's own host", () => {
  test("records the confirmed declaration there and cancels", async () => {
    const admin = await tenantShop.subscriber({ tenants: [HOST_TENANT] });
    const fields = confirmation(admin.email);
    const html = await htmlOf(await tenantShop.postForm("/legal/kuendigen", fields, onTenantHost));
    expect(html).toContain(RECEIVED);
    await tenantShop.stack.drainJobs();

    const requestId = String((await admin.declared())[0]?.payload["requestId"]);
    expect(admin.mails()[0]?.html).toContain(contractTerminationReference(requestId));
    expect((await admin.declared()).map(({ payload }) => payload)).toEqual([
      {
        requestId,
        declarationType: "termination",
        terminationKind: "ordinary",
        receivedAtIso: NOW.toString(),
        locale: "de",
        revocationTokenHash: expect.stringMatching(/^[0-9a-f]{64}$/),
      },
    ]);
    expect((await admin.requested())[0]?.payload).toMatchObject({
      requestId,
      channel: "public",
      providerCancel: "period-end",
    });
    const cancel = { providerSubscriptionId: admin.subscriptionId, when: "period-end" };
    expect(tenantShop.cancelled).toEqual([cancel]);
    expect(admin.mails()).toHaveLength(1);
  });

  test("a host without a tenant is refused, on the page and in the API", async () => {
    const email = newEmail();
    const page = await tenantShop.postForm("/legal/kuendigen", confirmation(email), onApex);
    expect(await htmlOf(page, 400)).not.toContain(RECEIVED);
    const written = await tenantShop.requestTermination({ email }, onApex);
    expect(await outcomeOf(written)).toBe("400 tenant_required");
  });
});

describe("the platform's host", () => {
  const { stack, cancelled, mailsTo, operatorMails } = platformShop;
  const confirm = (path: string, email: string, caller: Parameters<typeof platformShop.page>[1]) =>
    platformShop.postForm(path, confirmation(email), caller);

  test.each([
    ["", {}],
    [" despite a cookie of another tenant", { cookie: `kumiko_tenant=${crypto.randomUUID()}` }],
  ])("finds the tenant by the admin's address%s", async (_case, headers) => {
    const admin = await platformShop.subscriber();
    const caller = { headers: { ...APEX, ...headers } };
    await htmlOf(await confirm("/legal/cancel", admin.email, caller));
    await stack.drainJobs();

    expect((await admin.requested())[0]?.payload).toMatchObject({
      channel: "public",
      providerCancel: "period-end",
    });
    const cancel = { providerSubscriptionId: admin.subscriptionId, when: "period-end" };
    expect(cancelled).toEqual([cancel]);
    expect(admin.mails()).toHaveLength(1);
    expect(operatorMails()).toEqual([]);
  });

  test("shows an unknown and an ambiguous address the page of a match", async () => {
    const admin = await platformShop.subscriber();
    const tenants = [crypto.randomUUID(), crypto.randomUUID()];
    const ofTwo = await platformShop.subscriber({ tenants });
    const pageFor = async (email: string) => {
      const html = await htmlOf(await confirm("/legal/kuendigen", email, onApex));
      return html.replace(/(Eingegangen am: <strong>)[^<]+/, "$1<AT>");
    };

    const matched = await pageFor(admin.email);
    const unknownEmail = newEmail();
    for (const [email, matchResult] of [
      [unknownEmail, "none"],
      [ofTwo.email, "ambiguous"],
    ] as const) {
      expect(await pageFor(email)).toBe(matched);
      await stack.drainJobs();
      // Only the operator notice still carries the full id.
      const requestId = requestIdIn(operatorMails().at(-1)?.html ?? "");
      expect((await platformShop.unmatched(requestId))[0]?.payload).toMatchObject({ matchResult });
      expect(mailsTo(email)).toHaveLength(1);
    }
    const cancel = { providerSubscriptionId: admin.subscriptionId, when: "period-end" };
    expect(cancelled).toEqual([cancel]);
    expect(operatorMails()).toHaveLength(2);
  });

  test("answers the sixth confirmation of one address with a page", async () => {
    const caller = { ...onApex, ip: newIp() };
    for (const email of [newEmail(), newEmail(), newEmail(), newEmail(), newEmail()]) {
      await htmlOf(await confirm("/legal/cancel", email, caller));
    }
    const sixth = await confirm("/legal/cancel", newEmail(), caller);
    expect(await htmlOf(sixth, 429)).toContain("Too many requests");
  });

  test("opens nothing but the single declaration without a client's tenant", async () => {
    const withTenant = { headers: { ...APEX, "x-tenant": crypto.randomUUID() } };
    const declaration = { ...DECLARATION, email: newEmail(), locale: "de" };
    const commands = [{ type: requestContractTermination, payload: declaration }];
    const ping = { type: "anonymous-ping:write:ping", payload: {} };
    for (const response of [
      await platformShop.requestTermination({ email: newEmail() }, withTenant),
      await platformShop.postJson("/api/write", ping, onApex),
      await platformShop.postJson("/api/batch", { commands }, onApex),
    ]) {
      expect(await outcomeOf(response)).toBe("400 tenant_required");
    }
  });
});
