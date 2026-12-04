import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createAuthFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/auth-foundation";
import {
  createChannelEmailFeature,
  createInMemoryTransport,
} from "@cosmicdrift/kumiko-bundled-features/channel-email";
import { createComplianceProfilesFeature } from "@cosmicdrift/kumiko-bundled-features/compliance-profiles";
import { createConfigFeature } from "@cosmicdrift/kumiko-bundled-features/config";
import { createDataRetentionFeature } from "@cosmicdrift/kumiko-bundled-features/data-retention";
import { createDeliveryFeature } from "@cosmicdrift/kumiko-bundled-features/delivery";
import { createFileFoundationFeature } from "@cosmicdrift/kumiko-bundled-features/file-foundation";
import { createFileProviderInMemoryFeature } from "@cosmicdrift/kumiko-bundled-features/file-provider-inmemory";
import { helpdeskRequestTable } from "@cosmicdrift/kumiko-bundled-features/helpdesk";
import { createNotesHistoryFeature } from "@cosmicdrift/kumiko-bundled-features/notes-history";
import { createSessionsFeature } from "@cosmicdrift/kumiko-bundled-features/sessions";
import { createTenantFeature } from "@cosmicdrift/kumiko-bundled-features/tenant";
import {
  seedTenant,
  seedTenantMembership,
} from "@cosmicdrift/kumiko-bundled-features/tenant/seeding";
import { createUserFeature } from "@cosmicdrift/kumiko-bundled-features/user";
import { seedUser } from "@cosmicdrift/kumiko-bundled-features/user/seeding";
import { createUserDataRightsFeature } from "@cosmicdrift/kumiko-bundled-features/user-data-rights";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import {
  type SessionUser,
  SYSTEM_TENANT_ID,
  type TenantId,
} from "@cosmicdrift/kumiko-framework/engine";
import { createFilesFeature } from "@cosmicdrift/kumiko-framework/files";
import { setupTestStack, type TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { helpdeskFeature } from "../feature";

let stack: TestStack;

beforeAll(async () => {
  stack = await setupTestStack({
    features: [
      createConfigFeature(),
      createUserFeature(),
      createTenantFeature(),
      createDeliveryFeature(),
      createChannelEmailFeature({
        transport: createInMemoryTransport(),
        resolveEmail: async () => null,
      }),
      createFilesFeature(),
      createFileFoundationFeature(),
      createFileProviderInMemoryFeature(),
      createDataRetentionFeature(),
      createComplianceProfilesFeature(),
      createAuthFoundationFeature(),
      createSessionsFeature(),
      createUserDataRightsFeature({ mailDefaults: { appName: "Acme" } }),
      createNotesHistoryFeature({ parents: ["helpdesk-request"] }),
      helpdeskFeature,
    ],
    anonymousAccess: { defaultTenantId: SYSTEM_TENANT_ID },
  });
});

afterAll(async () => {
  await stack.cleanup();
});

describe("helpdesk sample", () => {
  test("an anonymous visitor gets a proof-of-work challenge and the form options", async () => {
    const res = await stack.http.raw("POST", "/api/query", {
      type: "helpdesk:query:challenge",
      payload: {},
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: { challenge: string; bits: number; phone: string } };
    expect(body.data.bits).toBe(8);
    expect(body.data.phone).toBe("optional");
    expect(body.data.challenge.length).toBeGreaterThan(0);
  });

  test("the browser client is served as JavaScript", async () => {
    const res = await stack.http.raw("GET", "/helpdesk/client.js");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/javascript");
    expect(await res.text()).toContain("KumikoHelpdesk");
  });

  test("my-requests shows each reporter only their own reports; the page is stored", async () => {
    const rita = await seedReporter("rita@example.com");
    const otto = await seedReporter("otto@example.com");
    await stack.http.writeOk(
      "helpdesk:write:report",
      { kind: "bug", subject: "Rita export", message: "Fails.", page: "/invoices/42?token=x" },
      rita,
    );
    await stack.http.writeOk(
      "helpdesk:write:report",
      { kind: "bug", subject: "Otto login", message: "Fails too." },
      otto,
    );

    const subjectsOf = async (user: SessionUser) =>
      (
        await stack.http.queryOk<{ rows: { subject: string }[] }>(
          "helpdesk:query:my-requests",
          {},
          user,
        )
      ).rows.map((row) => row.subject);
    expect(await subjectsOf(rita)).toEqual(["Rita export"]);
    expect(await subjectsOf(otto)).toEqual(["Otto login"]);

    const stored = await selectMany(stack.db, helpdeskRequestTable, {});
    expect(stored.map((row) => row["page"])).toContain("/invoices/42");
  });
});

async function seedReporter(email: string): Promise<SessionUser> {
  const tenantId = crypto.randomUUID() as TenantId;
  await seedTenant(stack.db, { id: tenantId, key: `t-${tenantId.slice(0, 8)}`, name: email });
  const { id } = await seedUser(stack.db, { email, displayName: email, emailVerified: true });
  await seedTenantMembership(stack.db, { userId: id, tenantId, roles: ["TenantAdmin"] });
  return { id, tenantId, roles: ["TenantAdmin"] };
}
